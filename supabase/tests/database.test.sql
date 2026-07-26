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
               'idempotency_keys'
           )
           and relation.relrowsecurity
    ),
    6,
    'RLS is enabled on every user-data table'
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
               'idempotency_keys'
           )
           and 'authenticated' = any(roles)
    ),
    8,
    'only the expected authenticated read and direct-update policies exist'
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

select ok(
    not has_table_privilege('anon', 'public.projects', 'SELECT')
    and not has_table_privilege('anon', 'public.tasks', 'SELECT')
    and not has_table_privilege('anon', 'public.timers', 'SELECT'),
    'anonymous clients have no direct data read privileges'
);

select ok(
    has_table_privilege('authenticated', 'public.projects', 'SELECT')
    and has_table_privilege('authenticated', 'public.tasks', 'SELECT')
    and has_table_privilege('authenticated', 'public.timers', 'SELECT'),
    'authenticated clients can read rows subject to RLS'
);

select ok(
    not has_table_privilege('authenticated', 'public.profiles', 'UPDATE')
    and
    not has_table_privilege('authenticated', 'public.projects', 'INSERT')
    and not has_table_privilege('authenticated', 'public.tasks', 'INSERT')
    and not has_table_privilege('authenticated', 'public.timers', 'INSERT'),
    'timezone changes and creation are RPC-only'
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
        'public.api_timer_action(text,uuid,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_daily_report(date)',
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
        'public.api_timer_action(text,uuid,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_daily_report(date)',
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
    ),
    'internal SECURITY DEFINER helpers are not directly executable'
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
    9,
    'every public API RPC is SECURITY DEFINER with an explicit search_path'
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

select lives_ok(
    $$
        update public.projects
           set name = 'Attempted cross-owner update'
         where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
    $$,
    'a cross-owner update is safely reduced to zero visible rows'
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

select lives_ok(
    $$
        select public.api_timer_action(
            'start',
            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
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
set local role authenticated;

update public.tasks
   set completed_at = '2026-07-20T16:00:00Z'
 where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1';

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

reset role;
select * from finish(true);
rollback;
