begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

-- Shipped dark: the state the migrations leave behind.

select is(
    (select count(*)::integer from cron.job where jobname = 'molip-push-dispatch'),
    0,
    'the per-minute push dispatch job is not scheduled by the migrations'
);

select is(
    (
        select array_agg(job.jobname::text order by job.jobname)
          from cron.job as job
         where job.jobname like 'molip-%'
    ),
    array[
        'molip-daily-data-retention',
        'molip-feature-data-retention',
        'molip-oauth-data-retention'
    ]::text[],
    'the hourly feature data retention is the only new pg_cron job'
);

select is(
    (
        select count(*)::integer
          from cron.job
         where jobname = 'molip-feature-data-retention'
           and schedule = '47 * * * *'
           and command =
               'select public._molip_purge_expired_feature_data(); select public._molip_purge_push_cron_history();'
           and active
    ),
    1,
    'feature data retention runs hourly with the guarded cron history cleanup'
);

select results_eq(
    $$
        select dispatch_enabled, batch_limit, grace_minutes
          from public.push_reminder_settings
    $$,
    $$ values (false, 50, 10) $$,
    'push dispatch is off after the migrations'
);

select is(
    (select count(*)::integer from public.push_subscriptions)
        + (select count(*)::integer from public.reminder_deliveries)
        + (select count(*)::integer from public.push_dispatch_batches),
    0,
    'the push tables start empty'
);

select ok(
    exists (select 1 from pg_catalog.pg_extension where extname = 'pg_net'),
    'pg_net is installed for the dispatch tick'
);

select ok(
    pg_get_indexdef('public.tasks_reminder_local_fire_idx'::regclass)
        ~ 'make_interval\(.*reminder_offset_minutes.*WHERE \(reminder_enabled AND \(completed_at IS NULL\) AND \(deleted_at IS NULL\)\)',
    'tasks carry a partial index on the local reminder fire time'
);

-- Privileges.

select is(
    (
        select count(*)::integer
          from unnest(array['anon', 'authenticated', 'service_role']) as grantee(name)
         cross join unnest(array[
             'public.push_subscriptions',
             'public.reminder_deliveries',
             'public.push_dispatch_batches',
             'public.push_reminder_settings'
         ]) as relation(name)
         cross join unnest(array[
             'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'
         ]) as privilege(name)
         where has_table_privilege(grantee.name, relation.name, privilege.name)
    ),
    0,
    'no API role can write to a push table'
);

select is(
    (
        select count(*)::integer
          from unnest(array['anon', 'authenticated', 'service_role']) as grantee(name)
         cross join unnest(array[
             'public.reminder_deliveries',
             'public.push_dispatch_batches',
             'public.push_reminder_settings'
         ]) as relation(name)
         where has_any_column_privilege(grantee.name, relation.name, 'SELECT')
    ),
    0,
    'deliveries, batches and settings are unreadable by every API role'
);

select ok(
    not has_any_column_privilege('anon', 'public.push_subscriptions', 'SELECT')
    and not has_any_column_privilege('service_role', 'public.push_subscriptions', 'SELECT'),
    'anonymous and service-role clients cannot read push subscriptions'
);

select is(
    (
        select array_agg(attribute.attname::text order by attribute.attnum)
          from pg_catalog.pg_attribute as attribute
         where attribute.attrelid = 'public.push_subscriptions'::regclass
           and attribute.attnum > 0
           and not attribute.attisdropped
           and has_column_privilege(
               'authenticated',
               'public.push_subscriptions',
               attribute.attname::text,
               'SELECT'
           )
    ),
    array['id', 'user_id', 'created_at', 'updated_at', 'last_success_at']::text[],
    'signed-in users can read device ids and times, never the endpoint or keys'
);

select is(
    (
        select count(*)::integer
          from unnest(array['public', 'anon', 'authenticated', 'service_role']) as grantee(name)
         cross join unnest(array[
             'public._molip_push_endpoint_allowed(text)',
             'public._molip_push_claim_batches(timestamptz,integer,integer)',
             'public._molip_push_apply_results(uuid,integer,text,boolean,timestamptz)',
             'public._molip_purge_expired_feature_data(timestamptz)',
             'public._molip_push_dispatch_target()',
             'public._molip_push_dispatch_tick()',
             'public._molip_set_push_dispatch(boolean)',
             'public._molip_purge_push_cron_history()'
         ]) as routine(signature)
         where has_function_privilege(grantee.name, routine.signature, 'EXECUTE')
    ),
    0,
    'no API role can run the dispatch, retention or switch functions'
);

select is(
    (
        select array_agg(
            grantee.name || ' ' || routine.signature
            order by grantee.name, routine.signature
        )
          from unnest(array['public', 'anon', 'authenticated', 'service_role']) as grantee(name)
         cross join unnest(array[
             'public.api_delete_push_subscription(uuid)',
             'public.api_push_settings()',
             'public.api_update_push_settings(boolean)',
             'public.api_upsert_push_subscription(text,text,text,timestamptz,boolean)',
             'public.api_withdraw_plan_generation_consent()'
         ]) as routine(signature)
         where has_function_privilege(grantee.name, routine.signature, 'EXECUTE')
    ),
    array[
        'authenticated public.api_delete_push_subscription(uuid)',
        'authenticated public.api_push_settings()',
        'authenticated public.api_update_push_settings(boolean)',
        'authenticated public.api_upsert_push_subscription(text,text,text,timestamptz,boolean)',
        'authenticated public.api_withdraw_plan_generation_consent()'
    ]::text[],
    'only signed-in users can call the push and consent withdrawal RPCs'
);

-- Devices through the RPCs, with RLS.

insert into auth.users(id, email, raw_user_meta_data, raw_app_meta_data)
values
    (
        'f1111111-1111-4111-8111-111111111111',
        'push-owner@example.com',
        '{"timezone":"Asia/Seoul","locale":"ko"}'::jsonb,
        '{"provider":"google","providers":["google"]}'::jsonb
    ),
    (
        'f2222222-2222-4222-8222-222222222222',
        'push-other@example.com',
        '{"timezone":"UTC","locale":"en"}'::jsonb,
        '{"provider":"google","providers":["google"]}'::jsonb
    ),
    (
        'f3333333-3333-4333-8333-333333333333',
        'push-leaving@example.com',
        '{"timezone":"UTC","locale":"en"}'::jsonb,
        '{"provider":"google","providers":["google"]}'::jsonb
    );

select set_config('request.jwt.claim.sub', '', true);
select set_config(
    'request.jwt.claims',
    '{"sub":"f1111111-1111-4111-8111-111111111111","role":"authenticated","app_metadata":{"provider":"google","providers":["google"]}}',
    true
);
set local role authenticated;

-- Read the required version instead of naming it, so a legal revision does
-- not have to touch this test.
select lives_ok(
    $$
        select public.api_record_current_consent(
            public.api_current_consent_status() ->> 'required_version',
            'ko',
            true,
            true,
            true
        )
    $$,
    'the owner accepts the current legal documents'
);

select is(
    public.api_push_settings(),
    '{"show_task_title": true}'::jsonb,
    'notifications show task titles by default'
);

select is(
    public.api_update_push_settings(false),
    '{"show_task_title": false}'::jsonb,
    'the owner can hide task titles'
);

select is(
    public.api_update_push_settings(true),
    '{"show_task_title": true}'::jsonb,
    'the owner can show task titles again'
);

select is(
    jsonb_typeof(
        public.api_upsert_push_subscription(
            'https://fcm.googleapis.com/fcm/send/pgtap-owner-phone',
            'BB' || repeat('p', 85),
            'pgtap-auth-secret-0000',
            null
        ) -> 'id'
    ),
    'string',
    'a signed-in user registers a browser'
);

select throws_ok(
    $$
        select public.api_upsert_push_subscription(
            'https://push.example.com/send/pgtap-other-host',
            'BB' || repeat('p', 85),
            'pgtap-auth-secret-0000',
            null
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: endpoint must be an https URL of a supported push service, at most 1024 characters',
    'an endpoint outside the supported push services is rejected'
);

select is(
    (select count(id)::integer from public.push_subscriptions),
    1,
    'a user sees their own device'
);

select throws_ok(
    $$
        select public.api_upsert_push_subscription(
            'https://fcm.googleapis.com/fcm/send/pgtap-never-registered',
            'BB' || repeat('p', 85),
            'pgtap-auth-secret-0000',
            null,
            true
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Push subscription',
    'start-up sync does not register a browser'
);

select is(
    public.api_upsert_push_subscription(
        'https://fcm.googleapis.com/fcm/send/pgtap-owner-phone',
        'BB' || repeat('p', 85),
        'pgtap-auth-secret-0000',
        null,
        true
    ) ->> 'id',
    (select id::text from public.push_subscriptions),
    'start-up sync returns the caller''s own device'
);

select throws_ok(
    $$ select endpoint from public.push_subscriptions $$,
    '42501',
    null,
    'the endpoint cannot be read back, even by its owner'
);

select throws_ok(
    $$ delete from public.push_subscriptions $$,
    '42501',
    null,
    'devices are removed only through the RPC'
);

reset role;
insert into public.plan_generation_requests(
    user_id,
    idempotency_key,
    request_hash,
    usage_date,
    service_date,
    status,
    response,
    input_tokens
)
values
    (
        'f1111111-1111-4111-8111-111111111111',
        'pgtap-withdraw-owner',
        '\x00',
        '2032-03-01',
        '2032-03-01',
        'completed',
        '{"plan": {}}',
        7
    ),
    (
        'f2222222-2222-4222-8222-222222222222',
        'pgtap-withdraw-other',
        '\x00',
        '2032-03-01',
        '2032-03-01',
        'completed',
        '{"plan": {}}',
        7
    );
select set_config(
    'molip.test_owner_device',
    (select id::text from public.push_subscriptions),
    true
);
select set_config(
    'request.jwt.claims',
    '{"sub":"f2222222-2222-4222-8222-222222222222","role":"authenticated","app_metadata":{"provider":"google","providers":["google"]}}',
    true
);
set local role authenticated;

select throws_ok(
    $$
        select public.api_upsert_push_subscription(
            'https://fcm.googleapis.com/fcm/send/pgtap-other-phone',
            'BB' || repeat('p', 85),
            'pgtap-auth-secret-0000',
            null
        )
    $$,
    'P0001',
    'MOLIP_CONSENT_REQUIRED: Current legal documents must be accepted',
    'registering a browser needs the current legal consent'
);

select is(
    (select count(id)::integer from public.push_subscriptions),
    0,
    'another user sees none of the owner''s devices'
);

select throws_ok(
    $$
        select public.api_delete_push_subscription(
            current_setting('molip.test_owner_device')::uuid
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Push subscription',
    'another user cannot remove the owner''s device, consent or not'
);

select lives_ok(
    $$ select public.api_withdraw_plan_generation_consent() $$,
    'withdrawing the server AI consent works without any consent on record'
);

reset role;

select results_eq(
    $$
        select item.user_id::text, item.response is null, item.input_tokens
          from public.plan_generation_requests as item
         where item.idempotency_key like 'pgtap-withdraw-%'
         order by item.idempotency_key
    $$,
    $$
        values
            ('f2222222-2222-4222-8222-222222222222'::text, true, 7),
            ('f1111111-1111-4111-8111-111111111111'::text, false, 7)
    $$,
    'withdrawal deletes only the caller''s drafts and keeps the generation record'
);

reset role;
select set_config(
    'request.jwt.claims',
    '{"sub":"f1111111-1111-4111-8111-111111111111","role":"authenticated","client_id":"pgtap-action-client","app_metadata":{"provider":"google","providers":["google"]}}',
    true
);
set local role authenticated;

select is(
    (select count(id)::integer from public.push_subscriptions),
    0,
    'action-client tokens see no devices'
);

reset role;

-- Claim and apply against the real tasks table and time zone database.

insert into public.tasks(
    id,
    user_id,
    title,
    scheduled_date,
    planned_start_time,
    planned_end_time,
    reminder_enabled,
    reminder_offset_minutes
)
values (
    'f1aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    'f1111111-1111-4111-8111-111111111111',
    'pgTAP 보고서 초안',
    '2032-03-02',
    '09:00',
    '09:30',
    true,
    10
);

select is(
    public._molip_push_claim_batches('2032-03-02 08:49:59+09', 50, 10),
    '[]'::jsonb,
    'a reminder is not due before its time'
);

select set_config(
    'molip.test_batches',
    public._molip_push_claim_batches('2032-03-02 08:50:00+09', 50, 10)::text,
    true
);

select results_eq(
    $$
        select message ->> 'time_zone',
               message ->> 'starts_at',
               message ->> 'title',
               (message ->> 'offset_minutes')::integer,
               message ->> 'locale'
          from jsonb_array_elements(
              current_setting('molip.test_batches')::jsonb -> 0 -> 'messages'
          ) as message
    $$,
    $$
        values (
            'Asia/Seoul'::text,
            '2032-03-02T00:00:00Z'::text,
            'pgTAP 보고서 초안'::text,
            10,
            'ko'::text
        )
    $$,
    'Asia/Seoul 09:00 with a 10-minute reminder is due at 08:50 KST'
);

select is(
    current_setting('molip.test_batches')::jsonb -> 0 ->> 'not_after',
    '2032-03-01T23:51:00Z',
    'a batch carries not_after, a minute after the claim in UTC'
);

select is(
    (
        select public._molip_push_apply_results(
            batch.id,
            200,
            jsonb_build_object(
                'results',
                jsonb_build_array(
                    jsonb_build_object(
                        'delivery_id', delivery.id,
                        'outcome', 'sent',
                        'http_status', 201
                    )
                )
            )::text,
            false,
            '2032-03-02 08:50:05+09'
        ) ->> 'sent'
          from public.push_dispatch_batches as batch
          join public.reminder_deliveries as delivery
            on delivery.batch_id = batch.id
    ),
    '1',
    'the Edge answer marks the reminder sent'
);

select results_eq(
    $$
        select delivery.status, delivery.http_status::integer, subscription.last_success_at is not null
          from public.reminder_deliveries as delivery
          join public.push_subscriptions as subscription
            on subscription.id = delivery.subscription_id
    $$,
    $$ values ('sent'::text, 201, true) $$,
    'a sent reminder records the push status and the device''s last success'
);

select throws_ok(
    $$
        insert into public.reminder_deliveries(user_id, task_id, subscription_id, fire_at)
        values (
            'f2222222-2222-4222-8222-222222222222',
            'f1aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
            current_setting('molip.test_owner_device')::uuid,
            '2032-03-03 00:00+00'
        )
    $$,
    '23503',
    null,
    'a delivery cannot pair one account''s task with another account''s device'
);

delete from public.tasks
 where id = 'f1aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';

select is(
    (select count(*)::integer from public.reminder_deliveries),
    0,
    'deleting a task deletes its reminder deliveries'
);

delete from public.push_dispatch_batches;

-- The tick and the switch, with the real pg_net, Vault and pg_cron.

insert into public.tasks(
    id,
    user_id,
    title,
    scheduled_date,
    planned_start_time,
    planned_end_time,
    planned_end_day_offset,
    reminder_enabled,
    reminder_offset_minutes
)
select
    'f1aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    'f1111111-1111-4111-8111-111111111111',
    'pgTAP 지금 알림',
    soon.start::date,
    soon.start::time,
    (soon.start + interval '30 minutes')::time,
    case
        when (soon.start + interval '30 minutes')::date > soon.start::date then 1
        else 0
    end,
    true,
    10
  from (
      select date_trunc('minute', clock_timestamp() at time zone 'Asia/Seoul')
             + interval '5 minutes' as start
  ) as soon;

select set_config(
    'molip.test_queue',
    (select count(*)::text from net.http_request_queue),
    true
);

select is(
    public._molip_push_dispatch_tick(),
    '{"status": "disabled"}'::jsonb,
    'the tick does nothing while dispatch is off'
);

update public.push_reminder_settings
   set dispatch_enabled = true;

select is(
    public._molip_push_dispatch_tick(),
    '{"status": "unconfigured"}'::jsonb,
    'the tick does nothing while the Vault secrets are missing'
);

select 1
  from (
      select vault.create_secret(
          'https://push-dispatch.invalid/functions/v1/api/api/v1/internal/push/dispatch',
          'molip_push_dispatch_url'
      )
  ) as created;

select is(
    public._molip_push_dispatch_tick(),
    '{"status": "unconfigured"}'::jsonb,
    'the tick does nothing while one Vault secret is missing'
);

select is(
    (select count(*)::integer from public.reminder_deliveries)
        + (select count(*)::integer from public.push_dispatch_batches),
    0,
    'a tick that is off or unconfigured writes no rows'
);

select is(
    (select count(*)::text from net.http_request_queue),
    current_setting('molip.test_queue'),
    'a tick that is off or unconfigured queues no request'
);

update public.push_reminder_settings
   set dispatch_enabled = false;

select throws_ok(
    $$ select public._molip_set_push_dispatch(true) $$,
    '22023',
    'MOLIP_VALIDATION: create valid Vault secrets molip_push_dispatch_url and molip_push_dispatch_secret first',
    'dispatch cannot be switched on without both Vault secrets'
);

select 1
  from (
      select vault.create_secret(
          'pgtap-synthetic-dispatch-secret-0000000000000',
          'molip_push_dispatch_secret'
      )
  ) as created;

select is(
    public._molip_set_push_dispatch(true),
    '{"dispatch_enabled": true, "scheduled": true}'::jsonb,
    'dispatch switches on once both Vault secrets exist'
);

select is(
    public._molip_set_push_dispatch(true),
    '{"dispatch_enabled": true, "scheduled": true}'::jsonb,
    'switching on again is harmless'
);

select is(
    (
        select count(*)::integer
          from cron.job
         where jobname = 'molip-push-dispatch'
           and schedule = '* * * * *'
           and command = 'select public._molip_push_dispatch_tick();'
    ),
    1,
    'exactly one per-minute dispatch job is scheduled'
);

select is(
    public._molip_push_dispatch_tick() ->> 'status',
    'posted',
    'a tick posts the due reminder'
);

select is(
    (select count(*)::integer from net.http_request_queue),
    current_setting('molip.test_queue')::integer + 1,
    'one tick queues exactly one request'
);

select results_eq(
    $$
        select queued.url,
               queued.timeout_milliseconds,
               queued.headers ->> 'x-molip-dispatch-secret',
               convert_from(queued.body, 'UTF8')::jsonb #>> '{messages,0,task_id}',
               batch.status,
               batch.message_count
          from net.http_request_queue as queued
          join public.push_dispatch_batches as batch
            on batch.net_request_id = queued.id
    $$,
    $$
        values (
            'https://push-dispatch.invalid/functions/v1/api/api/v1/internal/push/dispatch'::text,
            30000,
            'pgtap-synthetic-dispatch-secret-0000000000000'::text,
            'f1aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'::text,
            'posted'::text,
            1
        )
    $$,
    'the request goes to the Vault address with the shared secret and a 30-second limit'
);

select ok(
    (
        select (convert_from(queued.body, 'UTF8')::jsonb ->> 'not_after')::timestamptz
               between clock_timestamp() + interval '30 seconds'
                   and clock_timestamp() + interval '61 seconds'
          from net.http_request_queue as queued
          join public.push_dispatch_batches as batch
            on batch.net_request_id = queued.id
    ),
    'the posted batch carries not_after, about a minute ahead'
);

-- pg_net's worker cannot see this uncommitted request, so it stays queued.
select is(
    public._molip_push_dispatch_tick(),
    '{"status": "waiting", "settled": 0}'::jsonb,
    'nothing more is posted while the request waits in the pg_net queue'
);

-- The read path with the real pg_net tables: store an answer for the posted
-- request, as the worker would, and let the next tick apply it.
do $$
begin
    insert into net._http_response(id, status_code, content, timed_out, error_msg)
    select batch.net_request_id,
           200,
           jsonb_build_object(
               'results',
               jsonb_agg(
                   jsonb_build_object(
                       'delivery_id', delivery.id,
                       'outcome', 'sent',
                       'http_status', 201
                   )
               )
           )::text,
           false,
           null
      from public.push_dispatch_batches as batch
      join public.reminder_deliveries as delivery
        on delivery.batch_id = batch.id
     where batch.status = 'posted'
     group by batch.net_request_id;
    perform set_config('molip.test_response', 'stored', true);
exception
    when insufficient_privilege then
        perform set_config('molip.test_response', 'refused', true);
end;
$$;

select diag('postgres writing net._http_response: ' || current_setting('molip.test_response'));

select case current_setting('molip.test_response')
    when 'stored' then is(
        public._molip_push_dispatch_tick(),
        '{"status": "idle", "settled": 1}'::jsonb,
        'the tick reads the pg_net response and applies it'
    )
    else skip('postgres cannot write net._http_response on this stack', 1)
end;

select case current_setting('molip.test_response')
    when 'stored' then results_eq(
        $q$
            select delivery.status, batch.status
              from public.reminder_deliveries as delivery
              join public.push_dispatch_batches as batch
                on batch.id = delivery.batch_id
             where delivery.task_id = 'f1aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
        $q$,
        $q$ values ('sent'::text, 'applied'::text) $q$,
        'the answered reminder is sent and its batch applied'
    )
    else skip('postgres cannot write net._http_response on this stack', 1)
end;

-- A batch that never gets an answer. With the first batch applied the tick
-- posts a second one; otherwise it waits and the first one stays posted.
insert into public.tasks(
    id,
    user_id,
    title,
    scheduled_date,
    planned_start_time,
    planned_end_time,
    planned_end_day_offset,
    reminder_enabled,
    reminder_offset_minutes
)
select
    'f1aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
    'f1111111-1111-4111-8111-111111111111',
    'pgTAP 응답 없는 알림',
    soon.start::date,
    soon.start::time,
    (soon.start + interval '30 minutes')::time,
    case
        when (soon.start + interval '30 minutes')::date > soon.start::date then 1
        else 0
    end,
    true,
    10
  from (
      select date_trunc('minute', clock_timestamp() at time zone 'Asia/Seoul')
             + interval '6 minutes' as start
  ) as soon;

select ok(
    public._molip_push_dispatch_tick() ->> 'status' in ('posted', 'waiting'),
    'the tick posts the next reminder or waits behind the first request'
);

update public.push_dispatch_batches
   set created_at = created_at - interval '4 minutes'
 where status = 'posted';

select set_config(
    'molip.test_lost_tick',
    public._molip_push_dispatch_tick()::text,
    true
);

select is(
    (current_setting('molip.test_lost_tick')::jsonb ->> 'settled')::integer,
    1,
    'a batch without an answer for three minutes is settled'
);

select is(
    (select count(*)::integer from public.push_dispatch_batches where status = 'lost'),
    1,
    'the unanswered batch is marked lost'
);

select diag(
    'postgres deleting from net.http_request_queue: '
    || case
        when exists (
            select 1
              from public.push_dispatch_batches as batch
              join net.http_request_queue as queued
                on queued.id = batch.net_request_id
             where batch.status = 'lost'
        ) then 'refused'
        else 'allowed'
    end
);

select is(
    current_setting('molip.test_lost_tick')::jsonb ->> 'status' = 'waiting',
    exists (
        select 1
          from public.push_dispatch_batches as batch
          join net.http_request_queue as queued
            on queued.id = batch.net_request_id
         where batch.status = 'lost'
    ),
    'the tick waits exactly while the lost request is still in the pg_net queue'
);

select is(
    public._molip_set_push_dispatch(false),
    '{"dispatch_enabled": false, "scheduled": false}'::jsonb,
    'dispatch switches off and its job is removed'
);

select is(
    (select count(*)::integer from cron.job where jobname = 'molip-push-dispatch'),
    0,
    'no dispatch job remains after switching off'
);

select is(
    public._molip_push_dispatch_tick(),
    '{"status": "disabled"}'::jsonb,
    'the tick stops when dispatch is switched off'
);

-- Retention.

select lives_ok(
    $$ select public._molip_purge_expired_feature_data() $$,
    'the feature data purge runs on the migrated schema'
);

select ok(
    public._molip_purge_push_cron_history() ? 'job_run_details',
    'the cron history cleanup reports a result instead of failing'
);

-- Account deletion removes devices and deliveries.

insert into auth.sessions(id, user_id, created_at, updated_at)
values (
    'f3bbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
    'f3333333-3333-4333-8333-333333333333',
    clock_timestamp(),
    clock_timestamp()
);

insert into public.tasks(id, user_id, title)
values (
    'f3aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    'f3333333-3333-4333-8333-333333333333',
    'pgTAP leaving task'
);

insert into public.push_subscriptions(
    id,
    user_id,
    endpoint,
    endpoint_hash,
    p256dh,
    auth_secret
)
values (
    'f3cccccc-cccc-4ccc-8ccc-ccccccccccc1',
    'f3333333-3333-4333-8333-333333333333',
    'https://web.push.apple.com/pgtap-leaving-device',
    sha256(convert_to('https://web.push.apple.com/pgtap-leaving-device', 'UTF8')),
    'BB' || repeat('p', 85),
    'pgtap-auth-secret-0000'
);

insert into public.reminder_deliveries(
    user_id,
    task_id,
    subscription_id,
    fire_at,
    status
)
values (
    'f3333333-3333-4333-8333-333333333333',
    'f3aaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    'f3cccccc-cccc-4ccc-8ccc-ccccccccccc1',
    '2032-01-01 00:00+00',
    'sent'
);

select set_config(
    'request.jwt.claims',
    '{"sub":"f3333333-3333-4333-8333-333333333333","role":"authenticated","session_id":"f3bbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1","app_metadata":{"provider":"google","providers":["google"]}}',
    true
);
set local role authenticated;

select is(
    public.api_delete_account() ->> 'deleted',
    'true',
    'a recently signed-in user deletes their account'
);

reset role;

select is(
    (
        select count(*)::integer
          from public.push_subscriptions
         where user_id = 'f3333333-3333-4333-8333-333333333333'
    )
    + (
        select count(*)::integer
          from public.reminder_deliveries
         where user_id = 'f3333333-3333-4333-8333-333333333333'
    ),
    0,
    'account deletion removes the user''s devices and reminder deliveries'
);

select * from finish();
rollback;
