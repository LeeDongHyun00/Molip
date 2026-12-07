-- Web Push reminders, part 1: storage, the device RPCs, and the database side
-- of dispatch. Part 2 (20261207100100_push_dispatch_schedule.sql) adds the
-- pg_net tick and the switch that schedules it.
--
-- Everything here ships dark. Nothing selects due reminders until an operator
-- runs _molip_set_push_dispatch(true), and the Edge Function keeps every push
-- route at 404 until PUSH_REMINDERS_ENABLED and its keys are set.
--
-- Dispatch keeps database credentials out of the Edge Function: the database
-- picks what is due and builds one batch (_molip_push_claim_batch), pg_net
-- posts it to the Edge Function's internal route, the Edge Function encrypts
-- and sends each message and answers with one outcome per delivery, and the
-- next tick applies that answer (_molip_push_apply_results).
--
-- Privacy boundaries:
--   * no API role can read a device's endpoint or keys; a signed-in user sees
--     only the ids and times of their own devices,
--   * a delivery row holds ids, times and outcomes, never task content,
--   * a task title leaves the database only for users who allow it, cut to
--     100 characters,
--   * _molip_purge_expired_feature_data() bounds every table below and also
--     enforces the server AI draft (24 hours) and record (30 days) retention
--     for users who never generate a plan again.

-- The push services browsers use today. The Edge Function checks the same
-- list before it sends anything, so an endpoint is never an open relay.
-- Ports, user info and other hosts are rejected; hosts must be lower case,
-- which is how browsers report them.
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
-- account: when someone else signs in on the same device, the previous
-- account's row (and its delivery history) is deleted and the caller gets a
-- new row, so an earlier account's task titles can never reach them. Each
-- account keeps at most ten devices, newest first.
create or replace function public.api_upsert_push_subscription(
    endpoint text,
    p256dh text,
    auth_secret text,
    expires_at timestamptz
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

    v_hash := pg_catalog.sha256(pg_catalog.convert_to(v_endpoint, 'UTF8'));

    -- Serializes one account's device changes so the ten-device cap holds
    -- when two tabs register at once.
    perform 1
      from public.profiles as profile
     where profile.id = v_user
     for update;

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
            failure_count = 0,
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
-- consent nor an existing feature consent is required.
create or replace function public.api_withdraw_plan_generation_consent()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
begin
    delete from public.ai_feature_consents as consent
     where consent.user_id = v_user
       and consent.feature = 'plan_generation';
end;
$$;

-- Builds the next batch for the Edge Function, or returns null when nothing is
-- due. A reminder is due when
--   fire_at = ((scheduled_date + planned_start_time) at time zone <profile
--              time zone, UTC when invalid>) - reminder_offset_minutes
-- lies in (p_now - grace, p_now]. Each (device, task, fire_at) is sent at
-- most once; a retry reuses the same delivery row, up to three attempts.
create or replace function public._molip_push_claim_batch(
    p_now timestamptz,
    p_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_grace interval;
    v_first_date date;
    v_last_date date;
    v_batch_id uuid := gen_random_uuid();
    v_count integer;
    v_messages jsonb;
begin
    if p_now is null or not isfinite(p_now) then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: now must be a finite timestamp';
    end if;
    if p_limit is null or p_limit not between 1 and 50 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: limit must be between 1 and 50';
    end if;

    select make_interval(mins => setting.grace_minutes)
      into v_grace
      from public.push_reminder_settings as setting
     where setting.id;
    v_grace := coalesce(v_grace, interval '10 minutes');

    -- A reminder fires at most 525600 minutes (the task limit) before its
    -- start, and a local date is less than a day from the UTC date, so these
    -- dates bound every task that can be due now. The bound lets the existing
    -- (user_id, scheduled_date) index serve the scan.
    v_first_date := ((p_now - v_grace) at time zone 'UTC')::date - 1;
    v_last_date := ((p_now + interval '525600 minutes') at time zone 'UTC')::date + 1;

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

    with subscriber as (
        select distinct subscription.user_id
          from public.push_subscriptions as subscription
         where subscription.expires_at is null
            or subscription.expires_at > p_now
    ),
    zone as (
        select profile.id as user_id,
               coalesce(known.name, 'UTC') as time_zone
          from subscriber
          join public.profiles as profile
            on profile.id = subscriber.user_id
          left join pg_catalog.pg_timezone_names as known
            on known.name = profile.timezone
    ),
    due as (
        select task.id as task_id,
               task.user_id,
               ((task.scheduled_date + task.planned_start_time)
                   at time zone zone.time_zone)
                   - make_interval(mins => task.reminder_offset_minutes) as fire_at
          from zone
          join public.tasks as task
            on task.user_id = zone.user_id
         where task.deleted_at is null
           and task.completed_at is null
           and task.reminder_enabled
           and task.scheduled_date between v_first_date and v_last_date
    )
    insert into public.reminder_deliveries(user_id, task_id, subscription_id, fire_at)
    select due.user_id, due.task_id, subscription.id, due.fire_at
      from due
      join public.push_subscriptions as subscription
        on subscription.user_id = due.user_id
     where due.fire_at > p_now - v_grace
       and due.fire_at <= p_now
       and (subscription.expires_at is null or subscription.expires_at > p_now)
    on conflict (subscription_id, task_id, fire_at) do nothing;

    -- Picks new deliveries and retries alike. Each is checked against the task
    -- as it is now, so a task completed, deleted or moved after its delivery
    -- was queued is not announced at the old time.
    with recipient as (
        select profile.id as user_id,
               coalesce(known.name, 'UTC') as time_zone,
               profile.locale,
               profile.push_show_task_title
          from public.profiles as profile
          left join pg_catalog.pg_timezone_names as known
            on known.name = profile.timezone
         where profile.id in (
             select waiting.user_id
               from public.reminder_deliveries as waiting
              where waiting.status = 'pending'
                and waiting.batch_id is null
                and waiting.fire_at > p_now - v_grace
                and waiting.fire_at <= p_now
         )
    ),
    candidate as (
        select delivery.id as delivery_id,
               delivery.task_id,
               delivery.fire_at,
               subscription.endpoint,
               subscription.p256dh,
               subscription.auth_secret,
               recipient.locale,
               recipient.push_show_task_title,
               recipient.time_zone,
               task.title,
               (task.scheduled_date + task.planned_start_time)
                   at time zone recipient.time_zone as starts_at,
               task.reminder_offset_minutes
          from public.reminder_deliveries as delivery
          join recipient
            on recipient.user_id = delivery.user_id
          join public.push_subscriptions as subscription
            on subscription.id = delivery.subscription_id
          join public.tasks as task
            on task.id = delivery.task_id
         where delivery.status = 'pending'
           and delivery.batch_id is null
           and delivery.attempts < 3
           and delivery.fire_at > p_now - v_grace
           and delivery.fire_at <= p_now
           and (subscription.expires_at is null or subscription.expires_at > p_now)
           and task.deleted_at is null
           and task.completed_at is null
           and task.reminder_enabled
           and ((task.scheduled_date + task.planned_start_time)
                   at time zone recipient.time_zone)
               - make_interval(mins => task.reminder_offset_minutes)
               = delivery.fire_at
         order by delivery.fire_at, delivery.id
         limit p_limit
         for update of delivery skip locked
    ),
    claimed as (
        update public.reminder_deliveries as delivery
           set batch_id = v_batch_id,
               attempts = delivery.attempts + 1,
               updated_at = clock_timestamp()
          from candidate
         where delivery.id = candidate.delivery_id
        returning delivery.id
    )
    select count(*)::integer,
           jsonb_agg(
               jsonb_build_object(
                   'delivery_id', candidate.delivery_id,
                   'task_id', candidate.task_id,
                   'endpoint', candidate.endpoint,
                   'p256dh', candidate.p256dh,
                   'auth', candidate.auth_secret,
                   'locale', candidate.locale,
                   'time_zone', candidate.time_zone,
                   -- Cut here so the full title never waits in the pg_net queue.
                   'title', case
                       when not candidate.push_show_task_title then null
                       when char_length(candidate.title) > 100
                           then left(candidate.title, 99) || '…'
                       else candidate.title
                   end,
                   'starts_at', to_char(
                       candidate.starts_at at time zone 'UTC',
                       'YYYY-MM-DD"T"HH24:MI:SS"Z"'
                   ),
                   'offset_minutes', candidate.reminder_offset_minutes
               )
               order by candidate.fire_at, candidate.delivery_id
           )
      into v_count, v_messages
      from candidate
      join claimed
        on claimed.id = candidate.delivery_id;

    if v_count = 0 then
        return null;
    end if;

    insert into public.push_dispatch_batches(id, message_count)
    values (v_batch_id, v_count);

    return jsonb_build_object('batch_id', v_batch_id, 'messages', v_messages);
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
revoke all on function public._molip_push_claim_batch(timestamptz, integer)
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
    text, text, text, timestamptz
) from public, anon, service_role;
revoke all on function public.api_delete_push_subscription(uuid)
    from public, anon, service_role;
revoke all on function public.api_withdraw_plan_generation_consent()
    from public, anon, service_role;
grant execute on function public.api_push_settings() to authenticated;
grant execute on function public.api_update_push_settings(boolean) to authenticated;
grant execute on function public.api_upsert_push_subscription(
    text, text, text, timestamptz
) to authenticated;
grant execute on function public.api_delete_push_subscription(uuid) to authenticated;
grant execute on function public.api_withdraw_plan_generation_consent() to authenticated;

-- One account-wide choice, shown to the user as "show task titles in
-- notifications". A constant default only rewrites the catalog, not the
-- table, but the statement still takes an exclusive lock on profiles until
-- this migration commits, so it runs last.
alter table public.profiles
    add column push_show_task_title boolean not null default true;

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
