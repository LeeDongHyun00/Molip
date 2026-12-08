-- Web Push reminders, part 1: storage, the device RPCs, and the database side
-- of dispatch. Part 2 (20261207100100_push_dispatch_schedule.sql) adds the
-- pg_net tick and the switch that schedules it.
--
-- Everything here ships dark. Nothing selects due reminders until an operator
-- runs _molip_set_push_dispatch(true), and the Edge Function keeps every push
-- route at 404 until PUSH_REMINDERS_ENABLED and its keys are set.
--
-- Dispatch keeps database credentials out of the Edge Function: the database
-- picks what is due and builds the batches (_molip_push_claim_batches), pg_net
-- posts each batch to the Edge Function's internal route, the Edge Function
-- encrypts and sends each message and answers with one outcome per delivery,
-- and the next tick applies that answer (_molip_push_apply_results).
--
-- Privacy boundaries:
--   * no API role can read a device's endpoint or keys; a signed-in user sees
--     only the ids and times of their own devices,
--   * a delivery row holds ids, times and outcomes, never task content,
--   * a task title leaves the database only for users who allow it, cut to
--     100 characters,
--   * withdrawing the server AI consent deletes the caller's drafts at once,
--     and a generation still running then stores none when it finishes,
--   * _molip_purge_expired_feature_data() bounds every table below and also
--     enforces the server AI draft (24 hours) and record (30 days) retention
--     for users who never generate a plan again.

begin;

-- Every table lock this migration needs, taken first and in the application's
-- profile -> task order. The new profiles column needs ACCESS EXCLUSIVE on
-- profiles; the foreign key to tasks and the reminder index need SHARE ROW
-- EXCLUSIVE on tasks. Taking the strongest lock up front means the profiles
-- lock is never upgraded mid-transaction, where it could deadlock with live
-- requests, and a deploy blocked by a long transaction fails after five
-- seconds instead of queueing every request behind it. The migration is
-- atomic, so the release can simply be retried.
set local lock_timeout = '5s';
lock table public.profiles in access exclusive mode;
lock table public.tasks in share row exclusive mode;

-- One account-wide choice, shown to the user as "show task titles in
-- notifications". A constant default only rewrites the catalog, not the table.
alter table public.profiles
    add column push_show_task_title boolean not null default true;

create or replace function public._molip_push_endpoint_allowed(p_endpoint text)
returns boolean
language sql
immutable
set search_path = pg_catalog
as $$
    select coalesce(
        char_length(p_endpoint) between 20 and 1024
        and p_endpoint ~ '^https://(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+notify\.windows\.com)/[-A-Za-z0-9._~:/?&=+%,;@!$*()]*$',
        false
    )
$$;

create table public.push_subscriptions (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles(id) on delete cascade,
    endpoint text not null,
    -- sha256 of the endpoint: a compact unique key, since one browser
    -- subscription belongs to exactly one account at a time.
    endpoint_hash bytea not null,
    p256dh text not null,
    auth_secret text not null,
    expires_at timestamptz,
    created_at timestamptz not null default clock_timestamp(),
    updated_at timestamptz not null default clock_timestamp(),
    last_success_at timestamptz,
    failure_count smallint not null default 0,
    constraint push_subscriptions_endpoint_hash_key unique (endpoint_hash),
    constraint push_subscriptions_owner_key unique (id, user_id),
    constraint push_subscriptions_endpoint_allowed
        check (public._molip_push_endpoint_allowed(endpoint)),
    constraint push_subscriptions_endpoint_hash_length
        check (octet_length(endpoint_hash) = 32),
    -- An uncompressed P-256 point (65 bytes starting 0x04) in base64url.
    constraint push_subscriptions_p256dh_format
        check (p256dh ~ '^B[A-P][A-Za-z0-9_-]{85}$'),
    -- A 16-byte authentication secret in base64url.
    constraint push_subscriptions_auth_format
        check (auth_secret ~ '^[A-Za-z0-9_-]{22}$'),
    constraint push_subscriptions_failure_count
        check (failure_count between 0 and 100)
);
create index push_subscriptions_user_updated_idx
    on public.push_subscriptions (user_id, updated_at);

create table public.reminder_deliveries (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles(id) on delete cascade,
    task_id uuid not null,
    subscription_id uuid not null,
    fire_at timestamptz not null,
    status text not null default 'pending',
    attempts smallint not null default 0,
    batch_id uuid,
    http_status smallint,
    created_at timestamptz not null default clock_timestamp(),
    updated_at timestamptz not null default clock_timestamp(),
    sent_at timestamptz,
    constraint reminder_deliveries_once
        unique (subscription_id, task_id, fire_at),
    -- Both keys carry the owner, so a delivery can never pair one account's
    -- task with another account's device.
    constraint reminder_deliveries_task_owner_fk
        foreign key (task_id, user_id)
        references public.tasks(id, user_id) on delete cascade,
    constraint reminder_deliveries_subscription_owner_fk
        foreign key (subscription_id, user_id)
        references public.push_subscriptions(id, user_id) on delete cascade,
    constraint reminder_deliveries_status
        check (status in ('pending', 'sent', 'failed')),
    constraint reminder_deliveries_attempts
        check (attempts between 0 and 3)
);
create index reminder_deliveries_task_idx
    on public.reminder_deliveries (task_id);
create index reminder_deliveries_user_idx
    on public.reminder_deliveries (user_id);
create index reminder_deliveries_fire_at_idx
    on public.reminder_deliveries (fire_at);
create index reminder_deliveries_pending_idx
    on public.reminder_deliveries (fire_at)
    where status = 'pending';
create index reminder_deliveries_batch_idx
    on public.reminder_deliveries (batch_id)
    where batch_id is not null;

-- Holds no personal data: only how many messages a batch carried and what
-- became of the pg_net request.
create table public.push_dispatch_batches (
    id uuid primary key default gen_random_uuid(),
    net_request_id bigint,
    message_count integer not null,
    status text not null default 'posted',
    created_at timestamptz not null default clock_timestamp(),
    applied_at timestamptz,
    constraint push_dispatch_batches_message_count
        check (message_count between 1 and 50),
    constraint push_dispatch_batches_status
        check (status in ('posted', 'applied', 'lost'))
);
create index push_dispatch_batches_posted_idx
    on public.push_dispatch_batches (created_at)
    where status = 'posted';

create table public.push_reminder_settings (
    id boolean primary key default true,
    dispatch_enabled boolean not null default false,
    batch_limit integer not null default 50,
    -- A reminder later than this is dropped instead of arriving out of time.
    grace_minutes integer not null default 10,
    updated_at timestamptz not null default clock_timestamp(),
    constraint push_reminder_settings_singleton check (id),
    constraint push_reminder_settings_batch_limit
        check (batch_limit between 1 and 50),
    constraint push_reminder_settings_grace
        check (grace_minutes between 1 and 60)
);
insert into public.push_reminder_settings default values;

-- Dispatch finds candidate tasks by their local fire time: the wall-clock
-- time, in the task's own day, at which its reminder fires. It differs from
-- the real fire time only by the profile's UTC offset at the start time, so a
-- window around now narrows the scan before the exact time is computed (see
-- _molip_push_claim_batches). Only reminders that can still fire are indexed.
create index tasks_reminder_local_fire_idx
    on public.tasks (
        (
            (scheduled_date + planned_start_time)
            - make_interval(mins => reminder_offset_minutes)
        )
    )
    where reminder_enabled
      and completed_at is null
      and deleted_at is null;

alter table public.push_subscriptions enable row level security;
alter table public.reminder_deliveries enable row level security;
alter table public.push_dispatch_batches enable row level security;
alter table public.push_reminder_settings enable row level security;
revoke all on table
    public.push_subscriptions,
    public.reminder_deliveries,
    public.push_dispatch_batches,
    public.push_reminder_settings
from public, anon, authenticated, service_role;

-- A signed-in user may list their own devices, but never read the endpoint
-- or keys back. Writes go through the RPCs below only.
grant select (id, user_id, created_at, updated_at, last_success_at)
    on public.push_subscriptions to authenticated;

create policy push_subscriptions_select_own on public.push_subscriptions
for select to authenticated
using (user_id = (select auth.uid()));

create policy push_subscriptions_block_action_client_tokens
on public.push_subscriptions
as restrictive for all to authenticated
using ((select (auth.jwt() ->> 'client_id') is null))
with check ((select (auth.jwt() ->> 'client_id') is null));

create or replace function public.api_push_settings()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_show_task_title boolean;
begin
    perform public.api_require_current_consent();
    select profile.push_show_task_title
      into v_show_task_title
      from public.profiles as profile
     where profile.id = v_user;
    return jsonb_build_object('show_task_title', v_show_task_title);
end;
$$;

create or replace function public.api_update_push_settings(
    show_task_title boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_show_task_title boolean := show_task_title;
begin
    perform public.api_require_current_consent();
    if v_show_task_title is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: show_task_title must be true or false';
    end if;
    update public.profiles as profile
       set push_show_task_title = v_show_task_title
     where profile.id = v_user;
    return jsonb_build_object('show_task_title', v_show_task_title);
end;
$$;

-- Registers this browser for the caller. A browser subscription belongs to one
-- account: when someone else turns notifications on in the same browser, the
-- previous account's row (and its delivery history) is deleted and the caller
-- gets a new row, so an earlier account's task titles can never reach them.
-- Each account keeps at most ten devices, newest first.
--
-- refresh_only is the web app's start-up sync. It only refreshes a row the
-- caller already owns and changes nothing otherwise, so signing in on a
-- shared browser never moves another account's device without a click.
--
-- failure_count restarts only for a new device or new keys: a device that
-- keeps failing with the same keys (for example after a VAPID key change)
-- still reaches the five-failure removal.
create or replace function public.api_upsert_push_subscription(
    endpoint text,
    p256dh text,
    auth_secret text,
    expires_at timestamptz,
    refresh_only boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_endpoint text := endpoint;
    v_p256dh text := p256dh;
    v_auth_secret text := auth_secret;
    v_expires_at timestamptz := expires_at;
    v_refresh_only boolean := refresh_only;
    v_hash bytea;
    v_subscription public.push_subscriptions%rowtype;
begin
    perform public.api_require_current_consent();

    if v_endpoint is null
       or not public._molip_push_endpoint_allowed(v_endpoint)
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: endpoint must be an https URL of a supported push service, at most 1024 characters';
    end if;
    if v_p256dh is null or v_p256dh !~ '^B[A-P][A-Za-z0-9_-]{85}$' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: p256dh must be an uncompressed P-256 public key in base64url';
    end if;
    if v_auth_secret is null or v_auth_secret !~ '^[A-Za-z0-9_-]{22}$' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: auth must be a 16-byte secret in base64url';
    end if;
    if v_expires_at is not null
       and (not isfinite(v_expires_at) or v_expires_at <= clock_timestamp())
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: expires_at must be a future time or null';
    end if;
    if v_refresh_only is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: refresh_only must be true or false';
    end if;

    v_hash := pg_catalog.sha256(pg_catalog.convert_to(v_endpoint, 'UTF8'));

    -- The start-up sync runs on every page load. A row of the caller's that
    -- already holds these keys and was refreshed within a day is returned
    -- as it is: no write and no account lock.
    select subscription.*
      into v_subscription
      from public.push_subscriptions as subscription
     where subscription.endpoint_hash = v_hash;
    if found
       and v_subscription.user_id = v_user
       and v_subscription.p256dh = v_p256dh
       and v_subscription.auth_secret = v_auth_secret
       and v_subscription.expires_at is not distinct from v_expires_at
       and v_subscription.updated_at > clock_timestamp() - interval '1 day'
    then
        return jsonb_build_object(
            'id', v_subscription.id,
            'created_at', v_subscription.created_at,
            'updated_at', v_subscription.updated_at
        );
    end if;

    -- Serializes one account's device changes so the ten-device cap holds
    -- when two tabs register at once.
    perform 1
      from public.profiles as profile
     where profile.id = v_user
       for update;

    if v_refresh_only then
        update public.push_subscriptions as subscription
           set p256dh = v_p256dh,
               auth_secret = v_auth_secret,
               expires_at = v_expires_at,
               failure_count = case
                   when subscription.p256dh = v_p256dh
                    and subscription.auth_secret = v_auth_secret
                       then subscription.failure_count
                   else 0
               end,
               updated_at = clock_timestamp()
         where subscription.endpoint_hash = v_hash
           and subscription.user_id = v_user
        returning subscription.* into v_subscription;
        if not found then
            raise exception using
                errcode = 'P0002',
                message = 'MOLIP_NOT_FOUND: Push subscription';
        end if;
        return jsonb_build_object(
            'id', v_subscription.id,
            'created_at', v_subscription.created_at,
            'updated_at', v_subscription.updated_at
        );
    end if;

    delete from public.push_subscriptions as subscription
     where subscription.endpoint_hash = v_hash
       and subscription.user_id <> v_user;

    insert into public.push_subscriptions as subscription (
        user_id,
        endpoint,
        endpoint_hash,
        p256dh,
        auth_secret,
        expires_at
    )
    values (v_user, v_endpoint, v_hash, v_p256dh, v_auth_secret, v_expires_at)
    on conflict (endpoint_hash) do update
        set endpoint = excluded.endpoint,
            p256dh = excluded.p256dh,
            auth_secret = excluded.auth_secret,
            expires_at = excluded.expires_at,
            failure_count = case
                when subscription.p256dh = excluded.p256dh
                 and subscription.auth_secret = excluded.auth_secret
                    then subscription.failure_count
                else 0
            end,
            updated_at = clock_timestamp()
      where subscription.user_id = excluded.user_id
    returning subscription.* into v_subscription;

    if not found then
        -- Another account registered the same browser between the delete and
        -- the insert; the client may simply retry.
        raise exception using
            errcode = '40001',
            message = 'MOLIP_CONFLICT: this browser was registered by another account at the same time';
    end if;

    delete from public.push_subscriptions as subscription
     where subscription.id in (
         select stale.id
           from public.push_subscriptions as stale
          where stale.user_id = v_user
            and stale.id <> v_subscription.id
          order by stale.updated_at desc, stale.id desc
          offset 9
     );

    return jsonb_build_object(
        'id', v_subscription.id,
        'created_at', v_subscription.created_at,
        'updated_at', v_subscription.updated_at
    );
end;
$$;

-- Turning notifications off must keep working before the user accepts a new
-- legal revision, so only the web identity is checked.
create or replace function public.api_delete_push_subscription(
    subscription_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_subscription_id uuid := subscription_id;
begin
    delete from public.push_subscriptions as subscription
     where subscription.id = v_subscription_id
       and subscription.user_id = v_user;
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: Push subscription';
    end if;
end;
$$;

-- Withdrawing consent must always be possible, so neither the current legal
-- consent nor an existing feature consent is required. The caller's stored
-- drafts (the plans the server AI wrote) go at once instead of after 24
-- hours; the generation records, which hold dates and token counts but no
-- content, stay for the 30-day quota and cost window.
create or replace function public.api_withdraw_plan_generation_consent()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
begin
    -- api_complete_plan_generation takes the same lock, so a generation
    -- finishing in another tab either commits first, and its draft is
    -- cleared below, or waits and then finds no consent.
    perform 1
      from public.profiles as profile
     where profile.id = v_user
       for update;

    delete from public.ai_feature_consents as consent
     where consent.user_id = v_user
       and consent.feature = 'plan_generation';

    update public.plan_generation_requests as item
       set response = null
     where item.user_id = v_user
       and item.response is not null;
end;
$$;

-- Redefines the completion from 20261023010000_plan_generation.sql with one
-- change: the draft is stored for replay only while the caller still holds
-- the current server AI consent. A generation that was running in another tab
-- when the consent was withdrawn still completes, with its tokens and its
-- quota unit, but stores no draft. CREATE OR REPLACE keeps the owner and the
-- grants from that migration.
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

    -- The lock api_withdraw_plan_generation_consent takes first: a withdrawal
    -- either commits before the consent is read below, or waits for this
    -- completion and then clears the draft stored here. Account deletion and
    -- api_reserve_plan_generation also take the profile row first.
    perform 1
      from public.profiles as profile
     where profile.id = v_user
       for update;

    update public.plan_generation_requests as item
       set status = 'completed',
           response = case
               when exists (
                   select 1
                     from public.ai_feature_consents as consent
                    where consent.user_id = v_user
                      and consent.feature = 'plan_generation'
                      and consent.version = public._molip_plan_generation_consent_version()
               ) then v_response
           end,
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

-- Builds one tick's batches for the Edge Function: up to p_max_batches
-- batches of up to p_batch_size messages, as a JSON array that is empty when
-- nothing is due. A reminder is due when
--   fire_at = ((scheduled_date + planned_start_time) at time zone <profile
--              time zone, UTC when invalid>) - reminder_offset_minutes
-- lies in (p_now - grace, p_now]. Each (device, task, fire_at) is sent at
-- most once; a retry reuses the same delivery row, up to three attempts.
--
-- With p_max_batches = 0 the due reminders are only recorded. The tick does
-- that while pg_net is behind, so a reminder that misses its window still
-- shows up, as a failed delivery with no attempt.
create or replace function public._molip_push_claim_batches(
    p_now timestamptz,
    p_batch_size integer,
    p_max_batches integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_grace interval;
    v_local_now timestamp;
    v_zones text[];
    v_not_after text;
    v_ids uuid[];
    v_total integer;
    v_offset integer := 0;
    v_slice uuid[];
    v_batch_id uuid;
    v_count integer;
    v_messages jsonb;
    v_batches jsonb := '[]'::jsonb;
begin
    if p_now is null or not isfinite(p_now) then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: now must be a finite timestamp';
    end if;
    if p_batch_size is null or p_batch_size not between 1 and 50 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: batch size must be between 1 and 50';
    end if;
    if p_max_batches is null or p_max_batches not between 0 and 10 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: max batches must be between 0 and 10';
    end if;

    select make_interval(mins => setting.grace_minutes)
      into v_grace
      from public.push_reminder_settings as setting
     where setting.id;
    v_grace := coalesce(v_grace, interval '10 minutes');

    -- The zone database is read once per call, for the zones of accounts
    -- with a device; every row below only looks its zone up in this list.
    select coalesce(array_agg(known.name), array[]::text[])
      into v_zones
      from pg_catalog.pg_timezone_names as known
     where known.name in (
         select profile.timezone
           from public.profiles as profile
          where exists (
              select 1
                from public.push_subscriptions as subscription
               where subscription.user_id = profile.id
          )
     );

    -- Deliveries that can no longer go out on time are closed, unless a batch
    -- holding them is still waiting for its answer.
    update public.reminder_deliveries as delivery
       set status = 'failed',
           updated_at = clock_timestamp()
     where delivery.status = 'pending'
       and delivery.fire_at <= p_now - v_grace
       and not exists (
           select 1
             from public.push_dispatch_batches as batch
            where batch.id = delivery.batch_id
              and batch.status = 'posted'
       );

    -- tasks_reminder_local_fire_idx holds the local fire time
    -- (scheduled_date + planned_start_time) - offset. Read as UTC, it differs
    -- from fire_at by the zone's UTC offset at the start time, which is
    -- between -12 and +14 hours. Every task due in (p_now - grace, p_now] for
    -- a grace of at most an hour therefore lies within 16 hours of now, and
    -- the exact fire_at is computed only for those tasks.
    v_local_now := p_now at time zone 'UTC';
    insert into public.reminder_deliveries(user_id, task_id, subscription_id, fire_at)
    select due.user_id, due.task_id, subscription.id, due.fire_at
      from (
          select task.id as task_id,
                 task.user_id,
                 ((task.scheduled_date + task.planned_start_time)
                     at time zone case
                         when profile.timezone = any(v_zones) then profile.timezone
                         else 'UTC'
                     end)
                     - make_interval(mins => task.reminder_offset_minutes) as fire_at
            from public.tasks as task
            join public.profiles as profile
              on profile.id = task.user_id
           where task.reminder_enabled
             and task.completed_at is null
             and task.deleted_at is null
             and (task.scheduled_date + task.planned_start_time)
                 - make_interval(mins => task.reminder_offset_minutes)
                 between v_local_now - interval '16 hours'
                     and v_local_now + interval '16 hours'
      ) as due
      join public.push_subscriptions as subscription
        on subscription.user_id = due.user_id
     where due.fire_at > p_now - v_grace
       and due.fire_at <= p_now
       and (subscription.expires_at is null or subscription.expires_at > p_now)
    on conflict (subscription_id, task_id, fire_at) do nothing;

    if p_max_batches = 0 then
        return v_batches;
    end if;

    -- Picks new deliveries and retries alike, fairly: every account's
    -- earliest due delivery comes before any account's second, then by time.
    -- Each is checked against the task as it is now, so a task completed,
    -- deleted or moved after its delivery was queued is not announced at the
    -- old time.
    select coalesce(
               array_agg(locked.id order by locked.account_rank, locked.fire_at, locked.id),
               array[]::uuid[]
           )
      into v_ids
      from (
          select delivery.id, ranked.account_rank, delivery.fire_at
            from (
                select candidate.id,
                       row_number() over (
                           partition by candidate.user_id
                           order by candidate.fire_at, candidate.id
                       ) as account_rank
                  from public.reminder_deliveries as candidate
                  join public.profiles as profile
                    on profile.id = candidate.user_id
                  join public.push_subscriptions as subscription
                    on subscription.id = candidate.subscription_id
                  join public.tasks as task
                    on task.id = candidate.task_id
                 where candidate.status = 'pending'
                   and candidate.batch_id is null
                   and candidate.attempts < 3
                   and candidate.fire_at > p_now - v_grace
                   and candidate.fire_at <= p_now
                   and (subscription.expires_at is null or subscription.expires_at > p_now)
                   and task.deleted_at is null
                   and task.completed_at is null
                   and task.reminder_enabled
                   and ((task.scheduled_date + task.planned_start_time)
                           at time zone case
                               when profile.timezone = any(v_zones) then profile.timezone
                               else 'UTC'
                           end)
                       - make_interval(mins => task.reminder_offset_minutes)
                       = candidate.fire_at
            ) as ranked
            join public.reminder_deliveries as delivery
              on delivery.id = ranked.id
           where delivery.status = 'pending'
             and delivery.batch_id is null
           order by ranked.account_rank, delivery.fire_at, delivery.id
           limit p_batch_size * p_max_batches
             for update of delivery skip locked
      ) as locked;

    -- Not after a minute from now: the Edge Function refuses a batch that
    -- reaches it later, so a request pg_net sends late never arrives late.
    v_not_after := to_char(
        (p_now + interval '60 seconds') at time zone 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS"Z"'
    );
    v_total := coalesce(array_length(v_ids, 1), 0);
    while v_offset < v_total loop
        v_batch_id := gen_random_uuid();
        v_slice := v_ids[v_offset + 1 : v_offset + p_batch_size];

        with claimed as (
            update public.reminder_deliveries as delivery
               set batch_id = v_batch_id,
                   attempts = delivery.attempts + 1,
                   updated_at = clock_timestamp()
             where delivery.id = any(v_slice)
            returning delivery.id,
                      delivery.user_id,
                      delivery.task_id,
                      delivery.subscription_id
        )
        select count(*)::integer,
               jsonb_agg(
                   jsonb_build_object(
                       'delivery_id', claimed.id,
                       'task_id', claimed.task_id,
                       'endpoint', subscription.endpoint,
                       'p256dh', subscription.p256dh,
                       'auth', subscription.auth_secret,
                       'locale', profile.locale,
                       'time_zone', recipient.time_zone,
                       -- Cut here so the full title never waits in the pg_net queue.
                       'title', case
                           when not profile.push_show_task_title then null
                           when char_length(task.title) > 100
                               then left(task.title, 99) || '…'
                           else task.title
                       end,
                       'starts_at', to_char(
                           ((task.scheduled_date + task.planned_start_time)
                               at time zone recipient.time_zone)
                               at time zone 'UTC',
                           'YYYY-MM-DD"T"HH24:MI:SS"Z"'
                       ),
                       'offset_minutes', task.reminder_offset_minutes
                   )
                   order by wanted.position
               )
          into v_count, v_messages
          from claimed
          join unnest(v_slice) with ordinality as wanted(id, position)
            on wanted.id = claimed.id
          join public.push_subscriptions as subscription
            on subscription.id = claimed.subscription_id
          join public.tasks as task
            on task.id = claimed.task_id
          join public.profiles as profile
            on profile.id = claimed.user_id
         cross join lateral (
             select case
                        when profile.timezone = any(v_zones) then profile.timezone
                        else 'UTC'
                    end as time_zone
         ) as recipient;

        if v_count > 0 then
            insert into public.push_dispatch_batches(id, message_count)
            values (v_batch_id, v_count);
            v_batches := v_batches || jsonb_build_array(
                jsonb_build_object(
                    'batch_id', v_batch_id,
                    'not_after', v_not_after,
                    'messages', v_messages
                )
            );
        end if;
        v_offset := v_offset + p_batch_size;
    end loop;

    return v_batches;
end;
$$;

-- Applies the Edge Function's answer to one posted batch. Any answer that is
-- not a well-formed 200 (including a timeout or no answer at all) fails the
-- whole batch without a resend: a message may already have reached the device,
-- and a missed reminder is better than a duplicate. Returns counts only.
create or replace function public._molip_push_apply_results(
    p_batch_id uuid,
    p_status_code integer,
    p_content text,
    p_timed_out boolean,
    p_now timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_grace interval;
    v_results jsonb;
    v_answered boolean;
    v_sent bigint := 0;
    v_retry bigint := 0;
    v_failed bigint := 0;
    v_unanswered bigint := 0;
    v_removed bigint := 0;
begin
    if p_now is null or not isfinite(p_now) then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: now must be a finite timestamp';
    end if;

    perform 1
      from public.push_dispatch_batches as batch
     where batch.id = p_batch_id
       and batch.status = 'posted'
     for update;
    if not found then
        return jsonb_build_object('applied', false);
    end if;

    v_answered := not coalesce(p_timed_out, false)
        and p_status_code is not distinct from 200
        and coalesce(pg_catalog.pg_input_is_valid(p_content, 'jsonb'), false);
    if v_answered then
        v_results := p_content::jsonb -> 'results';
        if jsonb_typeof(v_results) is distinct from 'array' then
            v_answered := false;
        elsif jsonb_array_length(v_results) > 50
           or exists (
               select 1
                 from jsonb_array_elements(v_results) as result(item)
                where jsonb_typeof(result.item) <> 'object'
                   or jsonb_typeof(result.item -> 'delivery_id') is distinct from 'string'
                   or (result.item ->> 'delivery_id') !~
                      '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                   or jsonb_typeof(result.item -> 'outcome') is distinct from 'string'
                   or (result.item ->> 'outcome') not in ('sent', 'gone', 'retry', 'failed')
           )
           or (
               select count(distinct lower(result.item ->> 'delivery_id'))
                 from jsonb_array_elements(v_results) as result(item)
           ) <> jsonb_array_length(v_results)
        then
            v_answered := false;
        end if;
    end if;

    if not v_answered then
        update public.reminder_deliveries as delivery
           set status = 'failed',
               updated_at = clock_timestamp()
         where delivery.batch_id = p_batch_id
           and delivery.status = 'pending';
        get diagnostics v_unanswered = row_count;

        update public.push_dispatch_batches as batch
           set status = 'lost',
               applied_at = p_now
         where batch.id = p_batch_id;

        return jsonb_build_object(
            'applied', true,
            'batch_status', 'lost',
            'sent', 0,
            'retry', 0,
            'failed', v_unanswered,
            'subscriptions_removed', 0
        );
    end if;

    select make_interval(mins => setting.grace_minutes)
      into v_grace
      from public.push_reminder_settings as setting
     where setting.id;
    v_grace := coalesce(v_grace, interval '10 minutes');

    -- Device health first, while every answered delivery is still pending in
    -- this batch. One success clears earlier failures.
    update public.push_subscriptions as subscription
       set last_success_at = case
               when tally.sent > 0 then p_now
               else subscription.last_success_at
           end,
           failure_count = case
               when tally.sent > 0 then 0
               else least(subscription.failure_count + tally.failed, 100)
           end
      from (
          select delivery.subscription_id,
                 count(*) filter (where result.outcome = 'sent') as sent,
                 count(*) filter (where result.outcome = 'failed') as failed
            from jsonb_to_recordset(v_results)
                 as result(delivery_id uuid, outcome text)
            join public.reminder_deliveries as delivery
              on delivery.id = result.delivery_id
           where delivery.batch_id = p_batch_id
             and delivery.status = 'pending'
           group by delivery.subscription_id
      ) as tally
     where subscription.id = tally.subscription_id
       and (tally.sent > 0 or tally.failed > 0);

    -- A device the push service reports gone, or one that failed five times
    -- in a row, is removed; its deliveries go with it.
    delete from public.push_subscriptions as subscription
     using (
         select delivery.subscription_id,
                bool_or(result.outcome = 'gone') as gone
           from jsonb_to_recordset(v_results)
                as result(delivery_id uuid, outcome text)
           join public.reminder_deliveries as delivery
             on delivery.id = result.delivery_id
          where delivery.batch_id = p_batch_id
            and delivery.status = 'pending'
          group by delivery.subscription_id
     ) as touched
     where subscription.id = touched.subscription_id
       and (touched.gone or subscription.failure_count >= 5);
    get diagnostics v_removed = row_count;

    with settled as (
        update public.reminder_deliveries as delivery
           set status = case
                   when result.outcome = 'sent' then 'sent'
                   when result.outcome = 'retry'
                        and delivery.attempts < 3
                        and delivery.fire_at > p_now - v_grace
                       then 'pending'
                   else 'failed'
               end,
               -- A retry leaves the batch so the next claim can pick it up.
               batch_id = case
                   when result.outcome = 'retry'
                        and delivery.attempts < 3
                        and delivery.fire_at > p_now - v_grace
                       then null
                   else delivery.batch_id
               end,
               sent_at = case
                   when result.outcome = 'sent' then p_now
                   else delivery.sent_at
               end,
               http_status = case
                   when result.http_status ~ '^[1-5][0-9]{2}$'
                       then result.http_status::smallint
               end,
               updated_at = clock_timestamp()
          from jsonb_to_recordset(v_results)
               as result(delivery_id uuid, outcome text, http_status text)
         where delivery.id = result.delivery_id
           and delivery.batch_id = p_batch_id
           and delivery.status = 'pending'
           and result.outcome in ('sent', 'retry', 'failed')
        returning delivery.status
    )
    select count(*) filter (where settled.status = 'sent'),
           count(*) filter (where settled.status = 'pending'),
           count(*) filter (where settled.status = 'failed')
      into v_sent, v_retry, v_failed
      from settled;

    -- A delivery missing from the answer is treated like a lost batch.
    update public.reminder_deliveries as delivery
       set status = 'failed',
           updated_at = clock_timestamp()
     where delivery.batch_id = p_batch_id
       and delivery.status = 'pending';
    get diagnostics v_unanswered = row_count;

    update public.push_dispatch_batches as batch
       set status = 'applied',
           applied_at = p_now
     where batch.id = p_batch_id;

    return jsonb_build_object(
        'applied', true,
        'batch_status', 'applied',
        'sent', v_sent,
        'retry', v_retry,
        'failed', v_failed + v_unanswered,
        'subscriptions_removed', v_removed
    );
end;
$$;

-- Hourly, bounded retention for the push tables and server AI plan drafts.
-- Each table loses at most 5,000 rows per run, oldest first, skipping rows a
-- live transaction holds; a backlog drains over the following hours.
create or replace function public._molip_purge_expired_feature_data(
    p_now timestamptz default clock_timestamp()
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    c_batch_limit constant integer := 5000;
    v_deliveries bigint := 0;
    v_batches bigint := 0;
    v_subscriptions bigint := 0;
    v_drafts bigint := 0;
    v_requests bigint := 0;
begin
    if p_now is null or not isfinite(p_now) then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: now must be a finite timestamp';
    end if;

    delete from public.reminder_deliveries as delivery
     where delivery.id in (
         select expired.id
           from public.reminder_deliveries as expired
          where expired.fire_at < p_now - interval '7 days'
          order by expired.fire_at, expired.id
          limit c_batch_limit
          for update skip locked
     );
    get diagnostics v_deliveries = row_count;

    delete from public.push_dispatch_batches as batch
     where batch.id in (
         select expired.id
           from public.push_dispatch_batches as expired
          where expired.created_at < p_now - interval '1 day'
          order by expired.created_at, expired.id
          limit c_batch_limit
          for update skip locked
     );
    get diagnostics v_batches = row_count;

    -- A device that has not opened Molip for 90 days, or whose subscription
    -- the browser said would expire, is forgotten.
    delete from public.push_subscriptions as subscription
     where subscription.id in (
         select expired.id
           from public.push_subscriptions as expired
          where expired.updated_at < p_now - interval '90 days'
             or expired.expires_at <= p_now
          order by expired.updated_at, expired.id
          limit c_batch_limit
          for update skip locked
     );
    get diagnostics v_subscriptions = row_count;

    -- api_reserve_plan_generation applies the same limits, but only to the
    -- user who generates again; these cover everyone else.
    update public.plan_generation_requests as item
       set response = null
     where item.id in (
         select expired.id
           from public.plan_generation_requests as expired
          where expired.response is not null
            and expired.created_at < p_now - interval '24 hours'
          order by expired.created_at, expired.id
          limit c_batch_limit
          for update skip locked
     );
    get diagnostics v_drafts = row_count;

    delete from public.plan_generation_requests as item
     where item.id in (
         select expired.id
           from public.plan_generation_requests as expired
          where expired.created_at < p_now - interval '30 days'
          order by expired.created_at, expired.id
          limit c_batch_limit
          for update skip locked
     );
    get diagnostics v_requests = row_count;

    return jsonb_build_object(
        'reminder_deliveries', v_deliveries,
        'push_dispatch_batches', v_batches,
        'push_subscriptions', v_subscriptions,
        'plan_generation_drafts', v_drafts,
        'plan_generation_requests', v_requests,
        'batch_limit', c_batch_limit
    );
end;
$$;

revoke all on function public._molip_push_endpoint_allowed(text)
    from public, anon, authenticated, service_role;
revoke all on function public._molip_push_claim_batches(timestamptz, integer, integer)
    from public, anon, authenticated, service_role;
revoke all on function public._molip_push_apply_results(
    uuid, integer, text, boolean, timestamptz
) from public, anon, authenticated, service_role;
revoke all on function public._molip_purge_expired_feature_data(timestamptz)
    from public, anon, authenticated, service_role;

revoke all on function public.api_push_settings()
    from public, anon, service_role;
revoke all on function public.api_update_push_settings(boolean)
    from public, anon, service_role;
revoke all on function public.api_upsert_push_subscription(
    text, text, text, timestamptz, boolean
) from public, anon, service_role;
revoke all on function public.api_delete_push_subscription(uuid)
    from public, anon, service_role;
revoke all on function public.api_withdraw_plan_generation_consent()
    from public, anon, service_role;
grant execute on function public.api_push_settings() to authenticated;
grant execute on function public.api_update_push_settings(boolean) to authenticated;
grant execute on function public.api_upsert_push_subscription(
    text, text, text, timestamptz, boolean
) to authenticated;
grant execute on function public.api_delete_push_subscription(uuid) to authenticated;
grant execute on function public.api_withdraw_plan_generation_consent() to authenticated;

comment on column public.profiles.push_show_task_title is
    'Whether reminder notifications may show the task title; applies to every device of the account.';
comment on table public.push_subscriptions is
    'Web Push subscriptions, one row per browser. Endpoint and keys are readable by no API role.';
comment on table public.reminder_deliveries is
    'One row per reminder sent or attempted to one device. Holds no task content; kept 7 days after fire_at.';
comment on table public.push_dispatch_batches is
    'pg_net requests to the Edge dispatch route. No personal data; kept 1 day.';
comment on table public.push_reminder_settings is
    'Singleton dispatch switch and limits. Change dispatch_enabled only through _molip_set_push_dispatch.';
comment on function public._molip_purge_expired_feature_data(timestamptz) is
    'Private bounded hourly purge for push reminder tables and server AI plan drafts and records.';

commit;
