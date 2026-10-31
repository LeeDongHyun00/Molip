begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

-- Schema, ownership, and least-privilege invariants.

select is(
    (
        select count(*)::integer
          from pg_catalog.pg_class as relation
          join pg_catalog.pg_namespace as namespace
            on namespace.oid = relation.relnamespace
         where namespace.nspname = 'public'
           and relation.relname in (
               'profiles',
               'projects',
               'tasks',
               'timers',
               'timer_segments',
               'focus_states',
               'idempotency_keys'
           )
           and relation.relrowsecurity
    ),
    7,
    'RLS is enabled on every user-data table'
);

select is(
    (
        select array_agg(
            policy.tablename || '.' || policy.policyname
            order by policy.tablename, policy.policyname
        )
          from pg_catalog.pg_policies as policy
         where policy.schemaname = 'public'
           and policy.tablename in (
               'profiles',
               'projects',
               'tasks',
               'timers',
               'timer_segments',
               'focus_states',
               'idempotency_keys'
           )
           and 'authenticated' = any(policy.roles)
    ),
    array[
        'focus_states.focus_states_block_action_client_tokens',
        'focus_states.focus_states_select_own',
        'profiles.profiles_block_action_client_tokens',
        'profiles.profiles_select_own',
        'projects.projects_block_action_client_tokens',
        'projects.projects_select_own',
        'tasks.tasks_block_action_client_tokens',
        'tasks.tasks_select_own',
        'tasks.tasks_update_own',
        'timer_segments.timer_segments_block_action_client_tokens',
        'timer_segments.timer_segments_select_own',
        'timers.timers_block_action_client_tokens',
        'timers.timers_select_own'
    ]::text[],
    'only the reviewed authenticated read, compatibility, and action-token isolation policies exist'
);

select is(
    (
        select count(*)::integer
          from pg_catalog.pg_policies
         where schemaname = 'public'
           and tablename in (
               'profiles',
               'projects',
               'tasks',
               'timers',
               'timer_segments',
               'focus_states',
               'idempotency_keys'
           )
           and ('anon' = any(roles) or 'public' = any(roles))
    ),
    0,
    'no user-data policy grants anonymous or public access'
);

select ok(
    (
        select index_row.indisunique
               and index_row.indpred is not null
          from pg_catalog.pg_index as index_row
          join pg_catalog.pg_class as index_relation
            on index_relation.oid = index_row.indexrelid
         where index_relation.relname = 'timers_one_active_per_user_idx'
    ),
    'the one-active-timer index is partial and unique'
);

select alike(
    (
        select pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid)
          from pg_catalog.pg_index as index_row
          join pg_catalog.pg_class as index_relation
            on index_relation.oid = index_row.indexrelid
         where index_relation.relname = 'timers_one_active_per_user_idx'
    ),
    '%running%paused%',
    'the active-timer predicate covers running and paused states'
);

select ok(
    exists (
        select 1
          from pg_catalog.pg_trigger
         where tgrelid = 'public.timers'::regclass
           and tgname = 'molip_timers_require_revisioned_write'
           and not tgisinternal
           and tgenabled = 'O'
    ),
    'timer transitions require the revisioned transaction capability'
);

select ok(
    exists (
        select 1
          from pg_catalog.pg_publication_tables
         where pubname = 'supabase_realtime'
           and schemaname = 'public'
           and tablename = 'focus_states'
    ),
    'canonical focus state is published for authenticated Realtime invalidation'
);

select ok(
    exists (
        select 1
          from pg_catalog.pg_constraint as constraint_row
         where constraint_row.conrelid = 'public.focus_states'::regclass
           and constraint_row.contype = 'p'
           and constraint_row.conkey = array[
               (
                   select attribute.attnum
                     from pg_catalog.pg_attribute as attribute
                    where attribute.attrelid = 'public.focus_states'::regclass
                      and attribute.attname = 'id'
               )
           ]::smallint[]
    ),
    'focus-state DELETE replication exposes only an opaque surrogate primary key'
);

select is(
    (
        select relation.relreplident::text
          from pg_catalog.pg_class as relation
         where relation.oid = 'public.focus_states'::regclass
    ),
    'd',
    'focus-state DELETE replication keeps the default primary-key-only identity'
);

select ok(
    exists (
        select 1
          from pg_catalog.pg_constraint as constraint_row
         where constraint_row.conrelid = 'public.focus_states'::regclass
           and constraint_row.contype = 'u'
           and constraint_row.conkey = array[
               (
                   select attribute.attnum
                     from pg_catalog.pg_attribute as attribute
                    where attribute.attrelid = 'public.focus_states'::regclass
                      and attribute.attname = 'user_id'
               )
           ]::smallint[]
    ),
    'each account still owns exactly one canonical focus state'
);

select is(
    (
        select count(*)::integer
          from pg_catalog.pg_constraint
         where connamespace = 'public'::regnamespace
           and conname in (
               'tasks_project_owner_fk',
               'timers_task_owner_fk',
               'timer_segments_task_owner_fk',
               'timer_segments_timer_owner_fk'
           )
           and contype = 'f'
    ),
    4,
    'cross-owner project, task, timer, and segment references are constrained'
);

select col_type_is(
    'public',
    'tasks',
    'planned_start_time',
    'time without time zone',
    'task start times are stored as local wall-clock values'
);

select col_type_is(
    'public',
    'tasks',
    'planned_end_time',
    'time without time zone',
    'task end times are stored as local wall-clock values'
);

select col_type_is(
    'public',
    'tasks',
    'planned_end_day_offset',
    'smallint',
    'task end dates use a bounded civil-day offset'
);

select is(
    (
        select count(*)::integer
          from pg_catalog.pg_constraint
         where conrelid = 'public.tasks'::regclass
           and conname in (
               'tasks_planned_time_pair_check',
               'tasks_planned_time_minute_precision_check',
               'tasks_planned_time_range_check'
           )
           and contype = 'c'
           and convalidated
    ),
    3,
    'task schedule pair, minute precision, and overnight range are DB constraints'
);

select ok(
    exists (
        select 1
          from pg_catalog.pg_constraint
         where conrelid = 'public.tasks'::regclass
           and conname = 'tasks_client_date_range_check'
           and contype = 'c'
           and convalidated
    ),
    'task dates are constrained to the client-supported year range'
);

select ok(
    not has_table_privilege('anon', 'public.projects', 'SELECT')
    and not has_table_privilege('anon', 'public.tasks', 'SELECT')
    and not has_table_privilege('anon', 'public.timers', 'SELECT')
    and not has_table_privilege('anon', 'public.focus_states', 'SELECT'),
    'anonymous clients have no direct data read privileges'
);

select ok(
    has_table_privilege('authenticated', 'public.projects', 'SELECT')
    and has_table_privilege('authenticated', 'public.tasks', 'SELECT')
    and has_table_privilege('authenticated', 'public.timers', 'SELECT')
    and has_table_privilege(
        'authenticated',
        'public.focus_states',
        'SELECT'
    ),
    'authenticated clients can read rows subject to RLS'
);

select ok(
    not has_table_privilege('authenticated', 'public.profiles', 'UPDATE')
    and
    not has_table_privilege('authenticated', 'public.projects', 'INSERT')
    and not has_table_privilege('authenticated', 'public.projects', 'UPDATE')
    and not has_table_privilege('authenticated', 'public.projects', 'DELETE')
    and not has_table_privilege('authenticated', 'public.tasks', 'INSERT')
    and not has_table_privilege('authenticated', 'public.timers', 'INSERT')
    and not has_table_privilege(
        'authenticated',
        'public.focus_states',
        'UPDATE'
    ),
    'timezone changes and project/task creation or mutation are RPC-only'
);

select ok(
    not has_column_privilege(
        'authenticated',
        'public.tasks',
        'planned_start_time',
        'UPDATE'
    )
    and not has_column_privilege(
        'authenticated',
        'public.tasks',
        'planned_end_time',
        'UPDATE'
    )
    and not has_column_privilege(
        'authenticated',
        'public.tasks',
        'planned_end_day_offset',
        'UPDATE'
    )
    and not has_column_privilege(
        'authenticated',
        'public.tasks',
        'recurrence_materialized',
        'UPDATE'
    )
    and not has_column_privilege(
        'authenticated',
        'public.tasks',
        'completed_at',
        'UPDATE'
    ),
    'task mutations are RPC-only and cannot bypass version checks'
);

select ok(
    not has_any_column_privilege('authenticated', 'public.tasks', 'UPDATE')
    and not has_table_privilege('authenticated', 'public.tasks', 'DELETE'),
    'no tasks column is directly writable, so tasks_update_own stays inert'
);

select ok(
    not has_table_privilege('authenticated', 'public.timers', 'UPDATE')
    and not has_table_privilege('authenticated', 'public.timers', 'DELETE')
    and not has_table_privilege('authenticated', 'public.timer_segments', 'INSERT')
    and not has_table_privilege('authenticated', 'public.idempotency_keys', 'SELECT'),
    'timer, segment, and idempotency internals cannot be forged directly'
);

select ok(
    has_function_privilege(
        'authenticated',
        'public.api_create_project(text,text,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_update_project(uuid,jsonb,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_delete_project(uuid,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_timer_action(text,uuid,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_timer_action_legacy_replay(text,uuid,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_timer_action(text,uuid,uuid,bigint,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_timer_action_v3(text,uuid,uuid,bigint,timestamptz,bigint,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_daily_report(date)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_task_activity_report(text,date)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_tasks_for_date(date)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_update_profile(jsonb)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_claim_profile_preferences(text,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_delete_account()',
        'EXECUTE'
    ),
    'authenticated clients can execute the public API RPCs'
);

select ok(
    not has_function_privilege(
        'anon',
        'public.api_create_project(text,text,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_update_project(uuid,jsonb,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_delete_project(uuid,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_timer_action(text,uuid,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_timer_action_legacy_replay(text,uuid,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_timer_action(text,uuid,uuid,bigint,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_timer_action_v3(text,uuid,uuid,bigint,timestamptz,bigint,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_daily_report(date)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_task_activity_report(text,date)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_tasks_for_date(date)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_update_profile(jsonb)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_claim_profile_preferences(text,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_delete_account()',
        'EXECUTE'
    ),
    'anonymous clients cannot execute protected RPCs'
);

select ok(
    not has_function_privilege(
        'authenticated',
        'public._molip_require_user()',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_timer_snapshot(uuid,timestamptz)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_derive_task_schedule()',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_guard_client_date_range()',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_guard_completed_recurrence_change()',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_require_revisioned_timer_write()',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_set_task_completion(uuid,boolean,bigint,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_purge_expired_data()',
        'EXECUTE'
    ),
    'internal helpers are not directly executable'
);

select ok(
    not has_function_privilege(
        'authenticated',
        'public._molip_sync_task_successor(uuid,uuid,uuid)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_create_task_before_overnight(jsonb,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_update_task_before_overnight(uuid,jsonb,bigint,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_api_set_task_completion_before_lookahead(uuid,boolean,bigint,text)',
        'EXECUTE'
    ),
    'overnight and recurrence wrapper implementations remain private'
);

select is(
    (
        select count(*)::integer
          from pg_catalog.pg_proc as procedure
          join pg_catalog.pg_namespace as namespace
            on namespace.oid = procedure.pronamespace
         where namespace.nspname = 'public'
           and procedure.proname like 'api\_%' escape '\'
           and procedure.prosecdef
           and exists (
               select 1
                 from unnest(procedure.proconfig) as setting
                where setting like 'search_path=%'
           )
    ),
    (
        select count(*)::integer
          from pg_catalog.pg_proc as procedure
          join pg_catalog.pg_namespace as namespace
            on namespace.oid = procedure.pronamespace
         where namespace.nspname = 'public'
           and procedure.proname like 'api\_%' escape '\'
    ),
    'every public API RPC is SECURITY DEFINER with an explicit search_path'
);

select ok(
    pg_catalog.pg_get_functiondef(
        'public.api_timer_action(text,uuid,uuid,bigint,text)'::regprocedure
    ) like '%set_config(%molip.timer_write_protocol%revisioned-v2%'
    and pg_catalog.pg_get_functiondef(
        'public.api_timer_action_v3(text,uuid,uuid,bigint,timestamptz,bigint,text)'::regprocedure
    ) like '%set_config(%molip.timer_write_protocol%revisioned-v2%'
    and pg_catalog.pg_get_functiondef(
        'public.api_set_task_completion(uuid,boolean,bigint,text)'::regprocedure
    ) like '%set_config(%molip.timer_write_protocol%revisioned-v2%',
    'revisioned timer and completion RPCs set the transaction-local write capability'
);

select ok(
    (
        strpos(
            pg_catalog.pg_get_functiondef(
                'public._molip_api_update_project_before_retention_guard(uuid,jsonb,text)'::regprocedure
            ),
            'from public.profiles'
        )
        < strpos(
            pg_catalog.pg_get_functiondef(
                'public._molip_api_update_project_before_retention_guard(uuid,jsonb,text)'::regprocedure
            ),
            'from public.idempotency_keys'
        )
    )
    and (
        strpos(
            pg_catalog.pg_get_functiondef(
                'public._molip_api_update_project_before_retention_guard(uuid,jsonb,text)'::regprocedure
            ),
            'from public.idempotency_keys'
        )
        < strpos(
            pg_catalog.pg_get_functiondef(
                'public._molip_api_update_project_before_retention_guard(uuid,jsonb,text)'::regprocedure
            ),
            'from public.projects as project'
        )
    )
    and (
        strpos(
            pg_catalog.pg_get_functiondef(
                'public._molip_api_delete_project_before_retention_guard(uuid,text)'::regprocedure
            ),
            'from public.profiles'
        )
        < strpos(
            pg_catalog.pg_get_functiondef(
                'public._molip_api_delete_project_before_retention_guard(uuid,text)'::regprocedure
            ),
            'from public.idempotency_keys'
        )
    )
    and (
        strpos(
            pg_catalog.pg_get_functiondef(
                'public._molip_api_delete_project_before_retention_guard(uuid,text)'::regprocedure
            ),
            'from public.idempotency_keys'
        )
        < strpos(
            pg_catalog.pg_get_functiondef(
                'public._molip_api_delete_project_before_retention_guard(uuid,text)'::regprocedure
            ),
            'from public.projects as project'
        )
    )
    and pg_catalog.pg_get_functiondef(
        'public.api_update_project(uuid,jsonb,text)'::regprocedure
    ) like
        '%_molip_api_update_project_before_retention_guard%_molip_finish_idempotent_project_response%'
    and pg_catalog.pg_get_functiondef(
        'public.api_delete_project(uuid,text)'::regprocedure
    ) like
        '%_molip_api_delete_project_before_retention_guard%_molip_finish_idempotent_project_response%'
    ,
    'project mutations lock profile, idempotency state, then project rows'
);

-- Fixed Auth users exercise the real signup profile trigger without carrying
-- production credentials or requiring HTTP Auth during a database-only test.

insert into auth.users(id, email, raw_user_meta_data)
values
    (
        '11111111-1111-4111-8111-111111111111',
        'alice-db-test@example.com',
        '{"timezone":"Asia/Seoul"}'::jsonb
    ),
    (
        '22222222-2222-4222-8222-222222222222',
        'bob-db-test@example.com',
        '{"timezone":"Not/A_Zone"}'::jsonb
    );

select is(
    (
        select timezone
          from public.profiles
         where id = '11111111-1111-4111-8111-111111111111'
    ),
    'Asia/Seoul',
    'signup metadata provisions a valid IANA timezone'
);

select is(
    (
        select timezone
          from public.profiles
         where id = '22222222-2222-4222-8222-222222222222'
    ),
    'UTC',
    'invalid signup timezone metadata safely falls back to UTC'
);

insert into public.projects(id, user_id, name, color)
values
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        '11111111-1111-4111-8111-111111111111',
        'Alice seeded project',
        '#123ABC'
    ),
    (
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
        '22222222-2222-4222-8222-222222222222',
        'Bob seeded project',
        null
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
    scheduled_date
)
values
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
        '11111111-1111-4111-8111-111111111111',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        'Alice boundary task',
        'searchable needle',
        25,
        4,
        (clock_timestamp() at time zone 'Asia/Seoul')::date::timestamp
            at time zone 'Asia/Seoul',
        null
    ),
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab2',
        '11111111-1111-4111-8111-111111111111',
        null,
        'Alice next boundary',
        '',
        0,
        2,
        ((clock_timestamp() at time zone 'Asia/Seoul')::date + 1)::timestamp
            at time zone 'Asia/Seoul',
        null
    ),
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab3',
        '11111111-1111-4111-8111-111111111111',
        null,
        'Alice scheduled-only task',
        '',
        0,
        1,
        null,
        (clock_timestamp() at time zone 'Asia/Seoul')::date
    ),
    (
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
        '22222222-2222-4222-8222-222222222222',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
        'Bob private task',
        '',
        0,
        2,
        null,
        null
    );

select set_config(
    'request.jwt.claim.sub',
    '11111111-1111-4111-8111-111111111111',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select is(
    (select count(*) from public.profiles),
    1::bigint,
    'Alice can read only her profile through RLS'
);

select is(
    (select count(*) from public.projects),
    1::bigint,
    'Alice can read only her project through RLS'
);

select is(
    (select count(*) from public.tasks),
    3::bigint,
    'Alice can read only her tasks through RLS'
);

select throws_ok(
    $$
        update public.projects
           set name = 'Attempted cross-owner update'
         where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
    $$,
    '42501',
    'permission denied for table projects',
    'authenticated callers cannot bypass idempotent project updates'
);

select throws_ok(
    $$
        insert into public.projects(user_id, name)
        values (
            '22222222-2222-4222-8222-222222222222',
            'Forged owner'
        )
    $$,
    '42501',
    'permission denied for table projects',
    'authenticated callers cannot bypass idempotent project creation'
);

select throws_ok(
    $$
        insert into public.timers(
            user_id,
            task_id,
            status,
            started_at,
            segment_started_at
        )
        values (
            '11111111-1111-4111-8111-111111111111',
            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
            'running',
            clock_timestamp(),
            clock_timestamp()
        )
    $$,
    '42501',
    'permission denied for table timers',
    'authenticated callers cannot forge timer state'
);

select is(
    jsonb_array_length(
        public.api_list_tasks(
            '{"today":true,"q":"needle","priority":4}'::jsonb
        ) -> 'tasks'
    ),
    1,
    'today, search, and priority filters compose'
);

select ok(
    (
        public.api_list_tasks('{"today":true}'::jsonb) -> 'tasks'
    ) @> jsonb_build_array(
        jsonb_build_object(
            'id',
            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1'::uuid
        )
    ),
    'the local-day start boundary is included'
);

select ok(
    not (
        (
            public.api_list_tasks('{"today":true}'::jsonb) -> 'tasks'
        ) @> jsonb_build_array(
            jsonb_build_object(
                'id',
                'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab2'::uuid
            )
        )
    ),
    'the exact next local-day boundary is excluded'
);

select ok(
    (
        public.api_list_tasks('{"today":true}'::jsonb) -> 'tasks'
    ) @> jsonb_build_array(
        jsonb_build_object(
            'id',
            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab3'::uuid
        )
    ),
    'a scheduled-only task is included in the today view'
);

select is(
    (
        public.api_create_project(
            'Created once',
            null,
            'project-idempotency-key'
        ) ->> 'id'
    ),
    (
        public.api_create_project(
            'Created once',
            null,
            'project-idempotency-key'
        ) ->> 'id'
    ),
    'an identical project retry replays the same response'
);

select is(
    (
        select count(*)
          from public.projects
         where name = 'Created once'
    ),
    1::bigint,
    'an identical idempotent retry creates exactly one row'
);

select throws_ok(
    $$
        select public.api_create_project(
            'Different payload',
            null,
            'project-idempotency-key'
        )
    $$,
    '23505',
    'MOLIP_CONFLICT: key was already used for a different request',
    'an idempotency key cannot be reused with a different payload'
);

select set_config(
    'molip.test_project_id',
    (
        select id::text
          from public.projects
         where name = 'Created once'
    ),
    true
);

select is(
    (
        public.api_update_project(
            current_setting('molip.test_project_id')::uuid,
            '{"name":"Updated once","color":"#ABCDEF"}'::jsonb,
            'project-update-idempotency-key'
        ) ->> 'name'
    ),
    'Updated once',
    'project updates run through the mutation RPC'
);

select is(
    public.api_update_project(
        current_setting('molip.test_project_id')::uuid,
        '{"color":"#ABCDEF","name":"Updated once"}'::jsonb,
        'project-update-idempotency-key'
    ),
    public.api_update_project(
        current_setting('molip.test_project_id')::uuid,
        '{"name":"Updated once","color":"#ABCDEF"}'::jsonb,
        'project-update-idempotency-key'
    ),
    'an identical project update replays the stored response'
);

select throws_ok(
    $$
        select public.api_update_project(
            current_setting('molip.test_project_id')::uuid,
            '{"name":"Changed replay"}'::jsonb,
            'project-update-idempotency-key'
        )
    $$,
    '23505',
    'MOLIP_CONFLICT: key was already used for a different request',
    'a project update key cannot be reused for another payload'
);

select throws_ok(
    $$
        delete from public.projects
         where id = current_setting('molip.test_project_id')::uuid
    $$,
    '42501',
    'permission denied for table projects',
    'authenticated callers cannot bypass idempotent project deletion'
);

select public.api_create_task(
    jsonb_build_object(
        'title', 'Project deletion detaches me',
        'project_id', current_setting('molip.test_project_id')
    ),
    'project-detach-task-key'
);

select is(
    (
        public.api_delete_project(
            current_setting('molip.test_project_id')::uuid,
            'project-delete-idempotency-key'
        ) ->> 'id'
    ),
    current_setting('molip.test_project_id'),
    'project deletion runs through the mutation RPC'
);

select is(
    public.api_delete_project(
        current_setting('molip.test_project_id')::uuid,
        'project-delete-idempotency-key'
    ),
    public.api_delete_project(
        current_setting('molip.test_project_id')::uuid,
        'project-delete-idempotency-key'
    ),
    'an identical project deletion replays after the row is gone'
);

select is(
    (
        select project_id
          from public.tasks
         where title = 'Project deletion detaches me'
    ),
    null::uuid,
    'project deletion atomically detaches owned tasks'
);

select throws_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title',
                'Cross-owner task',
                'project_id',
                'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
            ),
            'cross-owner-task-key'
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Project',
    'task creation cannot attach another user project'
);

select is(
    (
        public.api_create_task(
            jsonb_build_object(
                'title', 'Derived schedule task',
                'scheduled_date', '2030-03-02',
                'start_time', '09:15',
                'end_time', '10:45',
                'estimate_minutes', 999
            ),
            'derived-schedule-task-key'
        ) ->> 'estimate_minutes'
    )::integer,
    90,
    'task creation derives the estimate from the local time range'
);

select is(
    public.api_create_task(
        jsonb_build_object(
            'title', 'Derived schedule task',
            'scheduled_date', '2030-03-02',
            'start_time', '09:15',
            'end_time', '10:45',
            'estimate_minutes', 999
        ),
        'derived-schedule-task-key'
    ) ->> 'start_time',
    '09:15',
    'task JSON exposes the canonical start_time field'
);

select is(
    public.api_create_task(
        jsonb_build_object(
            'title', 'Derived schedule task',
            'scheduled_date', '2030-03-02',
            'start_time', '09:15',
            'end_time', '10:45',
            'estimate_minutes', 999
        ),
        'derived-schedule-task-key'
    ) ->> 'end_time',
    '10:45',
    'task JSON exposes the canonical end_time field'
);

select throws_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Incomplete schedule',
                'start_time', '09:00'
            ),
            'incomplete-schedule-key'
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: end_time is required in end_time mode',
    'task creation rejects a partial time pair'
);

select is(
    (
        public.api_create_task(
            jsonb_build_object(
                'title', 'Overnight end-time schedule',
                'scheduled_date', '2030-03-02',
                'start_time', '23:00',
                'end_time', '01:00'
            ),
            'overnight-end-time-key'
        ) ->> 'end_day_offset'
    )::integer,
    1,
    'an earlier end clock is canonically scheduled on the following day'
);

select is(
    (
        public.api_get_task((
            select id
              from public.tasks
             where title = 'Overnight end-time schedule'
        )) ->> 'duration_minutes'
    )::integer,
    120,
    'overnight end-time schedules derive a positive duration'
);

select is(
    (
        public.api_create_task(
            jsonb_build_object(
                'title', 'Overnight duration schedule',
                'scheduled_date', '2030-03-02',
                'start_time', '23:30',
                'schedule_input_mode', 'duration',
                'duration_minutes', 90
            ),
            'overnight-duration-key'
        ) ->> 'end_time'
    ),
    '01:00',
    'duration mode wraps the canonical end clock across midnight'
);

select is(
    (
        public.api_get_task((
            select id
              from public.tasks
             where title = 'Overnight duration schedule'
        )) ->> 'end_day_offset'
    )::integer,
    1,
    'duration mode returns the inferred following-day offset'
);

select set_config(
    'molip.test_overnight_task_id',
    (
        select id::text
          from public.tasks
         where title = 'Overnight duration schedule'
    ),
    true
);

select set_config(
    'molip.test_overnight_base_version',
    (
        select version::text
          from public.tasks
         where id = current_setting('molip.test_overnight_task_id')::uuid
    ),
    true
);

select set_config(
    'molip.test_overnight_update_response',
    public.api_update_task(
        current_setting('molip.test_overnight_task_id')::uuid,
        jsonb_build_object(
            'start_time', '23:45',
            'end_time', '00:15',
            'end_day_offset', 1,
            'schedule_input_mode', 'end_time'
        ),
        current_setting('molip.test_overnight_base_version')::bigint,
        'overnight-update-idempotency-key'
    )::text,
    true
);

select is(
    public.api_update_task(
        current_setting('molip.test_overnight_task_id')::uuid,
        jsonb_build_object(
            'start_time', '23:45',
            'end_time', '00:15',
            'end_day_offset', 1,
            'schedule_input_mode', 'end_time'
        ),
        current_setting('molip.test_overnight_base_version')::bigint,
        'overnight-update-idempotency-key'
    ),
    current_setting('molip.test_overnight_update_response')::jsonb,
    'an overnight PATCH retry replays the final canonical response'
);

select is(
    (
        public.api_get_task(
            current_setting('molip.test_overnight_task_id')::uuid
        ) ->> 'version'
    )::bigint,
    (
        current_setting('molip.test_overnight_update_response')::jsonb
            ->> 'version'
    )::bigint,
    'the rewritten idempotency response contains the final task version'
);

select throws_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Equal schedule',
                'start_time', '11:00',
                'end_time', '11:00'
            ),
            'equal-schedule-key'
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: start_time and end_time cannot be equal',
    'equal clocks remain invalid rather than implying 24 hours'
);

select throws_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Mismatched overnight offset',
                'start_time', '23:00',
                'end_time', '01:00',
                'end_day_offset', 0
            ),
            'mismatched-overnight-offset-key'
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: end_day_offset does not match the time range',
    'an explicit end-day offset must match the clock range'
);

select public.api_create_task(
    jsonb_build_object(
        'title', 'Today overnight carryover',
        'scheduled_date', (
            (
                clock_timestamp() at time zone (
                    select timezone
                      from public.profiles
                     where id = auth.uid()
                )
            )::date - 1
        )::text,
        'start_time', '23:30',
        'end_time', '01:00'
    ),
    'today-overnight-carryover-key'
);

select public.api_create_task(
    jsonb_build_object(
        'title', 'Today regular page item',
        'scheduled_date', (
            clock_timestamp() at time zone (
                select timezone
                  from public.profiles
                 where id = auth.uid()
            )
        )::date::text
    ),
    'today-regular-page-item-key'
);

select ok(
    exists (
        select 1
          from jsonb_array_elements(
              public.api_tasks_for_date(null) -> 'tasks'
          ) as task_item(item)
         where task_item.item ->> 'title' = 'Today overnight carryover'
           and task_item.item ->> 'end_day_offset' = '1'
    ),
    'the date endpoint includes unfinished overnight carry-over'
);

select ok(
    exists (
        select 1
          from jsonb_array_elements(
              public.api_list_tasks('{"today":true}'::jsonb) -> 'tasks'
          ) as task_item(item)
         where task_item.item ->> 'title' = 'Today overnight carryover'
           and task_item.item ->> 'end_day_offset' = '1'
    ),
    'the Today list uses the same unfinished overnight carry-over rule'
);

select is(
    jsonb_array_length(
        public.api_list_tasks(
            '{"today":true,"limit":1}'::jsonb
        ) -> 'tasks'
    ),
    1,
    'Today carry-over respects the requested page-size ceiling'
);

select is(
    public.api_list_tasks(
        '{"today":true,"limit":1}'::jsonb
    ) -> 'tasks' -> 0 ->> 'title',
    'Today regular page item',
    'Today carry-over shares the canonical created-at page ordering'
);

reset role;

select lives_ok(
    $$
        update public.tasks
           set planned_start_time = '10:00',
               planned_end_time = '10:45',
               estimate_minutes = 999
         where title = 'Derived schedule task'
    $$,
    'direct task updates can replace a complete local time pair'
);

select is(
    (
        select estimate_minutes
          from public.tasks
         where title = 'Derived schedule task'
    ),
    45,
    'the DB trigger overrides a caller-supplied estimate on update'
);

select throws_ok(
    $$
        update public.tasks
           set planned_end_time = null
         where title = 'Derived schedule task'
    $$,
    '22023',
    'MOLIP_VALIDATION: start_time and end_time must both be set or both be null',
    'the DB trigger rejects a partial schedule update'
);

select throws_ok(
    $$
        update public.tasks
           set planned_start_time = '12:00',
               planned_end_time = '11:00'
         where title = 'Derived schedule task'
    $$,
    '22023',
    'MOLIP_VALIDATION: task duration must be between 1 and 1439 minutes',
    'the DB trigger rejects an earlier end clock without offset 1'
);

select lives_ok(
    $$
        update public.tasks
           set planned_start_time = '23:45',
               planned_end_time = '00:15',
               planned_end_day_offset = 1
         where title = 'Derived schedule task'
    $$,
    'the DB accepts an explicit following-day civil range'
);

select is(
    (
        select duration_minutes
          from public.tasks
         where title = 'Derived schedule task'
    ),
    30,
    'the generated duration includes the following-day offset'
);

select throws_ok(
    $$
        update public.tasks
           set planned_start_time = '10:00:01',
               planned_end_time = '11:00'
         where title = 'Derived schedule task'
    $$,
    '22023',
    'MOLIP_VALIDATION: start_time and end_time must use minute precision',
    'the DB trigger rejects seconds outside the public minute contract'
);

select lives_ok(
    $$
        update public.tasks
           set notes = 'legacy estimate preserved'
         where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1'
    $$,
    'legacy tasks without a planned time pair remain writable'
);

select is(
    (
        select estimate_minutes
          from public.tasks
         where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1'
    ),
    25,
    'legacy unscheduled estimates are preserved'
);

set local role authenticated;

select ok(
    (public.api_get_task(
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1'
    ) ->> 'version')::bigint >= 1
    and public.api_get_task(
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1'
    ) ? 'updated_at',
    'task DTOs expose optimistic-concurrency metadata'
);

select is(
    (
        public.api_update_task(
            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
            '{"notes":"versioned update"}'::jsonb,
            (
                public.api_get_task(
                    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1'
                ) ->> 'version'
            )::bigint,
            'versioned-update-key'
        ) ->> 'notes'
    ),
    'versioned update',
    'version-matched task patches return the canonical task'
);

select is(
    (
        public.api_update_task(
            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
            '{"notes":"versioned update"}'::jsonb,
            (
                public.api_get_task(
                    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1'
                ) ->> 'version'
            )::bigint - 1,
            'versioned-update-key'
        ) ->> 'notes'
    ),
    'versioned update',
    'an identical PATCH retry replays before checking the stale base version'
);

select throws_ok(
    $$
        select public.api_update_task(
            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
            '{"notes":"stale overwrite"}'::jsonb,
            (
                public.api_get_task(
                    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1'
                ) ->> 'version'
            )::bigint - 1,
            'stale-update-key'
        )
    $$,
    'P0001',
    'MOLIP_CONFLICT: Task version is stale',
    'a stale task patch is rejected instead of overwriting newer data'
);

select is(
    public.api_list_tasks('{"limit":1}'::jsonb) ->> 'has_more',
    'true',
    'task pagination reports when another page exists'
);

select is(
    (
        public.api_list_tasks('{"limit":1}'::jsonb)
            ->> 'next_offset'
    )::integer,
    1,
    'task pagination returns the next compatible offset'
);

select ok(
    (
        public.api_list_tasks('{"limit":1}'::jsonb)
            ->> 'next_cursor'
    ) ~ '^[A-Za-z0-9_-]+$',
    'task pagination returns an opaque base64url keyset cursor'
);

select isnt(
    public.api_list_tasks('{"limit":1}'::jsonb)
        -> 'tasks' -> 0 ->> 'id',
    public.api_list_tasks(
        jsonb_build_object(
            'limit',
            1,
            'cursor',
            public.api_list_tasks('{"limit":1}'::jsonb)
                ->> 'next_cursor'
        )
    ) -> 'tasks' -> 0 ->> 'id',
    'a keyset cursor advances without repeating the page boundary task'
);

select throws_ok(
    $$
        select public.api_list_tasks('{"cursor":"abcde"}'::jsonb)
    $$,
    '22023',
    'MOLIP_VALIDATION: cursor is invalid',
    'malformed task cursors are rejected'
);

select throws_ok(
    $$
        select public.api_list_tasks(
            jsonb_build_object(
                'cursor',
                public.api_list_tasks('{"limit":1}'::jsonb)
                    ->> 'next_cursor',
                'offset',
                0
            )
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: cursor and offset cannot be combined',
    'cursor and offset pagination cannot be mixed'
);

select lives_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Final supported recurrence date',
                'scheduled_date', '9999-12-31',
                'repeat_frequency', 'daily'
            ),
            'final-supported-date-key'
        )
    $$,
    'the final four-digit-year recurrence date is accepted'
);

select lives_ok(
    $$
        select public.api_set_task_completion(
            (
                select id
                  from public.tasks
                 where title = 'Final supported recurrence date'
            ),
            true,
            (
                public.api_get_task((
                    select id
                      from public.tasks
                     where title = 'Final supported recurrence date'
                )) ->> 'version'
            )::bigint,
            'final-date-completion-key'
        )
    $$,
    'completion terminates recurrence before generating a five-digit year'
);

select is(
    (
        select count(*)
          from public.tasks
         where recurrence_series_id = (
             select recurrence_series_id
               from public.tasks
              where title = 'Final supported recurrence date'
         )
    ),
    1::bigint,
    'no recurrence occurrence is generated outside years 0001 through 9999'
);

select throws_ok(
    $$
        select public.api_update_task(
            (
                select id
                  from public.tasks
                 where title = 'Final supported recurrence date'
            ),
            '{"repeat_interval":2}'::jsonb,
            (
                public.api_get_task((
                    select id
                      from public.tasks
                     where title = 'Final supported recurrence date'
                )) ->> 'version'
            )::bigint,
            'completed-recurrence-change-key'
        )
    $$,
    'P0001',
    'MOLIP_CONFLICT: Recurrence settings cannot change after completion',
    'active recurrence settings are immutable after task completion'
);

select public.api_create_task(
    jsonb_build_object(
        'title', 'Completed non-repeating task',
        'scheduled_date', '2032-06-01'
    ),
    'completed-non-repeat-key'
);

select public.api_set_task_completion(
    (
        select id
          from public.tasks
         where title = 'Completed non-repeating task'
    ),
    true,
    (
        public.api_get_task((
            select id
              from public.tasks
             where title = 'Completed non-repeating task'
        )) ->> 'version'
    )::bigint,
    'completed-non-repeat-done-key'
);

select throws_ok(
    $$
        select public.api_update_task(
            (
                select id
                  from public.tasks
                 where title = 'Completed non-repeating task'
            ),
            '{"repeat_frequency":"daily"}'::jsonb,
            (
                public.api_get_task((
                    select id
                      from public.tasks
                     where title = 'Completed non-repeating task'
                )) ->> 'version'
            )::bigint,
            'completed-repeat-enable-key'
        )
    $$,
    'P0001',
    'MOLIP_CONFLICT: Recurrence settings cannot change after completion',
    'recurrence cannot be enabled after task completion'
);

select public.api_create_task(
    jsonb_build_object(
        'title', 'Editable recurrence lookahead',
        'scheduled_date', '2031-01-01',
        'repeat_frequency', 'daily',
        'repeat_interval', 1,
        'repeat_end_type', 'count',
        'repeat_end_count', 3
    ),
    'editable-lookahead-create-key'
);

select set_config(
    'molip.test_lookahead_successor',
    (
        select recurrence_next_task_id::text
          from public.tasks
         where title = 'Editable recurrence lookahead'
           and recurrence_sequence = 1
    ),
    true
);

select lives_ok(
    $$
        select public.api_update_task(
            (
                select id
                  from public.tasks
                 where title = 'Editable recurrence lookahead'
                   and recurrence_sequence = 1
            ),
            '{"repeat_interval":2}'::jsonb,
            (
                select version
                  from public.tasks
                 where title = 'Editable recurrence lookahead'
                   and recurrence_sequence = 1
            ),
            'editable-lookahead-update-key'
        )
    $$,
    'recurrence edits can refresh an untouched generated successor'
);

select is(
    (
        select recurrence_next_task_id::text
          from public.tasks
         where title = 'Editable recurrence lookahead'
           and recurrence_sequence = 1
    ),
    current_setting('molip.test_lookahead_successor'),
    'safe recurrence edits retain the successor identity'
);

select is(
    (
        select scheduled_date::text
          from public.tasks
         where id =
             current_setting('molip.test_lookahead_successor')::uuid
    ),
    '2031-01-03',
    'the generated successor is recalculated from the edited interval'
);

select lives_ok(
    $$
        select public.api_update_task(
            current_setting('molip.test_lookahead_successor')::uuid,
            '{"title":"User-edited future occurrence"}'::jsonb,
            (
                select version
                  from public.tasks
                 where id =
                     current_setting('molip.test_lookahead_successor')::uuid
            ),
            'touch-lookahead-successor-key'
        )
    $$,
    'a generated successor becomes a user-owned occurrence when edited'
);

select throws_ok(
    $$
        select public.api_update_task(
            (
                select id
                  from public.tasks
                 where title = 'Editable recurrence lookahead'
                   and recurrence_sequence = 1
            ),
            '{"repeat_interval":3}'::jsonb,
            (
                select version
                  from public.tasks
                 where title = 'Editable recurrence lookahead'
                   and recurrence_sequence = 1
            ),
            'conflicting-lookahead-update-key'
        )
    $$,
    'P0001',
    'MOLIP_CONFLICT: A future occurrence was edited; recurrence settings require an explicit series scope',
    'series edits never silently overwrite a user-modified future occurrence'
);

select lives_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Recurring duration task',
                'scheduled_date', '2032-01-31',
                'start_time', '09:00',
                'schedule_input_mode', 'duration',
                'duration_minutes', 90,
                'reminder_enabled', true,
                'reminder_offset_minutes', 10,
                'repeat_frequency', 'monthly',
                'repeat_interval', 1,
                'repeat_end_type', 'count',
                'repeat_end_count', 3
            ),
            'recurring-duration-key'
        )
    $$,
    'duration, reminder, and recurrence metadata create atomically'
);

select is(
    (
        select duration_minutes
          from public.tasks
         where title = 'Recurring duration task'
           and recurrence_sequence = 1
    ),
    90,
    'duration_minutes is canonically derived from start and end'
);

select is(
    (
        public.api_get_task(
            (
                select id
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 1
            )
        ) ->> 'end_time'
    ),
    '10:30',
    'duration input returns its calculated canonical end_time'
);

select is(
    (
        select count(*)
          from public.tasks
         where recurrence_series_id = (
             select id
               from public.tasks
              where title = 'Recurring duration task'
                and recurrence_sequence = 1
         )
    ),
    2::bigint,
    'recurring creation materializes exactly one visible successor'
);

select ok(
    (
        select recurrence_materialized
          from public.tasks
         where title = 'Recurring duration task'
           and recurrence_sequence = 2
    ),
    'the untouched successor is explicitly marked as generated'
);

select lives_ok(
    $$
        select public.api_timer_action(
            'start',
            (
                select id
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 1
            ),
            null,
            (public.api_timer_current() ->> 'revision')::bigint,
            'recurring-timer-start-key'
        )
    $$,
    'a timer starts for the first recurring occurrence'
);

select lives_ok(
    $$
        select public.api_set_task_completion(
            (
                select id
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 1
            ),
            true,
            (
                select version
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 1
            ),
            'recurring-complete-key'
        )
    $$,
    'completing a recurring occurrence is atomic'
);

select is(
    current_setting('molip.timer_write_protocol', true),
    'revisioned-v2',
    'the completion lookahead wrapper preserves the timer write protocol'
);

select is(
    public.api_timer_current() -> 'timer',
    'null'::jsonb,
    'completion finalizes the task active timer in the same transaction'
);

select cmp_ok(
    (public.api_timer_current() ->> 'revision')::bigint,
    '>=',
    2::bigint,
    'task completion advances canonical focus revision when it stops a timer'
);

select is(
    (
        select count(*)
          from public.tasks
         where recurrence_series_id = (
             select id
               from public.tasks
              where title = 'Recurring duration task'
                and recurrence_sequence = 1
         )
    ),
    3::bigint,
    'completion promotes the successor and extends lookahead exactly once'
);

select is(
    (
        select scheduled_date::text
          from public.tasks
         where title = 'Recurring duration task'
           and recurrence_sequence = 2
    ),
    '2032-02-29',
    'monthly recurrence uses the user civil calendar'
);

select is(
    (
        public.api_set_task_completion(
            (
                select id
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 1
            ),
            true,
            (
                select version - 1
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 1
            ),
            'recurring-complete-key'
        ) ->> 'completed_at'
    )::timestamptz,
    (
        select completed_at
          from public.tasks
         where title = 'Recurring duration task'
           and recurrence_sequence = 1
    ),
    'a completion retry preserves the original completion timestamp'
);

select throws_ok(
    $$
        select public.api_timer_action(
            'start',
            (
                select id
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 1
            ),
            null,
            (public.api_timer_current() ->> 'revision')::bigint,
            'completed-timer-start-key'
        )
    $$,
    'P0001',
    'MOLIP_CONFLICT: Completed or deleted tasks cannot run a timer',
    'completed tasks cannot start a new timer'
);

select lives_ok(
    $$
        select public.api_set_task_completion(
            (
                select id
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 1
            ),
            false,
            (
                select version
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 1
            ),
            'recurring-uncomplete-key'
        )
    $$,
    'a completed occurrence can be reopened'
);

select is(
    public.api_timer_current() -> 'timer',
    'null'::jsonb,
    'reopening an occurrence does not resume its stopped timer'
);

select lives_ok(
    $$
        select public.api_set_task_completion(
            (
                select id
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 1
            ),
            true,
            (
                select version
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 1
            ),
            'recurring-recomplete-key'
        )
    $$,
    'recompleting a reopened occurrence succeeds'
);

select is(
    (
        select count(*)
          from public.tasks
         where title = 'Recurring duration task'
    ),
    3::bigint,
    'recompleting does not duplicate the already-created next occurrence'
);

select lives_ok(
    $$
        select public.api_set_task_completion(
            (
                select id
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 2
            ),
            true,
            (
                select version
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 2
            ),
            'recurring-second-complete-key'
        )
    $$,
    'the second recurring occurrence completes'
);

select is(
    (
        select scheduled_date::text
          from public.tasks
         where title = 'Recurring duration task'
           and recurrence_sequence = 3
    ),
    '2032-03-31',
    'monthly recurrence retains the original month-day anchor'
);

select lives_ok(
    $$
        select public.api_set_task_completion(
            (
                select id
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 3
            ),
            true,
            (
                select version
                  from public.tasks
                 where title = 'Recurring duration task'
                   and recurrence_sequence = 3
            ),
            'recurring-third-complete-key'
        )
    $$,
    'the final count-limited occurrence completes'
);

select is(
    (
        select count(*)
          from public.tasks
         where title = 'Recurring duration task'
    ),
    3::bigint,
    'repeat_end_count prevents a fourth occurrence'
);

select lives_ok(
    $$
        select public.api_create_task(
            '{"title":"Delete through RPC"}'::jsonb,
            'delete-task-create-key'
        )
    $$,
    'a disposable task is created'
);

select set_config(
    'molip.test_delete_task_id',
    (
        select id::text
          from public.tasks
         where title = 'Delete through RPC'
           and deleted_at is null
    ),
    true
);
select set_config(
    'molip.test_delete_task_version',
    (
        select version::text
          from public.tasks
         where id = current_setting(
             'molip.test_delete_task_id'
         )::uuid
    ),
    true
);

select lives_ok(
    $$
        select public.api_delete_task(
            current_setting('molip.test_delete_task_id')::uuid,
            current_setting('molip.test_delete_task_version')::bigint,
            'delete-task-mutation-key'
        )
    $$,
    'versioned task deletion succeeds through the RPC'
);

select lives_ok(
    $$
        select public.api_delete_task(
            current_setting('molip.test_delete_task_id')::uuid,
            current_setting('molip.test_delete_task_version')::bigint,
            'delete-task-mutation-key'
        )
    $$,
    'an identical DELETE retry replays after the row is soft-deleted'
);

select lives_ok(
    $$
        select public.api_timer_action(
            'start',
            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
            null,
            (public.api_timer_current() ->> 'revision')::bigint,
            'timer-start-key'
        )
    $$,
    'a timer starts through the atomic RPC'
);

select is(
    public.api_timer_current() -> 'timer' ->> 'status',
    'running',
    'the current timer is recoverable as running'
);

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    (
        select revision
          from public.focus_states
         where user_id = '11111111-1111-4111-8111-111111111111'
    ),
    'timer snapshots expose the canonical focus revision'
);

select throws_ok(
    $$
        select public.api_timer_action(
            'pause',
            null,
            '33333333-3333-4333-8333-333333333333',
            (public.api_timer_current() ->> 'revision')::bigint,
            'stale-timer-pause-key'
        )
    $$,
    'P0001',
    'MOLIP_CONFLICT: Focus state is stale',
    'a stale device cannot pause a different active timer'
);

reset role;
update public.timers
   set started_at = clock_timestamp() - interval '5 seconds',
       segment_started_at = clock_timestamp() - interval '5 seconds'
 where user_id = '11111111-1111-4111-8111-111111111111'
   and status = 'running';
set local role authenticated;

select lives_ok(
    $$
        select public.api_timer_action(
            'pause',
            null,
            (public.api_timer_current() -> 'timer' ->> 'id')::uuid,
            (public.api_timer_current() ->> 'revision')::bigint,
            'timer-pause-key'
        )
    $$,
    'the running timer pauses'
);

select is(
    public.api_timer_current() -> 'timer' ->> 'status',
    'paused',
    'pause state is persisted for refresh recovery'
);

select cmp_ok(
    (public.api_timer_current() ->> 'elapsed_seconds')::bigint,
    '>=',
    4::bigint,
    'pause duration is calculated from server wall-clock timestamps'
);

select lives_ok(
    $$
        select public.api_timer_action(
            'resume',
            null,
            (public.api_timer_current() -> 'timer' ->> 'id')::uuid,
            (public.api_timer_current() ->> 'revision')::bigint,
            'timer-resume-key'
        )
    $$,
    'the paused timer resumes'
);

reset role;
update public.timers
   set segment_started_at = clock_timestamp() - interval '3 seconds'
 where user_id = '11111111-1111-4111-8111-111111111111'
   and status = 'running';
set local role authenticated;

select lives_ok(
    $$
        select public.api_timer_action(
            'stop',
            null,
            (public.api_timer_current() -> 'timer' ->> 'id')::uuid,
            (public.api_timer_current() ->> 'revision')::bigint,
            'timer-stop-key'
        )
    $$,
    'the resumed timer stops'
);

select ok(
    public.api_timer_current() -> 'timer' = 'null'::jsonb,
    'there is no active timer after stop'
);

select cmp_ok(
    (
        select max(accumulated_milliseconds)
          from public.timers
         where user_id = '11111111-1111-4111-8111-111111111111'
    ),
    '>=',
    7000::bigint,
    'pause and resume segments accumulate at least seven seconds'
);

reset role;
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
values (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac1',
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
    'stopped',
    '2026-07-20T14:59:55Z',
    null,
    16000,
    '2026-07-21T15:00:03Z'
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
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad1',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac1',
        '11111111-1111-4111-8111-111111111111',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
        '2026-07-20T14:59:55Z',
        '2026-07-20T15:00:05Z'
    ),
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad2',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac1',
        '11111111-1111-4111-8111-111111111111',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
        '2026-07-21T14:59:57Z',
        '2026-07-21T15:00:03Z'
    );

insert into public.tasks(
    id,
    user_id,
    title,
    notes,
    estimate_minutes,
    priority,
    due_at,
    scheduled_date,
    completed_at,
    deleted_at
)
values
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab4',
        '11111111-1111-4111-8111-111111111111',
        'Scheduled completed report task',
        '',
        20,
        4,
        null,
        '2030-02-05',
        '2030-02-05T03:00:00Z',
        null
    ),
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab5',
        '11111111-1111-4111-8111-111111111111',
        'Scheduled date wins over due date',
        '',
        30,
        3,
        '2030-02-06T15:00:00Z',
        '2030-02-06',
        null,
        null
    ),
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab6',
        '11111111-1111-4111-8111-111111111111',
        'Due-only local-boundary task',
        '',
        10,
        2,
        '2030-02-04T15:00:00Z',
        null,
        null,
        null
    ),
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab7',
        '11111111-1111-4111-8111-111111111111',
        'Undated report task',
        '',
        5,
        1,
        null,
        null,
        null,
        null
    ),
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab8',
        '11111111-1111-4111-8111-111111111111',
        'Deleted report task',
        '',
        5,
        1,
        null,
        '2030-02-05',
        null,
        '2030-02-01T00:00:00Z'
    ),
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab9',
        '11111111-1111-4111-8111-111111111111',
        'Repeated-midnight due-only task',
        '',
        5,
        2,
        '2026-11-01T04:30:00Z',
        null,
        null,
        null
    );

update public.tasks
   set scheduled_date = '2030-02-05'
 where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';

update public.tasks
   set completed_at = '2026-07-20T16:00:00Z'
 where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1';

set local role authenticated;

select is(
    (
        public.api_daily_report(
            '2026-07-21'
        ) ->> 'total_seconds'
    )::bigint,
    8::bigint,
    'daily reporting clips segments to exact local-day boundaries'
);

select is(
    (
        public.api_daily_report(
            '2026-07-21'
        ) ->> 'completed_tasks'
    )::bigint,
    1::bigint,
    'daily reporting counts completion events in the local-day window'
);

select cmp_ok(
    (
        public.api_weekly_report(
            '2026-07-20'
        ) ->> 'total_seconds'
    )::bigint,
    '>=',
    16::bigint,
    'weekly reporting includes complete segments within the local week'
);

select is(
    jsonb_array_length(
        public.api_task_activity_report('month', '2030-02-17') -> 'days'
    ),
    28,
    'monthly task activity includes every calendar day, including empty days'
);

select is(
    public.api_task_activity_report('month', '2030-02-17') -> 'summary',
    '{"total_tasks":3,"completed_tasks":1,"incomplete_tasks":2}'::jsonb,
    'monthly task activity partitions scheduled and due-only tasks by current status'
);

select is(
    (
        select day
        from jsonb_array_elements(
            public.api_task_activity_report('month', '2030-02-17') -> 'days'
        ) as elements(day)
        where day ->> 'date' = '2030-02-05'
    ),
    '{"date":"2030-02-05","total_tasks":2,"completed_tasks":1,"incomplete_tasks":1}'::jsonb,
    'daily buckets use the account timezone for due-only tasks'
);

select is(
    public.api_task_activity_report('week', '2030-02-06') ->> 'start_date',
    '2030-02-04',
    'weekly task activity normalizes an anchor to the ISO Monday'
);

select is(
    jsonb_array_length(
        public.api_tasks_for_date('2030-02-05') -> 'tasks'
    ),
    2,
    'tasks-for-date returns scheduled and due-only tasks exactly once'
);

select ok(
    not exists (
        select 1
        from jsonb_array_elements(
            public.api_tasks_for_date('2030-02-05') -> 'tasks'
        ) as elements(item)
        where not (
            item ?& array[
                'id',
                'project_id',
                'title',
                'notes',
                'estimate_minutes',
                'priority',
                'due_at',
                'scheduled_date',
                'start_time',
                'end_time',
                'completed_at',
                'tracked_seconds'
            ]
        )
    ),
    'tasks-for-date returns the full public task representation'
);

select is(
    jsonb_array_length(
        public.api_tasks_for_date('2030-02-07') -> 'tasks'
    ),
    0,
    'an explicit scheduled date takes precedence over a different due date'
);

select throws_ok(
    $$
        select public.api_task_activity_report('year', '2030-02-17')
    $$,
    '22023',
    'MOLIP_VALIDATION: report_period must be day, week, or month',
    'task activity rejects unsupported periods at the RPC boundary'
);

select throws_ok(
    $$
        select public.api_tasks_for_date('infinity')
    $$,
    '22023',
    'MOLIP_VALIDATION: target_date must be finite',
    'tasks-for-date rejects non-finite PostgreSQL dates'
);

select is(
    (
        extract(
            epoch from (
                ('2026-03-09'::timestamp at time zone 'America/New_York')
                - ('2026-03-08'::timestamp at time zone 'America/New_York')
            )
        ) / 3600
    )::integer,
    23,
    'spring DST local-day boundaries span 23 hours'
);

select is(
    (
        extract(
            epoch from (
                ('2026-11-02'::timestamp at time zone 'America/New_York')
                - ('2026-11-01'::timestamp at time zone 'America/New_York')
            )
        ) / 3600
    )::integer,
    25,
    'fall DST local-day boundaries span 25 hours'
);

select is(
    public.api_update_timezone('America/Havana') ->> 'timezone',
    'America/Havana',
    'the repeated-midnight regression uses a timezone that falls back at midnight'
);

-- Other Alice tasks are seeded relative to clock_timestamp(), so they land on
-- 2026-11-01 when the suite runs around that date. Both checks therefore look
-- only at the fixture task's own contribution, not at day totals.
select is(
    (
        select count(*)
          from jsonb_array_elements(
              public.api_tasks_for_date('2026-11-01') -> 'tasks'
          ) as task_item(item)
         where task_item.item ->> 'id' = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab9'
    ),
    1::bigint,
    'tasks-for-date includes the first occurrence of a repeated local midnight'
);

select set_config(
    'molip_test.repeated_midnight_total',
    public.api_task_activity_report('day', '2026-11-01')
        -> 'summary' ->> 'total_tasks',
    true
);

-- Move the fixture off the day (deleting it would leave a tombstone that
-- cannot be restored), measure, then put it back.
reset role;
update public.tasks
   set due_at = '2031-01-01T04:30:00Z'
 where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab9';
set local role authenticated;

select is(
    current_setting('molip_test.repeated_midnight_total')::bigint
        - (public.api_task_activity_report('day', '2026-11-01')
            -> 'summary' ->> 'total_tasks')::bigint,
    1::bigint,
    'task activity includes the first occurrence of a repeated local midnight'
);

reset role;
update public.tasks
   set due_at = '2026-11-01T04:30:00Z'
 where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab9';
set local role authenticated;

select is(
    public.api_update_timezone('Asia/Seoul') ->> 'timezone',
    'Asia/Seoul',
    'the report regression restores the seeded account timezone'
);

reset role;
select is(
    (
        select name
          from public.projects
         where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
    ),
    'Bob seeded project',
    'Alice cross-owner update did not change Bob data'
);

select set_config(
    'request.jwt.claim.sub',
    '22222222-2222-4222-8222-222222222222',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select is(
    (select count(*) from public.projects),
    1::bigint,
    'Bob sees only his own project'
);

select is(
    jsonb_array_length(
        public.api_list_tasks('{}'::jsonb) -> 'tasks'
    ),
    1,
    'Bob task listing cannot see Alice tasks'
);

select is(
    (
        public.api_create_project(
            'Bob same-key project',
            null,
            'project-idempotency-key'
        ) ->> 'name'
    ),
    'Bob same-key project',
    'idempotency keys are scoped per user'
);

select is(
    (public.api_daily_report(null) ->> 'total_seconds')::bigint,
    0::bigint,
    'Bob daily report cannot include Alice timer segments'
);

select is(
    (public.api_task_activity_report('month', '2030-02-17')
        -> 'summary' ->> 'total_tasks')::bigint,
    1::bigint,
    'task activity reports cannot include another user tasks'
);

select is(
    jsonb_array_length(
        public.api_tasks_for_date('2030-02-05') -> 'tasks'
    ),
    1,
    'tasks-for-date cannot include another user tasks'
);

reset role;
select * from finish(true);
rollback;
