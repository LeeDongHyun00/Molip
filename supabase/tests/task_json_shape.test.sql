begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

-- Every task-returning RPC must emit one public shape, and the Today bootstrap
-- must compose the same reads the individual routes serve.

insert into auth.users(id, email)
values (
    '66666666-6666-4666-8666-666666666666',
    'task-shape-test@example.com'
);

select set_config(
    'request.jwt.claim.sub',
    '66666666-6666-4666-8666-666666666666',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

reset role;
insert into public.projects(id, user_id, name, color)
values (
    '66666666-6666-4666-8666-000000000001',
    '66666666-6666-4666-8666-666666666666',
    'Shape project',
    '#2563EB'
);
set local role authenticated;

select lives_ok(
    $$
        select public.api_create_roadmap_stage(
            '66666666-6666-4666-8666-000000000001',
            '{"title":"Shape stage"}'::jsonb,
            'shape-stage-key'
        )
    $$,
    'a stage without dates accepts tasks on any day'
);

select lives_ok(
    $$
        select public.api_create_roadmap_task(
            (
                select id
                  from public.roadmap_stages
                 where title = 'Shape stage'
            ),
            '{
                "title":"Shape roadmap task",
                "scheduled_date":"2030-05-10",
                "start_time":"09:00",
                "end_time":"10:00",
                "end_day_offset":0
            }'::jsonb,
            'shape-roadmap-task-key'
        )
    $$,
    'a roadmap task is scheduled on the probe date'
);

select lives_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Shape overnight task',
                'scheduled_date', '2030-05-09',
                'start_time', '23:00',
                'end_time', '01:00',
                'end_day_offset', 1
            ),
            'shape-overnight-task-key'
        )
    $$,
    'an unfinished overnight task carries over into the probe date'
);

select set_config(
    'molip.shape_roadmap_task_id',
    (
        select id::text
          from public.tasks
         where title = 'Shape roadmap task'
    ),
    true
);
select set_config(
    'molip.shape_overnight_task_id',
    (
        select id::text
          from public.tasks
         where title = 'Shape overnight task'
    ),
    true
);
select set_config(
    'molip.shape_stage_id',
    (
        select id::text
          from public.roadmap_stages
         where title = 'Shape stage'
    ),
    true
);

-- Key-set equality between the single-task, list, and date representations.

select is(
    (
        select array_agg(key order by key)
          from jsonb_object_keys(
              public.api_list_tasks('{}'::jsonb) -> 'tasks' -> 0
          ) as key
    ),
    (
        select array_agg(key order by key)
          from jsonb_object_keys(
              public.api_get_task(
                  current_setting('molip.shape_roadmap_task_id')::uuid
              )
          ) as key
    ),
    'list tasks share the single-task key set'
);

select is(
    (
        select array_agg(key order by key)
          from jsonb_object_keys(
              public.api_tasks_for_date('2030-05-10') -> 'tasks' -> 0
          ) as key
    ),
    (
        select array_agg(key order by key)
          from jsonb_object_keys(
              public.api_get_task(
                  current_setting('molip.shape_roadmap_task_id')::uuid
              )
          ) as key
    ),
    'date tasks share the single-task key set'
);

select is(
    (
        select item ->> 'roadmap_stage_id'
          from jsonb_array_elements(
              public.api_list_tasks('{}'::jsonb) -> 'tasks'
          ) as elements(item)
         where item ->> 'id' = current_setting('molip.shape_roadmap_task_id')
    ),
    current_setting('molip.shape_stage_id'),
    'the list keeps the roadmap stage of a stage-scoped task'
);

select is(
    (
        select item ->> 'roadmap_stage_id'
          from jsonb_array_elements(
              public.api_tasks_for_date('2030-05-10') -> 'tasks'
          ) as elements(item)
         where item ->> 'id' = current_setting('molip.shape_roadmap_task_id')
    ),
    current_setting('molip.shape_stage_id'),
    'the date view keeps the roadmap stage of a stage-scoped task'
);

-- Carry-over ordering and offsets survive the single-body rewrite.

select is(
    jsonb_array_length(public.api_tasks_for_date('2030-05-10') -> 'tasks'),
    2,
    'the probe date lists the scheduled task and the overnight carry-over'
);

select is(
    public.api_tasks_for_date('2030-05-10') -> 'tasks' -> 0 ->> 'id',
    current_setting('molip.shape_overnight_task_id'),
    'the overnight carry-over is listed before the tasks scheduled that day'
);

select is(
    (public.api_tasks_for_date('2030-05-10') -> 'tasks' -> 0 -> 'end_day_offset')::integer,
    1,
    'the carry-over keeps its next-day end offset'
);

select is(
    public.api_tasks_for_date('2030-05-09') -> 'tasks' -> 0 ->> 'id',
    current_setting('molip.shape_overnight_task_id'),
    'the overnight task still belongs to its own scheduled date'
);

-- Bootstrap composes the same reads with the same shapes.

select ok(
    public.api_bootstrap('2030-05-10', '{}'::jsonb)
        ?& array['date', 'timezone', 'projects', 'timer', 'tasks', 'days'],
    'bootstrap returns every first-screen section'
);

select is(
    public.api_bootstrap('2030-05-10', '{}'::jsonb) ->> 'date',
    '2030-05-10',
    'bootstrap echoes the requested date'
);

select is(
    jsonb_array_length(public.api_bootstrap('2030-05-10', '{}'::jsonb) -> 'days'),
    3,
    'bootstrap returns the three-day plan window'
);

select is(
    (
        select array_agg(day ->> 'date' order by ordinality)
          from jsonb_array_elements(
              public.api_bootstrap('2030-05-10', '{}'::jsonb) -> 'days'
          ) with ordinality as days(day, ordinality)
    ),
    array['2030-05-09', '2030-05-10', '2030-05-11'],
    'bootstrap days are yesterday, the target date, and tomorrow in order'
);

select is(
    public.api_bootstrap('2030-05-10', '{}'::jsonb) -> 'days' -> 1 -> 'tasks',
    public.api_tasks_for_date('2030-05-10') -> 'tasks',
    'the bootstrap day plan equals the date RPC result'
);

select is(
    public.api_bootstrap('2030-05-10', '{}'::jsonb) -> 'tasks',
    public.api_list_tasks('{}'::jsonb),
    'the bootstrap task page equals the list RPC result'
);

select is(
    public.api_bootstrap('2030-05-10', '{}'::jsonb) -> 'projects' -> 0 ->> 'name',
    'Shape project',
    'bootstrap lists the caller''s projects'
);

select is(
    public.api_bootstrap('2030-05-10', '{}'::jsonb) -> 'timer' -> 'timer',
    'null'::jsonb,
    'bootstrap carries the timer snapshot shape even without an active timer'
);

select is(
    public.api_bootstrap(
        '2030-05-10',
        '{"q":"Shape overnight"}'::jsonb
    ) -> 'tasks' -> 'tasks' -> 0 ->> 'id',
    current_setting('molip.shape_overnight_task_id'),
    'bootstrap forwards task filters to the list RPC'
);

select throws_ok(
    $$ select public.api_bootstrap('2030-05-10', '{"unknown":true}'::jsonb) $$,
    '22023',
    'MOLIP_VALIDATION: filters contain unsupported fields',
    'bootstrap rejects unsupported task filters like the list RPC'
);

-- Privilege boundary.

select ok(
    has_function_privilege(
        'authenticated',
        'public.api_bootstrap(date, jsonb)',
        'execute'
    ),
    'authenticated clients can call the bootstrap RPC'
);

select ok(
    not has_function_privilege(
        'anon',
        'public.api_bootstrap(date, jsonb)',
        'execute'
    ),
    'anonymous clients cannot call the bootstrap RPC'
);

select ok(
    not has_function_privilege(
        'authenticated',
        'public._molip_task_row_json(public.tasks, bigint)',
        'execute'
    ),
    'the shared row serializer stays internal'
);

select is(
    (
        select count(*)::integer
          from pg_catalog.pg_proc as proc
          join pg_catalog.pg_namespace as namespace
            on namespace.oid = proc.pronamespace
         where namespace.nspname = 'public'
           and proc.proname in (
               '_molip_api_tasks_for_date_before_overnight',
               '_molip_api_list_tasks_before_overnight',
               '_molip_enrich_task_offsets'
           )
    ),
    0,
    'the retired list and date wrappers are gone'
);

select * from finish();
rollback;
