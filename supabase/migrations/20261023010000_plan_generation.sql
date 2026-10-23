-- Server-side plan generation accounting.
--
-- The Edge Function calls the model; these RPCs only decide whether a request
-- may run and record its outcome:
--   * a per-user daily quota counted on the user's local date,
--   * a service-wide daily cap that bounds total model spend,
--   * idempotent replay, so a retried request returns the same draft without
--     another model call or another quota unit,
--   * a feature-specific consent, separate from the legal documents, because
--     the user's goal text is sent to an external model provider.
-- The goal text itself is never stored, only a request hash. A completed draft
-- is kept for 24 hours for replay and then cleared; rows go after 30 days.

create table public.plan_generation_settings (
    id boolean primary key default true,
    user_daily_limit integer not null default 5,
    global_daily_limit integer not null default 300,
    updated_at timestamptz not null default clock_timestamp(),
    constraint plan_generation_settings_singleton check (id),
    constraint plan_generation_settings_user_limit
        check (user_daily_limit between 0 and 100),
    constraint plan_generation_settings_global_limit
        check (global_daily_limit between 0 and 100000)
);
insert into public.plan_generation_settings default values;

create table public.plan_generation_requests (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles(id) on delete cascade,
    idempotency_key text not null,
    request_hash bytea not null,
    -- The user's local date, for the per-user quota.
    usage_date date not null,
    -- The UTC date, for the service-wide cap.
    service_date date not null,
    status text not null,
    response jsonb,
    model text,
    prompt_version text,
    input_tokens integer,
    output_tokens integer,
    created_at timestamptz not null default clock_timestamp(),
    updated_at timestamptz not null default clock_timestamp(),
    constraint plan_generation_requests_key_unique
        unique (user_id, idempotency_key),
    constraint plan_generation_requests_key_length
        check (char_length(idempotency_key) between 8 and 200),
    constraint plan_generation_requests_status
        check (status in ('reserved', 'completed', 'released')),
    constraint plan_generation_requests_response_size
        check (response is null or octet_length(response::text) <= 131072),
    constraint plan_generation_requests_tokens
        check (
            coalesce(input_tokens, 0) >= 0
            and coalesce(output_tokens, 0) >= 0
        )
);
create index plan_generation_requests_user_day_idx
    on public.plan_generation_requests (user_id, usage_date);
create index plan_generation_requests_service_day_idx
    on public.plan_generation_requests (service_date);

create table public.ai_feature_consents (
    user_id uuid not null references public.profiles(id) on delete cascade,
    feature text not null,
    version text not null,
    accepted_at timestamptz not null default clock_timestamp(),
    primary key (user_id, feature),
    constraint ai_feature_consents_feature check (feature in ('plan_generation')),
    constraint ai_feature_consents_version check (char_length(version) between 1 and 32)
);

alter table public.plan_generation_settings enable row level security;
alter table public.plan_generation_requests enable row level security;
alter table public.ai_feature_consents enable row level security;
revoke all on table
    public.plan_generation_settings,
    public.plan_generation_requests,
    public.ai_feature_consents
from public, anon, authenticated;

-- Bump this, and the consent copy in the web app, when what is sent to the
-- model provider or how long it is kept changes.
create or replace function public._molip_plan_generation_consent_version()
returns text
language sql
immutable
set search_path = pg_catalog
as $$
    select '2026-10-23'::text
$$;

-- A reservation that never completed (for example an Edge crash) stops
-- counting after this long, so it cannot hold a quota unit all day.
create or replace function public._molip_plan_generation_hold()
returns interval
language sql
immutable
set search_path = pg_catalog
as $$
    select interval '10 minutes'
$$;

create or replace function public._molip_plan_generation_local_date(p_user uuid)
returns date
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
    v_timezone text;
begin
    select profile.timezone
      into v_timezone
      from public.profiles as profile
     where profile.id = p_user;
    if v_timezone is null
       or not exists (select 1 from pg_catalog.pg_timezone_names where name = v_timezone)
    then
        v_timezone := 'UTC';
    end if;
    -- now() is fixed for the transaction, which keeps the quota date
    -- consistent within one reservation and matches STABLE.
    return (now() at time zone v_timezone)::date;
end;
$$;

create or replace function public._molip_plan_generation_quota(
    p_user uuid,
    p_date date
)
returns jsonb
language sql
stable
set search_path = pg_catalog, public
as $$
    with settings as (
        select setting.user_daily_limit
          from public.plan_generation_settings as setting
         where setting.id
    ),
    usage as (
        select count(*)::integer as used
          from public.plan_generation_requests as item
         where item.user_id = p_user
           and item.usage_date = p_date
           and (
               item.status = 'completed'
               or (
                   item.status = 'reserved'
                   and item.updated_at > now() - public._molip_plan_generation_hold()
               )
           )
    )
    select jsonb_build_object(
        'limit', settings.user_daily_limit,
        'used', usage.used,
        'remaining', greatest(settings.user_daily_limit - usage.used, 0),
        'usage_date', p_date
    )
      from settings, usage
$$;

create or replace function public.api_plan_generation_status()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_version text := public._molip_plan_generation_consent_version();
begin
    perform public.api_require_current_consent();
    return jsonb_build_object(
        'quota', public._molip_plan_generation_quota(
            v_user,
            public._molip_plan_generation_local_date(v_user)
        ),
        'consent', jsonb_build_object(
            'version', v_version,
            'accepted', exists (
                select 1
                  from public.ai_feature_consents as consent
                 where consent.user_id = v_user
                   and consent.feature = 'plan_generation'
                   and consent.version = v_version
            )
        )
    );
end;
$$;

create or replace function public.api_accept_plan_generation_consent(version text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_version text := version;
begin
    perform public.api_require_current_consent();
    if v_version is distinct from public._molip_plan_generation_consent_version() then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: version must be the current plan generation consent version';
    end if;
    insert into public.ai_feature_consents(user_id, feature, version)
    values (v_user, 'plan_generation', v_version)
    on conflict (user_id, feature) do update
        set version = excluded.version,
            accepted_at = clock_timestamp();
    return public.api_plan_generation_status();
end;
$$;

create or replace function public.api_reserve_plan_generation(
    payload jsonb,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_payload jsonb := payload;
    v_key text := key;
    v_hash bytea;
    v_existing public.plan_generation_requests%rowtype;
    v_settings public.plan_generation_settings%rowtype;
    v_today date;
    v_service_date date := (clock_timestamp() at time zone 'UTC')::date;
    v_hold timestamptz := clock_timestamp() - public._molip_plan_generation_hold();
    v_used integer;
    v_global_used integer;
    v_request_id uuid;
begin
    perform public.api_require_current_consent();

    if v_key is null
       or char_length(v_key) not between 8 and 200
       or v_key !~ '^[!-~]+$'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be 8 to 200 visible ASCII characters';
    end if;
    if v_payload is null
       or jsonb_typeof(v_payload) <> 'object'
       or (v_payload - array['goal', 'start_date']::text[]) <> '{}'::jsonb
       or jsonb_typeof(v_payload -> 'goal') is distinct from 'string'
       or jsonb_typeof(v_payload -> 'start_date') is distinct from 'string'
       or char_length(v_payload ->> 'goal') not between 1 and 2400
       or (v_payload ->> 'start_date') !~ '^\d{4}-\d{2}-\d{2}$'
       or octet_length(v_payload::text) > 16384
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: payload must contain only goal and start_date';
    end if;

    if not exists (
        select 1
          from public.ai_feature_consents as consent
         where consent.user_id = v_user
           and consent.feature = 'plan_generation'
           and consent.version = public._molip_plan_generation_consent_version()
    ) then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_AI_CONSENT_REQUIRED: Accept sending goals to the model provider first';
    end if;

    -- One reservation at a time per user, so two tabs cannot both take the
    -- last quota unit.
    perform 1
      from public.profiles as profile
     where profile.id = v_user
     for update;

    update public.plan_generation_requests as item
       set response = null
     where item.user_id = v_user
       and item.response is not null
       and item.created_at < clock_timestamp() - interval '1 day';
    delete from public.plan_generation_requests as item
     where item.user_id = v_user
       and item.created_at < clock_timestamp() - interval '30 days';

    v_hash := public._molip_request_hash('api_reserve_plan_generation', v_payload);
    v_today := public._molip_plan_generation_local_date(v_user);

    select *
      into v_existing
      from public.plan_generation_requests as item
     where item.user_id = v_user
       and item.idempotency_key = v_key
     for update;
    if found then
        if v_existing.request_hash <> v_hash then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        if v_existing.status = 'completed' then
            if v_existing.response is null then
                raise exception using
                    errcode = '23505',
                    message = 'MOLIP_CONFLICT: the result for this key has expired';
            end if;
            return jsonb_build_object(
                'request_id', v_existing.id,
                'replay', v_existing.response,
                'quota', public._molip_plan_generation_quota(v_user, v_existing.usage_date)
            );
        end if;
        if v_existing.status = 'reserved' and v_existing.updated_at > v_hold then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: this request is already running';
        end if;
    end if;

    select *
      into v_settings
      from public.plan_generation_settings as setting
     where setting.id;

    select count(*)::integer
      into v_used
      from public.plan_generation_requests as item
     where item.user_id = v_user
       and item.usage_date = v_today
       and (item.status = 'completed' or (item.status = 'reserved' and item.updated_at > v_hold));
    if v_used >= v_settings.user_daily_limit then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_PLAN_QUOTA: Daily plan generation limit reached';
    end if;

    select count(*)::integer
      into v_global_used
      from public.plan_generation_requests as item
     where item.service_date = v_service_date
       and (item.status = 'completed' or (item.status = 'reserved' and item.updated_at > v_hold));
    if v_global_used >= v_settings.global_daily_limit then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_PLAN_CAPACITY: The service-wide daily plan generation limit is reached';
    end if;

    if v_existing.id is not null then
        update public.plan_generation_requests as item
           set status = 'reserved',
               usage_date = v_today,
               service_date = v_service_date,
               response = null,
               updated_at = clock_timestamp()
         where item.id = v_existing.id
        returning item.id into v_request_id;
    else
        insert into public.plan_generation_requests(
            user_id,
            idempotency_key,
            request_hash,
            usage_date,
            service_date,
            status
        )
        values (v_user, v_key, v_hash, v_today, v_service_date, 'reserved')
        returning id into v_request_id;
    end if;

    return jsonb_build_object(
        'request_id', v_request_id,
        'replay', null,
        'quota', public._molip_plan_generation_quota(v_user, v_today)
    );
end;
$$;

create or replace function public.api_complete_plan_generation(
    request_id uuid,
    response jsonb,
    meta jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_request_id uuid := request_id;
    v_response jsonb := response;
    v_meta jsonb := meta;
    v_usage_date date;
begin
    if v_response is null
       or jsonb_typeof(v_response) <> 'object'
       or octet_length(v_response::text) > 131072
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: response must be an object of at most 128 KiB';
    end if;
    if v_meta is null
       or jsonb_typeof(v_meta) <> 'object'
       or (v_meta - array['model', 'prompt_version', 'input_tokens', 'output_tokens']::text[]) <> '{}'::jsonb
       or char_length(coalesce(v_meta ->> 'model', '')) > 80
       or char_length(coalesce(v_meta ->> 'prompt_version', '')) > 80
       or coalesce(jsonb_typeof(v_meta -> 'input_tokens'), 'number') <> 'number'
       or coalesce(jsonb_typeof(v_meta -> 'output_tokens'), 'number') <> 'number'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: invalid generation metadata';
    end if;

    update public.plan_generation_requests as item
       set status = 'completed',
           response = v_response,
           model = v_meta ->> 'model',
           prompt_version = v_meta ->> 'prompt_version',
           input_tokens = greatest((v_meta ->> 'input_tokens')::numeric, 0)::integer,
           output_tokens = greatest((v_meta ->> 'output_tokens')::numeric, 0)::integer,
           updated_at = clock_timestamp()
     where item.id = v_request_id
       and item.user_id = v_user
       and item.status = 'reserved'
    returning item.usage_date into v_usage_date;
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: Plan generation request';
    end if;
    return public._molip_plan_generation_quota(v_user, v_usage_date);
end;
$$;

-- Returns the quota unit when the model call failed. Releasing twice, or a
-- request that already completed, is a no-op.
create or replace function public.api_release_plan_generation(request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_request_id uuid := request_id;
begin
    update public.plan_generation_requests as item
       set status = 'released',
           response = null,
           updated_at = clock_timestamp()
     where item.id = v_request_id
       and item.user_id = v_user
       and item.status = 'reserved';
    return public._molip_plan_generation_quota(
        v_user,
        public._molip_plan_generation_local_date(v_user)
    );
end;
$$;

revoke all on function public._molip_plan_generation_consent_version() from public, anon, authenticated;
revoke all on function public._molip_plan_generation_hold() from public, anon, authenticated;
revoke all on function public._molip_plan_generation_local_date(uuid) from public, anon, authenticated;
revoke all on function public._molip_plan_generation_quota(uuid, date) from public, anon, authenticated;
revoke all on function public.api_plan_generation_status() from public, anon;
revoke all on function public.api_accept_plan_generation_consent(text) from public, anon;
revoke all on function public.api_reserve_plan_generation(jsonb, text) from public, anon;
revoke all on function public.api_complete_plan_generation(uuid, jsonb, jsonb) from public, anon;
revoke all on function public.api_release_plan_generation(uuid) from public, anon;
grant execute on function public.api_plan_generation_status() to authenticated;
grant execute on function public.api_accept_plan_generation_consent(text) to authenticated;
grant execute on function public.api_reserve_plan_generation(jsonb, text) to authenticated;
grant execute on function public.api_complete_plan_generation(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.api_release_plan_generation(uuid) to authenticated;
