begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

select ok(
    exists (
        select 1
          from pg_catalog.pg_attribute as attribute
         where attribute.attrelid = 'public.profiles'::regclass
           and attribute.attname = 'locale'
           and attribute.attnotnull
           and not attribute.attisdropped
    ),
    'profiles persist a non-null display locale'
);

select ok(
    exists (
        select 1
          from pg_catalog.pg_constraint as constraint_row
         where constraint_row.conrelid = 'public.profiles'::regclass
           and constraint_row.conname = 'profiles_locale_supported'
           and constraint_row.contype = 'c'
           and constraint_row.convalidated
    ),
    'the supported locale set is enforced by a validated DB constraint'
);

insert into auth.users(id, email, raw_user_meta_data)
values
    (
        '44444444-4444-4444-8444-444444444444',
        'locale-valid-db-test@example.com',
        '{"timezone":"Asia/Tokyo","locale":"ja"}'::jsonb
    ),
    (
        '55555555-5555-4555-8555-555555555555',
        'locale-invalid-db-test@example.com',
        '{"timezone":"Invalid/Zone","locale":"fr"}'::jsonb
    );

select results_eq(
    $$
        select timezone, locale
          from public.profiles
         where id = '44444444-4444-4444-8444-444444444444'
    $$,
    $$
        values ('Asia/Tokyo'::text, 'ja'::text)
    $$,
    'valid signup timezone and locale metadata are provisioned together'
);

select results_eq(
    $$
        select timezone, locale
          from public.profiles
         where id = '55555555-5555-4555-8555-555555555555'
    $$,
    $$
        values ('UTC'::text, 'ko'::text)
    $$,
    'invalid signup metadata falls back independently and cannot break signup'
);

select throws_ok(
    $$
        update public.profiles
           set locale = 'fr'
         where id = '55555555-5555-4555-8555-555555555555'
    $$,
    '23514',
    null,
    'unsupported locale values cannot bypass the database constraint'
);

select set_config(
    'request.jwt.claim.sub',
    '44444444-4444-4444-8444-444444444444',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select results_eq(
    $$
        select
            response ->> 'timezone',
            response ->> 'locale'
          from (
              select public.api_update_profile(
                  '{"timezone":"America/New_York","locale":"en"}'::jsonb
              ) as response
          ) as updated
    $$,
    $$
        values ('America/New_York'::text, 'en'::text)
    $$,
    'timezone and locale can be changed atomically'
);

select throws_ok(
    $$
        select public.api_update_profile(
            '{"timezone":"UTC","locale":"fr"}'::jsonb
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: locale is not supported',
    'an invalid locale rejects the whole combined preference change'
);

select results_eq(
    $$
        select timezone, locale
          from public.profiles
         where id = '44444444-4444-4444-8444-444444444444'
    $$,
    $$
        values ('America/New_York'::text, 'en'::text)
    $$,
    'a rejected combined update leaves both preferences unchanged'
);

select throws_ok(
    $$
        select public.api_update_profile(
            '{"locale":"ko","role":"admin"}'::jsonb
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: Profile contains unsupported fields',
    'profile updates reject unknown keys in the database boundary'
);

select is(
    public.api_update_timezone('Asia/Seoul') ->> 'timezone',
    'Asia/Seoul',
    'the deployed timezone-only RPC remains compatible'
);

select is(
    (
        select locale
          from public.profiles
         where id = '44444444-4444-4444-8444-444444444444'
    ),
    'en',
    'the timezone-only compatibility RPC preserves locale'
);

select throws_ok(
    $$ select public._molip_purge_expired_data() $$,
    '42501',
    'permission denied for function _molip_purge_expired_data',
    'authenticated clients cannot invoke global retention cleanup'
);

reset role;

select ok(
    not has_function_privilege(
        'anon',
        'public._molip_purge_expired_data()',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_purge_expired_data()',
        'EXECUTE'
    )
    and not has_function_privilege(
        'service_role',
        'public._molip_purge_expired_data()',
        'EXECUTE'
    ),
    'the global purge function is private even from API service roles'
);

select is(
    (
        select count(*)::integer
          from cron.job
         where jobname = 'molip-daily-data-retention'
           and schedule = '17 * * * *'
           and command =
               'select public._molip_purge_expired_data();'
           and active
    ),
    1,
    'exactly one active hourly retention job is scheduled'
);

select ok(
    exists (
        select 1
          from pg_catalog.pg_index as index_row
          join pg_catalog.pg_class as index_relation
            on index_relation.oid = index_row.indexrelid
         where index_relation.relname = 'tasks_deleted_retention_idx'
           and index_row.indpred is not null
           and pg_catalog.pg_get_indexdef(index_relation.oid)
               like '%(deleted_at, id)%'
           and pg_catalog.pg_get_expr(
               index_row.indpred,
               index_row.indrelid
           ) like '%deleted_at IS NOT NULL%'
    ),
    'physical retention uses a partial deleted_at and id index'
);

select ok(
    exists (
        select 1
          from pg_catalog.pg_attribute as attribute
         where attribute.attrelid = 'public.idempotency_keys'::regclass
           and attribute.attname = 'resource_kind'
           and not attribute.attisdropped
    )
    and exists (
        select 1
          from pg_catalog.pg_attribute as attribute
         where attribute.attrelid = 'public.idempotency_keys'::regclass
           and attribute.attname = 'resource_id'
           and not attribute.attisdropped
    ),
    'retained idempotency keys store resource metadata outside response JSON'
);

select ok(
    exists (
        select 1
          from pg_catalog.pg_index as index_row
          join pg_catalog.pg_class as index_relation
            on index_relation.oid = index_row.indexrelid
         where index_relation.relname = 'idempotency_task_resource_idx'
           and index_row.indpred is not null
           and pg_catalog.pg_get_indexdef(index_relation.oid)
               like '%(user_id, resource_id)%'
           and pg_catalog.pg_get_expr(
               index_row.indpred,
               index_row.indrelid
           ) like '%resource_kind = %task%'
    ),
    'task idempotency resources have a targeted partial lookup index'
);

select ok(
    exists (
        select 1
          from pg_catalog.pg_index as index_row
          join pg_catalog.pg_class as index_relation
            on index_relation.oid = index_row.indexrelid
         where index_relation.relname =
             'idempotency_project_resource_idx'
           and index_row.indpred is not null
           and pg_catalog.pg_get_indexdef(index_relation.oid)
               like '%(user_id, resource_id)%'
           and pg_catalog.pg_get_expr(
               index_row.indpred,
               index_row.indrelid
           ) like '%resource_kind = %project%'
    ),
    'project idempotency resources have a targeted partial lookup index'
);

select ok(
    not has_function_privilege(
        'authenticated',
        'public._molip_finish_idempotent_task_response(uuid,text,uuid,jsonb)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_infer_idempotency_task_id(uuid,text,jsonb)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_finish_idempotent_project_response(uuid,text,uuid,jsonb)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_infer_idempotency_project_id(text,jsonb)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_scrub_project_idempotency()',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_create_project_before_retention_guard(text,text,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_update_project_before_retention_guard(uuid,jsonb,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_delete_project_before_retention_guard(uuid,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_create_task_before_retention_guard(jsonb,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_update_task_before_retention_guard(uuid,jsonb,bigint,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_set_task_completion_before_retention_guard(uuid,boolean,bigint,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_delete_task_before_retention_guard(uuid,bigint,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_timer_legacy_before_retention_guard(text,uuid,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_timer_v2_before_retention_guard(text,uuid,uuid,bigint,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_timer_v3_before_retention_guard(text,uuid,uuid,bigint,timestamptz,bigint,text)',
        'EXECUTE'
    ),
    'guarded inner mutation implementations cannot bypass retention replay checks'
);

-- Retention fixtures cover a normal rich task deletion, an existing-tombstone
-- backfill shape, a corrupt active tombstone, and bounded physical cleanup.
insert into auth.users(id, email, raw_user_meta_data)
values (
    '66666666-6666-4666-8666-666666666666',
    'retention-db-test@example.com',
    '{"timezone":"UTC","locale":"zh-CN"}'::jsonb
);

insert into public.projects(id, user_id, name, color)
values (
    'aaaaaaaa-6666-4666-8666-666666666666',
    '66666666-6666-4666-8666-666666666666',
    'Private project name',
    '#123ABC'
);

insert into public.tasks(
    id,
    user_id,
    project_id,
    title,
    notes,
    estimate_minutes,
    priority,
    due_at,
    scheduled_date,
    completed_at,
    planned_start_time,
    planned_end_time,
    schedule_input_mode,
    reminder_enabled,
    reminder_offset_minutes,
    repeat_frequency,
    repeat_interval,
    repeat_end_type,
    repeat_end_count,
    recurrence_series_id,
    recurrence_sequence,
    recurrence_anchor_date,
    version
)
values
    (
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
        '66666666-6666-4666-8666-666666666666',
        null,
        'Expired private title',
        'Expired private notes',
        25,
        4,
        clock_timestamp() + interval '1 day',
        current_date + 1,
        null,
        null,
        null,
        'end_time',
        false,
        null,
        'none',
        1,
        'never',
        null,
        null,
        1,
        null,
        7
    ),
    (
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
        '66666666-6666-4666-8666-666666666666',
        null,
        'Pending private title',
        'Pending private notes',
        25,
        3,
        null,
        current_date,
        null,
        null,
        null,
        'end_time',
        false,
        null,
        'none',
        1,
        'never',
        null,
        null,
        1,
        null,
        5
    ),
    (
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd3',
        '66666666-6666-4666-8666-666666666666',
        null,
        'Corrupt active private title',
        'Corrupt active private notes',
        50,
        2,
        null,
        current_date,
        null,
        null,
        null,
        'end_time',
        false,
        null,
        'none',
        1,
        'never',
        null,
        null,
        1,
        null,
        3
    ),
    (
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
        '66666666-6666-4666-8666-666666666666',
        'aaaaaaaa-6666-4666-8666-666666666666',
        'Immediate private title',
        'Immediate private notes',
        90,
        4,
        clock_timestamp() + interval '1 day',
        current_date + 1,
        clock_timestamp(),
        time '09:00',
        time '10:30',
        'duration',
        true,
        15,
        'weekly',
        2,
        'count',
        5,
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
        1,
        current_date + 1,
        9
    );

insert into public.timers(
    id,
    user_id,
    task_id,
    status,
    started_at,
    segment_started_at,
    accumulated_milliseconds,
    stopped_at
)
values
    (
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
        '66666666-6666-4666-8666-666666666666',
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
        'stopped',
        clock_timestamp() - interval '32 days',
        null,
        60000,
        clock_timestamp() - interval '31 days'
    ),
    (
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2',
        '66666666-6666-4666-8666-666666666666',
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
        'stopped',
        clock_timestamp() - interval '29 days',
        null,
        60000,
        clock_timestamp() - interval '28 days'
    ),
    (
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4',
        '66666666-6666-4666-8666-666666666666',
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
        'stopped',
        date_trunc('day', clock_timestamp()) + interval '1 hour',
        null,
        3600000,
        date_trunc('day', clock_timestamp()) + interval '2 hours'
    );

insert into public.timer_segments(
    id,
    timer_id,
    user_id,
    task_id,
    started_at,
    ended_at
)
values
    (
        'ffffffff-ffff-4fff-8fff-fffffffffff1',
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
        '66666666-6666-4666-8666-666666666666',
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
        clock_timestamp() - interval '32 days',
        clock_timestamp() - interval '32 days' + interval '1 minute'
    ),
    (
        'ffffffff-ffff-4fff-8fff-fffffffffff2',
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2',
        '66666666-6666-4666-8666-666666666666',
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
        clock_timestamp() - interval '29 days',
        clock_timestamp() - interval '29 days' + interval '1 minute'
    ),
    (
        'ffffffff-ffff-4fff-8fff-fffffffffff4',
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4',
        '66666666-6666-4666-8666-666666666666',
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
        date_trunc('day', clock_timestamp()) + interval '1 hour',
        date_trunc('day', clock_timestamp()) + interval '2 hours'
    );

-- Seed every retained Task/timer replay shape with private content. Calling
-- the guarded public boundaries once proves they attach resource metadata even
-- when the underlying implementation is serving an existing response.
insert into public.idempotency_keys(
    user_id,
    key,
    method,
    path,
    request_hash,
    status_code,
    response_body
)
values
    (
        '66666666-6666-4666-8666-666666666666',
        'task-create-replay-key',
        'POST',
        'api_create_task',
        public._molip_request_hash(
            'api_create_task',
            '{"title":"Replay must not recreate"}'::jsonb
        ),
        201,
        jsonb_build_object(
            'id', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
            'title', 'Cached private title',
            'notes', 'Cached private notes',
            'scheduled_date', current_date + 1,
            'start_time', '09:00',
            'end_time', '10:30',
            'repeat_frequency', 'weekly',
            'tracked_seconds', 3600
        )
    ),
    (
        '66666666-6666-4666-8666-666666666666',
        'task-update-replay-key',
        'PATCH',
        'api_update_task',
        public._molip_request_hash(
            'api_update_task',
            jsonb_build_object(
                'task_id', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
                'patch', '{"notes":"Replay secret notes"}'::jsonb,
                'base_version', 9
            )
        ),
        200,
        jsonb_build_object(
            'id', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
            'title', 'Cached private title',
            'notes', 'Replay secret notes',
            'scheduled_date', current_date + 1,
            'start_time', '09:00',
            'end_time', '10:30',
            'repeat_frequency', 'weekly',
            'tracked_seconds', 3600
        )
    ),
    (
        '66666666-6666-4666-8666-666666666666',
        'task-complete-replay-key',
        'POST',
        'api_set_task_completion',
        public._molip_request_hash(
            'api_set_task_completion',
            jsonb_build_object(
                'task_id', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
                'completed', true,
                'base_version', 9
            )
        ),
        200,
        jsonb_build_object(
            'id', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
            'title', 'Cached completion title',
            'notes', 'Cached completion notes',
            'completed_at', clock_timestamp(),
            'scheduled_date', current_date + 1,
            'tracked_seconds', 3600
        )
    ),
    (
        '66666666-6666-4666-8666-666666666666',
        'timer-legacy-stop-key',
        'POST',
        'api_timer_action:stop',
        public._molip_request_hash(
            'api_timer_action:stop',
            jsonb_build_object('task_id', null::uuid)
        ),
        200,
        jsonb_build_object(
            'timer', 'null'::jsonb,
            'server_now', (
                select timer.updated_at
                  from public.timers as timer
                 where timer.id =
                     'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4'
            ),
            'elapsed_seconds', 3600
        )
    ),
    (
        '66666666-6666-4666-8666-666666666666',
        'timer-v2-stop-replay-key',
        'POST',
        'api_timer_action_v2:stop',
        public._molip_request_hash(
            'api_timer_action_v2:stop',
            jsonb_build_object(
                'task_id', null::uuid,
                'expected_timer_id',
                    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4',
                'base_revision', 10
            )
        ),
        200,
        jsonb_build_object(
            'timer', 'null'::jsonb,
            'server_now', clock_timestamp(),
            'elapsed_seconds', 3600,
            'revision', 11
        )
    ),
    (
        '66666666-6666-4666-8666-666666666666',
        'timer-v3-stop-replay-key',
        'POST',
        'api_timer_action_v3:stop',
        public._molip_request_hash(
            'api_timer_action_v3:stop',
            jsonb_build_object(
                'task_id', null::uuid,
                'expected_timer_id',
                    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4',
                'base_revision', 10,
                'effective_at_epoch_seconds',
                    extract(epoch from
                        timestamptz '2026-01-01 00:00:00+00'),
                'effective_elapsed_seconds', 3600
            )
        ),
        200,
        jsonb_build_object(
            'timer', 'null'::jsonb,
            'server_now', clock_timestamp(),
            'elapsed_seconds', 3600,
            'revision', 11
        )
    );

select set_config(
    'request.jwt.claim.sub',
    '66666666-6666-4666-8666-666666666666',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select is(
    public.api_create_task(
        '{"title":"Replay must not recreate"}'::jsonb,
        'task-create-replay-key'
    ) ->> 'id',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
    'a retained create response is tagged through the public RPC boundary'
);

select is(
    public.api_update_task(
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
        '{"notes":"Replay secret notes"}'::jsonb,
        9,
        'task-update-replay-key'
    ) ->> 'id',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
    'a retained update response is tagged through the public RPC boundary'
);

select is(
    public.api_set_task_completion(
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
        true,
        9,
        'task-complete-replay-key'
    ) ->> 'id',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
    'a retained completion response is tagged through the public RPC boundary'
);

select is(
    (
        public.api_timer_action_legacy_replay(
            'stop',
            null,
            'timer-legacy-stop-key'
        ) ->> 'elapsed_seconds'
    )::bigint,
    3600::bigint,
    'a legacy stop replay infers its task from the exact timer write timestamp'
);

select is(
    (
        public.api_timer_action(
            'stop',
            null,
            'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4',
            10,
            'timer-v2-stop-replay-key'
        ) ->> 'elapsed_seconds'
    )::bigint,
    3600::bigint,
    'a revisioned v2 stop replay is tagged through its expected timer'
);

select is(
    (
        public.api_timer_action_v3(
            'stop',
            null,
            'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4',
            10,
            timestamptz '2026-01-01 00:00:00+00',
            3600,
            'timer-v3-stop-replay-key'
        ) ->> 'elapsed_seconds'
    )::bigint,
    3600::bigint,
    'a revisioned v3 stop replay is tagged through its expected timer'
);

reset role;

select is(
    (
        select count(*)
          from public.idempotency_keys as item
         where item.user_id =
             '66666666-6666-4666-8666-666666666666'
           and item.resource_kind = 'task'
           and item.resource_id =
               'dddddddd-dddd-4ddd-8ddd-ddddddddddd4'
           and item.key in (
               'task-create-replay-key',
               'task-update-replay-key',
               'task-complete-replay-key',
               'timer-legacy-stop-key',
               'timer-v2-stop-replay-key',
               'timer-v3-stop-replay-key'
           )
    ),
    6::bigint,
    'all retained Task and timer protocols carry explicit task ownership'
);

select throws_ok(
    $$
        update public.idempotency_keys
           set resource_kind = null,
               resource_id =
                   'dddddddd-dddd-4ddd-8ddd-ddddddddddd4'
         where user_id =
             '66666666-6666-4666-8666-666666666666'
           and key = 'task-create-replay-key'
    $$,
    '23514',
    null,
    'an idempotency resource id cannot exist without its kind'
);

select throws_ok(
    $$
        update public.idempotency_keys
           set resource_kind = 'task',
               resource_id = null
         where user_id =
             '66666666-6666-4666-8666-666666666666'
           and key = 'task-create-replay-key'
    $$,
    '23514',
    null,
    'an idempotency resource kind cannot exist without its id'
);

select throws_ok(
    $$
        update public.idempotency_keys
           set resource_kind = 'profile'
         where user_id =
             '66666666-6666-4666-8666-666666666666'
           and key = 'task-create-replay-key'
    $$,
    '23514',
    null,
    'idempotency resources reject unsupported resource kinds'
);

update public.focus_states
   set current_timer_id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4',
       revision = 10
 where user_id = '66666666-6666-4666-8666-666666666666';

update public.tasks
   set deleted_at = clock_timestamp()
 where id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4';

select results_eq(
    $$
        select current_timer_id, revision
          from public.focus_states
         where user_id = '66666666-6666-4666-8666-666666666666'
    $$,
    $$
        values (null::uuid, 11::bigint)
    $$,
    'soft deletion immediately clears the focus cursor and advances revision'
);

select is(
    (
        select count(*)
          from (
              select id
                from public.timers
               where task_id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4'
              union all
              select id
                from public.timer_segments
               where task_id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4'
          ) as retained_history
    ),
    0::bigint,
    'soft deletion immediately removes timer and segment history'
);

select is(
    (
        select count(*)
          from public.idempotency_keys as item
         where item.user_id =
             '66666666-6666-4666-8666-666666666666'
           and item.key in (
               'task-create-replay-key',
               'task-update-replay-key',
               'task-complete-replay-key',
               'timer-legacy-stop-key',
               'timer-v2-stop-replay-key',
               'timer-v3-stop-replay-key'
           )
           and item.resource_kind = 'task'
           and item.resource_id =
               'dddddddd-dddd-4ddd-8ddd-ddddddddddd4'
           and item.status_code = 410
           and item.response_body = jsonb_build_object(
               'id', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
               '_molip_replay_state', 'task_deleted'
           )
    ),
    6::bigint,
    'task deletion immediately replaces every Task and timer cache with one content-free marker'
);

select is(
    (
        select count(*)
          from public.idempotency_keys as item
         where item.user_id =
             '66666666-6666-4666-8666-666666666666'
           and item.response_body::text ~
               '(Cached private|Replay secret|09:00|10:30|tracked_seconds|elapsed_seconds|server_now)'
    ),
    0::bigint,
    'no title, notes, schedule, focus timestamp, or elapsed history survives in retained responses'
);

select set_config(
    'request.jwt.claim.sub',
    '66666666-6666-4666-8666-666666666666',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select throws_ok(
    $$
        select public.api_create_task(
            '{"title":"Replay must not recreate"}'::jsonb,
            'task-create-replay-key'
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Task',
    'an exact create replay cannot recreate a deleted task'
);

select throws_ok(
    $$
        select public.api_update_task(
            'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
            '{"notes":"Replay secret notes"}'::jsonb,
            9,
            'task-update-replay-key'
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Task',
    'an exact update replay cannot return an incomplete Task 200'
);

select throws_ok(
    $$
        select public.api_set_task_completion(
            'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
            true,
            9,
            'task-complete-replay-key'
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Task',
    'an exact completion replay fails consistently after task deletion'
);

select throws_ok(
    $$
        select public.api_timer_action_legacy_replay(
            'stop',
            null,
            'timer-legacy-stop-key'
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Task',
    'a legacy timer replay cannot return deleted focus history'
);

select throws_ok(
    $$
        select public.api_timer_action(
            'stop',
            null,
            'timer-legacy-stop-key'
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Task',
    'the deprecated timer alias uses the same deleted-resource guard'
);

select throws_ok(
    $$
        select public.api_timer_action(
            'stop',
            null,
            'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4',
            10,
            'timer-v2-stop-replay-key'
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Task',
    'a v2 timer replay cannot return deleted focus history'
);

select throws_ok(
    $$
        select public.api_timer_action_v3(
            'stop',
            null,
            'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4',
            10,
            timestamptz '2026-01-01 00:00:00+00',
            3600,
            'timer-v3-stop-replay-key'
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Task',
    'a v3 timer replay cannot return deleted focus history'
);

select throws_ok(
    $$
        select public.api_timer_action_v3(
            'stop',
            null,
            'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee4',
            10,
            timestamptz '2026-01-01 00:00:00+00',
            3599,
            'timer-v3-stop-replay-key'
        )
    $$,
    '23505',
    'MOLIP_CONFLICT: key was already used for a different request',
    'the v3 request hash is checked before its deleted-resource marker'
);

select throws_ok(
    $$
        select public.api_create_task(
            '{"title":"A different request"}'::jsonb,
            'task-create-replay-key'
        )
    $$,
    '23505',
    'MOLIP_CONFLICT: key was already used for a different request',
    'deleted-resource markers preserve the original hash conflict contract'
);

reset role;

select results_eq(
    $$
        select current_timer_id, revision
          from public.focus_states
         where user_id = '66666666-6666-4666-8666-666666666666'
    $$,
    $$
        values (null::uuid, 11::bigint)
    $$,
    'blocked Task and timer replays cannot mutate the cleared focus revision'
);

select is(
    (
        select count(*)
          from (
              select id
                from public.timers
               where task_id =
                   'dddddddd-dddd-4ddd-8ddd-ddddddddddd4'
              union all
              select id
                from public.timer_segments
               where task_id =
                   'dddddddd-dddd-4ddd-8ddd-ddddddddddd4'
          ) as replay_history
    ),
    0::bigint,
    'blocked replays cannot recreate deleted timer history'
);

select is(
    (
        select count(*)
          from public.tasks as task
         where task.user_id =
             '66666666-6666-4666-8666-666666666666'
           and task.deleted_at is null
           and task.title = 'Replay must not recreate'
    ),
    0::bigint,
    'a retained create key cannot produce a replacement live task'
);

-- Delete responses contain only the identifier and retain their 204 replay
-- semantics. They are tagged after insertion but intentionally not scrubbed.
insert into public.idempotency_keys(
    user_id,
    key,
    method,
    path,
    request_hash,
    status_code,
    response_body
)
values (
    '66666666-6666-4666-8666-666666666666',
    'task-delete-replay-key',
    'DELETE',
    'api_delete_task',
    public._molip_request_hash(
        'api_delete_task',
        jsonb_build_object(
            'task_id', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
            'base_version', 9
        )
    ),
    204,
    jsonb_build_object(
        'id', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4'
    )
);

select set_config(
    'request.jwt.claim.sub',
    '66666666-6666-4666-8666-666666666666',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select is(
    public.api_delete_task(
        'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
        9,
        'task-delete-replay-key'
    ) ->> 'id',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
    'an exact delete replay remains a successful minimal response'
);

reset role;

select ok(
    (
        select
            item.status_code = 204
            and item.resource_kind = 'task'
            and item.resource_id =
                'dddddddd-dddd-4ddd-8ddd-ddddddddddd4'
            and item.response_body = jsonb_build_object(
                'id', 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4'
            )
          from public.idempotency_keys as item
         where item.user_id =
             '66666666-6666-4666-8666-666666666666'
           and item.key = 'task-delete-replay-key'
    ),
    'delete idempotency remains content-free and replayable at 204'
);

-- Project names/colors use the same retained-key contract: create/update keys
-- are preserved to prevent duplicate mutations, but their cached content is
-- erased atomically when the project row is deleted.
insert into public.idempotency_keys(
    user_id,
    key,
    method,
    path,
    request_hash,
    status_code,
    response_body
)
values
    (
        '66666666-6666-4666-8666-666666666666',
        'project-create-replay-key',
        'POST',
        'api_create_project',
        public._molip_request_hash(
            'api_create_project',
            jsonb_build_object(
                'name', 'Private project name',
                'color', '#123ABC'
            )
        ),
        201,
        jsonb_build_object(
            'id', 'aaaaaaaa-6666-4666-8666-666666666666',
            'name', 'Private project name',
            'color', '#123ABC'
        )
    ),
    (
        '66666666-6666-4666-8666-666666666666',
        'project-update-replay-key',
        'PATCH',
        'api_update_project',
        public._molip_request_hash(
            'api_update_project',
            jsonb_build_object(
                'project_id',
                    'aaaaaaaa-6666-4666-8666-666666666666',
                'patch', jsonb_build_object(
                    'name', 'Cached renamed project',
                    'color', '#ABCDEF'
                )
            )
        ),
        200,
        jsonb_build_object(
            'id', 'aaaaaaaa-6666-4666-8666-666666666666',
            'name', 'Cached renamed project',
            'color', '#ABCDEF'
        )
    );

select set_config(
    'request.jwt.claim.sub',
    '66666666-6666-4666-8666-666666666666',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select is(
    public.api_create_project(
        'Private project name',
        '#123ABC',
        'project-create-replay-key'
    ) ->> 'id',
    'aaaaaaaa-6666-4666-8666-666666666666',
    'a retained project create response is tagged at the public boundary'
);

select is(
    public.api_update_project(
        'aaaaaaaa-6666-4666-8666-666666666666',
        jsonb_build_object(
            'name', 'Cached renamed project',
            'color', '#ABCDEF'
        ),
        'project-update-replay-key'
    ) ->> 'name',
    'Cached renamed project',
    'a retained project update response is tagged at the public boundary'
);

select is(
    public.api_delete_project(
        'aaaaaaaa-6666-4666-8666-666666666666',
        'project-delete-replay-key'
    ) ->> 'id',
    'aaaaaaaa-6666-4666-8666-666666666666',
    'project deletion completes through the guarded public boundary'
);

reset role;

select is(
    (
        select count(*)
          from public.idempotency_keys as item
         where item.user_id =
             '66666666-6666-4666-8666-666666666666'
           and item.key in (
               'project-create-replay-key',
               'project-update-replay-key'
           )
           and item.resource_kind = 'project'
           and item.resource_id =
               'aaaaaaaa-6666-4666-8666-666666666666'
           and item.status_code = 410
           and item.response_body = jsonb_build_object(
               'id', 'aaaaaaaa-6666-4666-8666-666666666666',
               '_molip_replay_state', 'project_deleted'
           )
    ),
    2::bigint,
    'project deletion immediately replaces create/update caches with one marker'
);

select ok(
    (
        select
            item.status_code = 204
            and item.resource_kind = 'project'
            and item.resource_id =
                'aaaaaaaa-6666-4666-8666-666666666666'
            and item.response_body = jsonb_build_object(
                'id', 'aaaaaaaa-6666-4666-8666-666666666666'
            )
          from public.idempotency_keys as item
         where item.user_id =
             '66666666-6666-4666-8666-666666666666'
           and item.key = 'project-delete-replay-key'
    ),
    'project delete keeps its content-free 204 replay response'
);

select is(
    (
        select count(*)
          from public.idempotency_keys as item
         where item.user_id =
             '66666666-6666-4666-8666-666666666666'
           and item.resource_kind = 'project'
           and item.response_body::text ~
               '(Private project name|Cached renamed project|123ABC|ABCDEF)'
    ),
    0::bigint,
    'no project name or color survives in retained project responses'
);

select set_config(
    'request.jwt.claim.sub',
    '66666666-6666-4666-8666-666666666666',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select throws_ok(
    $$
        select public.api_create_project(
            'Private project name',
            '#123ABC',
            'project-create-replay-key'
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Project',
    'an exact project create replay cannot recreate a deleted project'
);

select throws_ok(
    $$
        select public.api_update_project(
            'aaaaaaaa-6666-4666-8666-666666666666',
            jsonb_build_object(
                'name', 'Cached renamed project',
                'color', '#ABCDEF'
            ),
            'project-update-replay-key'
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Project',
    'an exact project update replay cannot return a stale Project 200'
);

select throws_ok(
    $$
        select public.api_create_project(
            'A different project request',
            '#123ABC',
            'project-create-replay-key'
        )
    $$,
    '23505',
    'MOLIP_CONFLICT: key was already used for a different request',
    'project markers preserve the original request-hash conflict'
);

select is(
    public.api_delete_project(
        'aaaaaaaa-6666-4666-8666-666666666666',
        'project-delete-replay-key'
    ) ->> 'id',
    'aaaaaaaa-6666-4666-8666-666666666666',
    'an exact project delete replay remains successful'
);

reset role;

select is(
    (
        select count(*)
          from public.projects as project
         where project.id =
             'aaaaaaaa-6666-4666-8666-666666666666'
    ),
    0::bigint,
    'retained project keys cannot recreate the deleted project row'
);

select ok(
    (
        select
            task.project_id is null
            and task.title = '-'
            and task.notes = ''
            and task.estimate_minutes = 0
            and task.priority = 0
            and task.due_at is null
            and task.scheduled_date is null
            and task.completed_at is null
            and task.created_at = task.deleted_at
            and task.updated_at = task.deleted_at
            and task.planned_start_time is null
            and task.planned_end_time is null
            and task.planned_end_day_offset = 0
            and task.duration_minutes is null
            and task.schedule_input_mode = 'end_time'
            and not task.reminder_enabled
            and task.reminder_offset_minutes is null
            and task.repeat_frequency = 'none'
            and task.repeat_interval = 1
            and task.repeat_end_type = 'never'
            and task.repeat_end_date is null
            and task.repeat_end_count is null
            and task.recurrence_series_id is null
            and task.recurrence_sequence = 1
            and task.recurrence_anchor_date is null
            and task.recurrence_next_task_id is null
            and not task.recurrence_materialized
            and task.version = 1
            and task.deleted_at is not null
          from public.tasks as task
         where task.id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4'
    ),
    'soft deletion retains only neutral schema constants around id, owner, and deleted_at'
);

select throws_ok(
    $$
        update public.tasks
           set deleted_at = null
         where id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4'
    $$,
    'P0001',
    'MOLIP_CONFLICT: Deleted task tombstones cannot be restored',
    'a scrubbed tombstone cannot be reactivated as a blank task'
);

update public.tasks
   set deleted_at = clock_timestamp() - interval '29 days 2 hours'
 where id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
update public.tasks
   set deleted_at = clock_timestamp() - interval '28 days'
 where id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2';

select set_config(
    'molip.timer_write_protocol',
    'revisioned-v2',
    true
);

insert into public.timers(
    id,
    user_id,
    task_id,
    status,
    started_at,
    segment_started_at
)
values (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3',
    '66666666-6666-4666-8666-666666666666',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd3',
    'running',
    clock_timestamp() - interval '1 hour',
    clock_timestamp() - interval '1 hour'
);

insert into public.timer_segments(
    id,
    timer_id,
    user_id,
    task_id,
    started_at,
    ended_at
)
values (
    'ffffffff-ffff-4fff-8fff-fffffffffff3',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3',
    '66666666-6666-4666-8666-666666666666',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd3',
    clock_timestamp() - interval '2 hours',
    clock_timestamp() - interval '90 minutes'
);

set local session_replication_role = replica;
update public.tasks
   set deleted_at = clock_timestamp() - interval '31 days'
 where id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3';
set local session_replication_role = origin;

select set_config(
    'molip.test_focus_revision_before_purge',
    (
        select revision::text
          from public.focus_states
         where user_id = '66666666-6666-4666-8666-666666666666'
    ),
    true
);

insert into public.idempotency_keys(
    user_id,
    key,
    method,
    path,
    request_hash,
    status_code,
    response_body,
    expires_at
)
values
    (
        '66666666-6666-4666-8666-666666666666',
        'expired-retention-key',
        'POST',
        '/retention-test',
        decode(repeat('00', 32), 'hex'),
        200,
        '{}'::jsonb,
        clock_timestamp() - interval '1 second'
    ),
    (
        '66666666-6666-4666-8666-666666666666',
        'future-retention-key',
        'POST',
        '/retention-test',
        decode(repeat('11', 32), 'hex'),
        200,
        '{}'::jsonb,
        clock_timestamp() + interval '1 day'
    );

select results_eq(
    $$
        select
            (result ->> 'idempotency_keys')::bigint,
            (result ->> 'focus_states')::bigint,
            (result ->> 'timer_segments')::bigint,
            (result ->> 'timers')::bigint,
            (result ->> 'tasks')::bigint,
            (result ->> 'batch_limit')::integer,
            (result ->> 'max_batches')::integer,
            (result ->> 'batches_run')::integer,
            (result ->> 'remaining_tasks')::bigint,
            (result ->> 'remaining_idempotency_keys')::bigint,
            (result ->> 'drained')::boolean
          from (
              select public._molip_purge_expired_data() as result
          ) as cleanup
    $$,
    $$
        values (
            1::bigint,
            1::bigint,
            1::bigint,
            1::bigint,
            2::bigint,
            1000::integer,
            10::integer,
            1::integer,
            0::bigint,
            0::bigint,
            true
        )
    $$,
    'hourly cleanup reports a fully drained bounded multi-batch run'
);

select results_eq(
    $$
        select current_timer_id, revision
          from public.focus_states
         where user_id = '66666666-6666-4666-8666-666666666666'
    $$,
    $$
        values (
            null::uuid,
            current_setting(
                'molip.test_focus_revision_before_purge'
            )::bigint + 1
        )
    $$,
    'defensive purge clears a corrupt cursor and advances its revision exactly once'
);

select is(
    (
        select count(*)
          from public.tasks
         where id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'
    ),
    0::bigint,
    'a minimal tombstone is physically deleted before the 30-day maximum'
);

select is(
    (
        select count(*)
          from public.tasks
         where id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2'
    ),
    1::bigint,
    'a minimal tombstone newer than the cutoff remains pending'
);

select is(
    (
        select count(*)
          from public.tasks
         where id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3'
    ),
    0::bigint,
    'cleanup cannot retain a legacy active-timer tombstone past the maximum'
);

select is(
    (
        select count(*)
          from (
              select id
                from public.timers
               where task_id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3'
              union all
              select id
                from public.timer_segments
               where task_id = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3'
          ) as corrupt_history
    ),
    0::bigint,
    'defensive purge removes corrupt timer and segment history'
);

select results_eq(
    $$
        select key
          from public.idempotency_keys
         where user_id = '66666666-6666-4666-8666-666666666666'
           and path = '/retention-test'
         order by key
    $$,
    $$
        values ('future-retention-key'::text)
    $$,
    'only unexpired idempotency responses remain'
);

insert into public.tasks(id, user_id, title, deleted_at, created_at, updated_at)
select
    extensions.gen_random_uuid(),
    '66666666-6666-4666-8666-666666666666',
    '-',
    clock_timestamp() - interval '31 days',
    clock_timestamp() - interval '31 days',
    clock_timestamp() - interval '31 days'
  from generate_series(1, 1001);

create temporary table retention_run_result(result jsonb) on commit drop;
insert into retention_run_result(result)
values (public._molip_purge_expired_data());

select results_eq(
    $$
        select
            (result ->> 'tasks')::bigint,
            (result ->> 'idempotency_keys')::bigint,
            (result ->> 'batch_limit')::integer,
            (result ->> 'idempotency_batch_limit')::integer,
            (result ->> 'max_batches')::integer,
            (result ->> 'batches_run')::integer,
            (result ->> 'max_tasks_per_run')::integer,
            (result ->> 'remaining_tasks')::bigint,
            (result ->> 'remaining_idempotency_keys')::bigint,
            (result ->> 'oldest_remaining_deleted_at') is not null,
            (result ->> 'drained')::boolean
          from retention_run_result
    $$,
    $$
        values (
            1001::bigint,
            0::bigint,
            1000::integer,
            5000::integer,
            10::integer,
            2::integer,
            10000::integer,
            0::bigint,
            0::bigint,
            false,
            true
        )
    $$,
    'one cron call drains multiple task batches within its fixed transaction cap'
);

select results_eq(
    $$
        select
            count(*)::bigint,
            count(*) filter (
                where deleted_at <=
                    clock_timestamp() - interval '29 days'
            )::bigint
          from public.tasks
         where user_id = '66666666-6666-4666-8666-666666666666'
    $$,
    $$
        values (2::bigint, 0::bigint)
    $$,
    'multi-batch cleanup leaves only the two newer tombstones'
);

select results_eq(
    $$
        select
            (result ->> 'tasks')::bigint,
            (result ->> 'batches_run')::integer,
            (result ->> 'remaining_tasks')::bigint,
            (result ->> 'remaining_idempotency_keys')::bigint,
            (result ->> 'oldest_remaining_deleted_at') is null,
            (result ->> 'drained')::boolean
          from (
              select public._molip_purge_expired_data() as result
          ) as cleanup
    $$,
    $$
        values (
            0::bigint,
            1::integer,
            0::bigint,
            0::bigint,
            true,
            true
        )
    $$,
    'an empty bounded rerun is idempotent and reports no backlog'
);

select set_config(
    'request.jwt.claim.sub',
    '66666666-6666-4666-8666-666666666666',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select results_eq(
    $$
        select
            (report ->> 'total_seconds')::bigint,
            (report ->> 'completed_tasks')::bigint,
            jsonb_array_length(report -> 'tasks')
          from (
              select public.api_daily_report(current_date) as report
          ) as daily
    $$,
    $$
        values (0::bigint, 0::bigint, 0::integer)
    $$,
    'soft-deleted task titles and focus time disappear from reports immediately'
);

reset role;

-- Account deletion includes an active timer to exercise both cascading owner
-- FKs and the deferred focus-state timer reference.
insert into auth.users(id, email, raw_user_meta_data)
values (
    '77777777-7777-4777-8777-777777777777',
    'account-delete-db-test@example.com',
    '{"timezone":"UTC","locale":"en"}'::jsonb
);

insert into auth.sessions(id, user_id, created_at, updated_at)
values (
    'bbbbbbbb-7777-4777-8777-777777777777',
    '77777777-7777-4777-8777-777777777777',
    clock_timestamp(),
    clock_timestamp()
);

insert into public.projects(id, user_id, name)
values (
    'aaaaaaaa-7777-4777-8777-777777777777',
    '77777777-7777-4777-8777-777777777777',
    'Delete account project'
);

insert into public.tasks(id, user_id, project_id, title)
values (
    'dddddddd-7777-4777-8777-777777777777',
    '77777777-7777-4777-8777-777777777777',
    'aaaaaaaa-7777-4777-8777-777777777777',
    'Delete account task'
);

insert into public.timers(
    id,
    user_id,
    task_id,
    status,
    started_at,
    segment_started_at
)
values (
    'eeeeeeee-7777-4777-8777-777777777777',
    '77777777-7777-4777-8777-777777777777',
    'dddddddd-7777-4777-8777-777777777777',
    'running',
    clock_timestamp(),
    clock_timestamp()
);

insert into public.idempotency_keys(
    user_id,
    key,
    method,
    path,
    request_hash,
    status_code,
    response_body
)
values (
    '77777777-7777-4777-8777-777777777777',
    'account-delete-key',
    'POST',
    '/account-delete-test',
    decode(repeat('22', 32), 'hex'),
    200,
    '{}'::jsonb
);

select set_config(
    'request.jwt.claim.sub',
    '77777777-7777-4777-8777-777777777777',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
    'request.jwt.claims',
    jsonb_build_object(
        'sub', '77777777-7777-4777-8777-777777777777',
        'role', 'authenticated',
        'session_id', 'bbbbbbbb-7777-4777-8777-777777777777'
    )::text,
    true
);
set local role authenticated;

select is(
    public.api_delete_account() ->> 'deleted',
    'true',
    'an authenticated account can delete only itself'
);

reset role;

select is(
    (
        select count(*)
          from auth.users
         where id = '77777777-7777-4777-8777-777777777777'
    ),
    0::bigint,
    'self-service account deletion removes the Auth identity'
);

select is(
    (
        select count(*)
          from public.profiles
         where id = '77777777-7777-4777-8777-777777777777'
    ),
    0::bigint,
    'account deletion removes the product profile'
);

select is(
    (
        select count(*)
          from (
              select user_id from public.projects
              union all
              select user_id from public.tasks
              union all
              select user_id from public.timers
              union all
              select user_id from public.timer_segments
              union all
              select user_id from public.focus_states
              union all
              select user_id from public.idempotency_keys
          ) as product_row
         where product_row.user_id =
             '77777777-7777-4777-8777-777777777777'
    ),
    0::bigint,
    'account deletion atomically cascades every product-data table'
);

select is(
    (
        select count(*)
          from auth.users
         where id = '44444444-4444-4444-8444-444444444444'
    ),
    1::bigint,
    'deleting one account cannot affect another identity'
);

select * from finish();
rollback;
