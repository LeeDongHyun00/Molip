begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

insert into auth.users(id, email)
values (
    '88888888-8888-4888-8888-888888888888',
    'roadmap-db-test@example.com'
);

select set_config(
    'request.jwt.claim.sub',
    '88888888-8888-4888-8888-888888888888',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

reset role;
insert into public.projects(id, user_id, name, color)
values (
    '88888888-8888-4888-8888-000000000001',
    '88888888-8888-4888-8888-888888888888',
    'Web launch',
    '#2563EB'
);
set local role authenticated;

select lives_ok(
    $$
        select public.api_create_roadmap_stage(
            '88888888-8888-4888-8888-000000000001',
            '{"title":"Discovery"}'::jsonb,
            'roadmap-stage-discovery'
        )
    $$,
    'the first stage can be created with only a title'
);

select lives_ok(
    $$
        select public.api_create_roadmap_stage(
            '88888888-8888-4888-8888-000000000001',
            jsonb_build_object(
                'title', 'Launch',
                'after_stage_id', (
                    select id
                      from public.roadmap_stages
                     where title = 'Discovery'
                )
            ),
            'roadmap-stage-launch'
        )
    $$,
    'a stage can be appended after an exact stage'
);

select lives_ok(
    $$
        select public.api_create_roadmap_stage(
            '88888888-8888-4888-8888-000000000001',
            jsonb_build_object(
                'title', 'Build',
                'after_stage_id', (
                    select id
                      from public.roadmap_stages
                     where title = 'Discovery'
                )
            ),
            'roadmap-stage-build'
        )
    $$,
    'a stage can be inserted between existing stages'
);

select results_eq(
    $$
        select title
          from public.roadmap_stages
         where project_id = '88888888-8888-4888-8888-000000000001'
         order by position
    $$,
    $$
        values ('Discovery'::text), ('Build'::text), ('Launch'::text)
    $$,
    'fractional positions preserve the requested stage order'
);

select is(
    (
        public.api_create_roadmap_stage(
            '88888888-8888-4888-8888-000000000001',
            '{"title":"Discovery"}'::jsonb,
            'roadmap-stage-discovery'
        ) ->> 'id'
    ),
    (
        select id::text
          from public.roadmap_stages
         where title = 'Discovery'
    ),
    'replaying a stage key returns the original stage'
);

select is(
    (
        public.api_update_roadmap_stage(
            (
                select id
                  from public.roadmap_stages
                 where title = 'Discovery'
            ),
            jsonb_build_object(
                'title', 'Discovery and scope',
                'description', 'Confirm the problem and audience',
                'start_date', '2026-07-30',
                'target_date', '2026-08-15'
            ),
            1,
            'roadmap-stage-update'
        ) ->> 'version'
    ),
    '2',
    'editing a stage returns the trigger-authored next version'
);

select results_eq(
    $$
        select title, description, start_date, target_date, version
          from public.roadmap_stages
         where title = 'Discovery and scope'
    $$,
    $$
        values (
            'Discovery and scope'::text,
            'Confirm the problem and audience'::text,
            date '2026-07-30',
            date '2026-08-15',
            2::bigint
        )
    $$,
    'the stage patch persists every editable field atomically'
);

select is(
    (
        public.api_update_roadmap_stage(
            (
                select id
                  from public.roadmap_stages
                 where title = 'Discovery and scope'
            ),
            jsonb_build_object(
                'title', 'Discovery and scope',
                'description', 'Confirm the problem and audience',
                'start_date', '2026-07-30',
                'target_date', '2026-08-15'
            ),
            1,
            'roadmap-stage-update'
        ) ->> 'version'
    ),
    '2',
    'replaying the same stage update key returns the original response'
);

select throws_ok(
    $$
        select public.api_update_roadmap_stage(
            (
                select id
                  from public.roadmap_stages
                 where title = 'Discovery and scope'
            ),
            '{"title":"Stale edit"}'::jsonb,
            1,
            'roadmap-stage-stale'
        )
    $$,
    'P0001',
    'MOLIP_CONFLICT: Roadmap stage version is stale',
    'a stale stage revision cannot overwrite a newer edit'
);

select throws_ok(
    $$
        select public.api_update_roadmap_stage(
            (
                select id
                  from public.roadmap_stages
                 where title = 'Discovery and scope'
            ),
            '{"title":"Different request"}'::jsonb,
            2,
            'roadmap-stage-update'
        )
    $$,
    '23505',
    'MOLIP_CONFLICT: key was already used for a different request',
    'a stage update key cannot be reused for different content'
);

select throws_ok(
    $$
        select public.api_update_roadmap_stage(
            (
                select id
                  from public.roadmap_stages
                 where title = 'Discovery and scope'
            ),
            '{"target_date":"2026-07-01"}'::jsonb,
            2,
            'roadmap-stage-invalid-dates'
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: start_date must not follow target_date',
    'a partial date patch validates the final combined date range'
);

select lives_ok(
    $$
        select public.api_create_roadmap_task(
            (
                select id
                  from public.roadmap_stages
                 where title = 'Build'
            ),
            '{"title":"Implement navigation","estimate_minutes":45}'::jsonb,
            'roadmap-task-navigation'
        )
    $$,
    'a canonical task can be added inside a stage'
);

select is(
    (
        select stage.title
          from public.tasks as task_row
          join public.roadmap_stages as stage
            on stage.id = task_row.roadmap_stage_id
         where task_row.title = 'Implement navigation'
    ),
    'Build',
    'the task keeps the stage and project relationship'
);

select is(
    (
        public.api_roadmap_snapshot(
            '88888888-8888-4888-8888-000000000001'
        ) #>> '{stages,1,title}'
    ),
    'Build',
    'the snapshot exposes stages in canonical order'
);

select is(
    (
        public.api_roadmap_snapshot(
            '88888888-8888-4888-8888-000000000001'
        ) #>> '{tasks,0,title}'
    ),
    'Implement navigation',
    'the snapshot exposes the canonical roadmap task'
);

select lives_ok(
    $$
        select public.api_create_roadmap_stage(
            '88888888-8888-4888-8888-000000000001',
            '{
                "title":"Earlier dated stage",
                "start_date":"2026-06-01",
                "target_date":"2026-06-30"
            }'::jsonb,
            'roadmap-stage-earlier-date'
        )
    $$,
    'a later-created stage can carry an earlier calendar period'
);

select is(
    (
        public.api_roadmap_snapshot(
            '88888888-8888-4888-8888-000000000001'
        ) #>> '{stages,0,title}'
    ),
    'Earlier dated stage',
    'the canonical snapshot sorts stages by calendar period before creation position'
);

select lives_ok(
    $$
        select public.api_create_roadmap_task(
            (
                select id
                  from public.roadmap_stages
                 where title = 'Discovery and scope'
            ),
            '{
                "title":"Scheduled in stage",
                "scheduled_date":"2026-08-15",
                "start_time":"08:00",
                "end_time":"09:00",
                "end_day_offset":0
            }'::jsonb,
            'roadmap-task-inside-stage-period'
        )
    $$,
    'a roadmap task can be scheduled inside its stage period'
);

select throws_ok(
    $$
        select public.api_create_roadmap_task(
            (
                select id
                  from public.roadmap_stages
                 where title = 'Discovery and scope'
            ),
            '{
                "title":"Scheduled after stage",
                "scheduled_date":"2026-08-16",
                "start_time":"08:00",
                "end_time":"09:00",
                "end_day_offset":0
            }'::jsonb,
            'roadmap-task-outside-stage-period'
        )
    $$,
    '23514',
    'MOLIP_VALIDATION: roadmap task must end within its stage period',
    'the database rejects a roadmap task outside the stage period'
);

select throws_ok(
    $$
        select public.api_update_roadmap_stage(
            (
                select id
                  from public.roadmap_stages
                 where title = 'Discovery and scope'
            ),
            '{"target_date":"2026-08-14"}'::jsonb,
            2,
            'roadmap-stage-excludes-task'
        )
    $$,
    '23514',
    'MOLIP_VALIDATION: stage period must contain every scheduled roadmap task',
    'a stage period cannot be shortened past an existing scheduled task'
);

select throws_ok(
    $$
        select public.api_create_roadmap_stage(
            '88888888-8888-4888-8888-000000000001',
            '{"title":42}'::jsonb,
            'roadmap-stage-invalid'
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: title must be a string',
    'direct RPC callers cannot bypass stage title validation'
);

reset role;
insert into public.projects(id, user_id, name, color)
values (
    '88888888-8888-4888-8888-000000000002',
    '88888888-8888-4888-8888-888888888888',
    'Portfolio',
    null
);
set local role authenticated;

select lives_ok(
    $$
        select public.api_create_roadmap_stage(
            '88888888-8888-4888-8888-000000000002',
            '{
                "title":"Execution",
                "start_date":"2026-07-31",
                "target_date":"2026-08-20"
            }'::jsonb,
            'today-roadmap-active-stage'
        )
    $$,
    'a second project can have an overlapping Today stage'
);

select lives_ok(
    $$
        select public.api_create_roadmap_stage(
            '88888888-8888-4888-8888-000000000002',
            '{
                "title":"Later",
                "start_date":"2026-08-10",
                "target_date":"2026-08-31"
            }'::jsonb,
            'today-roadmap-later-stage'
        )
    $$,
    'the same project can also have a non-overlapping stage'
);

select lives_ok(
    $$
        select public.api_create_roadmap_task(
            (
                select id
                  from public.roadmap_stages
                 where title = 'Execution'
            ),
            '{"title":"Active roadmap task"}'::jsonb,
            'today-roadmap-active-task'
        )
    $$,
    'an overlapping stage can own a canonical task'
);

select lives_ok(
    $$
        select public.api_create_roadmap_task(
            (
                select id
                  from public.roadmap_stages
                 where title = 'Later'
            ),
            '{"title":"Future roadmap task"}'::jsonb,
            'today-roadmap-future-task'
        )
    $$,
    'a non-overlapping stage can own a task that Today must exclude'
);

select is(
    jsonb_array_length(
        public.api_today_roadmaps(date '2026-08-01') -> 'roadmaps'
    ),
    2,
    'Today returns every owned roadmap that overlaps the requested date'
);

select results_eq(
    $$
        select roadmap #>> '{project,name}'
          from jsonb_array_elements(
              public.api_today_roadmaps(date '2026-08-01') -> 'roadmaps'
          ) as roadmap
    $$,
    $$
        values ('Web launch'::text), ('Portfolio'::text)
    $$,
    'Today roadmap order is deterministic by project creation order'
);

select is(
    (
        public.api_today_roadmaps(date '2026-08-01')
            #>> '{roadmaps,1,stages,0,title}'
    ),
    'Execution',
    'Today includes only the stage whose period overlaps the date'
);

select is(
    (
        public.api_today_roadmaps(date '2026-08-01')
            #>> '{roadmaps,1,tasks,0,title}'
    ),
    'Active roadmap task',
    'Today includes only canonical tasks from overlapping stages'
);

select is(
    jsonb_array_length(
        public.api_today_roadmaps(date '2026-08-01')
            #> '{roadmaps,1,tasks}'
    ),
    1,
    'Today excludes tasks assigned to non-overlapping stages'
);

select throws_ok(
    $$ select public.api_today_roadmaps(null::date) $$,
    '22023',
    'MOLIP_VALIDATION: target_date is required',
    'the Today RPC requires an explicit date'
);

select throws_ok(
    $$ select public.api_today_roadmaps('infinity'::date) $$,
    '22023',
    'MOLIP_VALIDATION: target_date must use years 0001 through 9999',
    'the Today RPC rejects non-finite direct-RPC dates'
);

select set_config(
    'molip.test_roadmap_stage_id',
    (
        select id::text
          from public.roadmap_stages
         where title = 'Discovery and scope'
    ),
    true
);
reset role;
insert into auth.users(id, email)
values (
    '99999999-9999-4999-8999-999999999999',
    'other-roadmap-db-test@example.com'
);
set local role authenticated;
select set_config(
    'request.jwt.claim.sub',
    '99999999-9999-4999-8999-999999999999',
    true
);

select throws_ok(
    $$
        select public.api_update_roadmap_stage(
            current_setting('molip.test_roadmap_stage_id')::uuid,
            '{"title":"Foreign edit"}'::jsonb,
            2,
            'roadmap-stage-foreign-edit'
        )
    $$,
    'P0002',
    'MOLIP_NOT_FOUND: Roadmap stage',
    'stage ownership is enforced inside the versioned RPC'
);

select is(
    jsonb_array_length(
        public.api_today_roadmaps(date '2026-08-01') -> 'roadmaps'
    ),
    0,
    'Today never exposes another account roadmap'
);

select set_config(
    'request.jwt.claim.sub',
    '88888888-8888-4888-8888-888888888888',
    true
);

select ok(
    has_table_privilege('authenticated', 'public.roadmap_stages', 'SELECT')
    and not has_table_privilege(
        'authenticated',
        'public.roadmap_stages',
        'INSERT'
    )
    and not has_table_privilege(
        'authenticated',
        'public.roadmap_stages',
        'UPDATE'
    )
    and not has_table_privilege(
        'authenticated',
        'public.roadmap_stages',
        'DELETE'
    ),
    'roadmap stage mutations are RPC-only and cannot bypass version checks'
);

select ok(
    has_function_privilege(
        'authenticated',
        'public.api_roadmap_snapshot(uuid)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_create_roadmap_stage(uuid,jsonb,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_create_roadmap_task(uuid,jsonb,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_update_roadmap_stage(uuid,jsonb,bigint,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_today_roadmaps(date)',
        'EXECUTE'
    ),
    'authenticated clients can use the roadmap RPC boundary'
);

select * from finish();
rollback;
