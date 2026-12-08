begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

-- "Move to today" on a task whose time window has already ended sends only the
-- new date and a null start_time, plus reminder_enabled false when the task has
-- a reminder. It leaves out end_time, duration_minutes and schedule_input_mode
-- on purpose, because api_update_task infers the input mode from the presence
-- of those keys. The web relies on what the server then stores and returns,
-- and its browser tests run against a synthetic backend, so these cases pin
-- that behaviour here. The update path never compares dates with the clock,
-- so fixed dates stand in for yesterday (2026-12-06) and today (2026-12-07).

insert into auth.users(id, email, raw_user_meta_data)
values (
    '51515151-5151-4515-8515-515151515151',
    'move-to-today-db-test@example.com',
    '{"timezone":"Asia/Seoul"}'::jsonb
);

select set_config(
    'request.jwt.claim.sub',
    '51515151-5151-4515-8515-515151515151',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

-- An end_time-mode task with a reminder moves once the reminder is turned off.

select lives_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Move end-time task',
                'scheduled_date', '2026-12-06',
                'start_time', '09:00',
                'end_time', '09:30',
                'reminder_enabled', true,
                'reminder_offset_minutes', 10
            ),
            'move-end-time-create-key'
        )
    $$,
    'an end-time task with a reminder is created for yesterday 09:00-09:30'
);

select set_config(
    'molip.test_move_end_time_task_id',
    (
        select id::text
          from public.tasks
         where title = 'Move end-time task'
    ),
    true
);
select set_config(
    'molip.test_move_end_time_base_version',
    (
        select version::text
          from public.tasks
         where id = current_setting('molip.test_move_end_time_task_id')::uuid
    ),
    true
);

select ok(
    (
        select scheduled_date = date '2026-12-06'
               and planned_start_time = time '09:00'
               and planned_end_time = time '09:30'
               and schedule_input_mode = 'end_time'
               and estimate_minutes = 30
               and reminder_enabled
               and reminder_offset_minutes = 10
          from public.tasks
         where id = current_setting('molip.test_move_end_time_task_id')::uuid
    ),
    'the end-time task starts with a 30-minute window and a 10-minute reminder'
);

select lives_ok(
    $$
        select set_config(
            'molip.test_move_end_time_response',
            public.api_update_task(
                current_setting('molip.test_move_end_time_task_id')::uuid,
                '{"scheduled_date":"2026-12-07","start_time":null,"reminder_enabled":false}'::jsonb,
                current_setting('molip.test_move_end_time_base_version')::bigint,
                'move-end-time-update-key'
            )::text,
            true
        )
    $$,
    'moving the end-time task to today with its reminder turned off succeeds'
);

select is(
    (
        select scheduled_date
          from public.tasks
         where id = current_setting('molip.test_move_end_time_task_id')::uuid
    ),
    date '2026-12-07',
    'the moved end-time task is stored on today'
);

select ok(
    (
        select planned_start_time is null
          from public.tasks
         where id = current_setting('molip.test_move_end_time_task_id')::uuid
    ),
    'the moved end-time task is stored without a start time'
);

select ok(
    (
        select planned_end_time is null
          from public.tasks
         where id = current_setting('molip.test_move_end_time_task_id')::uuid
    ),
    'the moved end-time task is stored without an end time'
);

select ok(
    (
        select duration_minutes is null
          from public.tasks
         where id = current_setting('molip.test_move_end_time_task_id')::uuid
    ),
    'the moved end-time task is stored without a duration'
);

select is(
    (
        select planned_end_day_offset::integer
          from public.tasks
         where id = current_setting('molip.test_move_end_time_task_id')::uuid
    ),
    0,
    'the moved end-time task is stored with end_day_offset 0'
);

select is(
    (
        select estimate_minutes
          from public.tasks
         where id = current_setting('molip.test_move_end_time_task_id')::uuid
    ),
    30,
    'the moved end-time task keeps its 30-minute estimate'
);

select is(
    (
        select schedule_input_mode
          from public.tasks
         where id = current_setting('molip.test_move_end_time_task_id')::uuid
    ),
    'end_time',
    'the moved end-time task keeps end_time as its input mode'
);

select is(
    (
        select reminder_enabled
          from public.tasks
         where id = current_setting('molip.test_move_end_time_task_id')::uuid
    ),
    false,
    'the moved end-time task is stored with its reminder turned off'
);

select ok(
    (
        select reminder_offset_minutes is null
          from public.tasks
         where id = current_setting('molip.test_move_end_time_task_id')::uuid
    ),
    'the moved end-time task is stored without a reminder offset'
);

select cmp_ok(
    (
        select version
          from public.tasks
         where id = current_setting('molip.test_move_end_time_task_id')::uuid
    ),
    '>',
    current_setting('molip.test_move_end_time_base_version')::bigint,
    'the moved end-time task is stored with a higher version'
);

select is(
    current_setting('molip.test_move_end_time_response', true)::jsonb
        ->> 'scheduled_date',
    '2026-12-07',
    'the end-time move returns today as scheduled_date'
);

select is(
    current_setting('molip.test_move_end_time_response', true)::jsonb
        -> 'start_time',
    'null'::jsonb,
    'the end-time move returns a null start_time'
);

select is(
    current_setting('molip.test_move_end_time_response', true)::jsonb
        -> 'end_time',
    'null'::jsonb,
    'the end-time move returns a null end_time'
);

select is(
    current_setting('molip.test_move_end_time_response', true)::jsonb
        -> 'duration_minutes',
    'null'::jsonb,
    'the end-time move returns a null duration_minutes'
);

select is(
    (
        current_setting('molip.test_move_end_time_response', true)::jsonb
            ->> 'end_day_offset'
    )::integer,
    0,
    'the end-time move returns end_day_offset 0'
);

select is(
    (
        current_setting('molip.test_move_end_time_response', true)::jsonb
            ->> 'estimate_minutes'
    )::integer,
    30,
    'the end-time move returns the unchanged 30-minute estimate'
);

select is(
    current_setting('molip.test_move_end_time_response', true)::jsonb
        ->> 'schedule_input_mode',
    'end_time',
    'the end-time move returns schedule_input_mode end_time'
);

select is(
    current_setting('molip.test_move_end_time_response', true)::jsonb
        -> 'reminder_enabled',
    'false'::jsonb,
    'the end-time move returns reminder_enabled false'
);

select is(
    current_setting('molip.test_move_end_time_response', true)::jsonb
        -> 'reminder_offset_minutes',
    'null'::jsonb,
    'the end-time move returns a null reminder_offset_minutes'
);

select cmp_ok(
    (
        current_setting('molip.test_move_end_time_response', true)::jsonb
            ->> 'version'
    )::bigint,
    '>',
    current_setting('molip.test_move_end_time_base_version')::bigint,
    'the end-time move returns a higher version'
);

-- A duration-mode task moves without restating its input mode or duration.

select lives_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Move duration task',
                'scheduled_date', '2026-12-06',
                'start_time', '08:00',
                'schedule_input_mode', 'duration',
                'duration_minutes', 45
            ),
            'move-duration-create-key'
        )
    $$,
    'a 45-minute duration task is created for yesterday at 08:00'
);

select set_config(
    'molip.test_move_duration_task_id',
    (
        select id::text
          from public.tasks
         where title = 'Move duration task'
    ),
    true
);
select set_config(
    'molip.test_move_duration_base_version',
    (
        select version::text
          from public.tasks
         where id = current_setting('molip.test_move_duration_task_id')::uuid
    ),
    true
);

select ok(
    (
        select scheduled_date = date '2026-12-06'
               and planned_start_time = time '08:00'
               and planned_end_time = time '08:45'
               and schedule_input_mode = 'duration'
               and duration_minutes = 45
               and estimate_minutes = 45
               and not reminder_enabled
          from public.tasks
         where id = current_setting('molip.test_move_duration_task_id')::uuid
    ),
    'the duration task starts with a 45-minute window and no reminder'
);

select lives_ok(
    $$
        select set_config(
            'molip.test_move_duration_response',
            public.api_update_task(
                current_setting('molip.test_move_duration_task_id')::uuid,
                '{"scheduled_date":"2026-12-07","start_time":null}'::jsonb,
                current_setting('molip.test_move_duration_base_version')::bigint,
                'move-duration-update-key'
            )::text,
            true
        )
    $$,
    'moving the duration task to today succeeds'
);

select is(
    (
        select scheduled_date
          from public.tasks
         where id = current_setting('molip.test_move_duration_task_id')::uuid
    ),
    date '2026-12-07',
    'the moved duration task is stored on today'
);

select ok(
    (
        select planned_start_time is null
          from public.tasks
         where id = current_setting('molip.test_move_duration_task_id')::uuid
    ),
    'the moved duration task is stored without a start time'
);

select ok(
    (
        select planned_end_time is null
          from public.tasks
         where id = current_setting('molip.test_move_duration_task_id')::uuid
    ),
    'the moved duration task is stored without an end time'
);

select ok(
    (
        select duration_minutes is null
          from public.tasks
         where id = current_setting('molip.test_move_duration_task_id')::uuid
    ),
    'the moved duration task is stored without a duration'
);

select is(
    (
        select planned_end_day_offset::integer
          from public.tasks
         where id = current_setting('molip.test_move_duration_task_id')::uuid
    ),
    0,
    'the moved duration task is stored with end_day_offset 0'
);

select is(
    (
        select estimate_minutes
          from public.tasks
         where id = current_setting('molip.test_move_duration_task_id')::uuid
    ),
    45,
    'the moved duration task keeps its 45-minute estimate'
);

select is(
    (
        select schedule_input_mode
          from public.tasks
         where id = current_setting('molip.test_move_duration_task_id')::uuid
    ),
    'duration',
    'the moved duration task keeps duration as its input mode'
);

select is(
    current_setting('molip.test_move_duration_response', true)::jsonb
        ->> 'scheduled_date',
    '2026-12-07',
    'the duration move returns today as scheduled_date'
);

select is(
    current_setting('molip.test_move_duration_response', true)::jsonb
        -> 'start_time',
    'null'::jsonb,
    'the duration move returns a null start_time'
);

select is(
    current_setting('molip.test_move_duration_response', true)::jsonb
        -> 'end_time',
    'null'::jsonb,
    'the duration move returns a null end_time'
);

select is(
    current_setting('molip.test_move_duration_response', true)::jsonb
        -> 'duration_minutes',
    'null'::jsonb,
    'the duration move returns a null duration_minutes'
);

select is(
    (
        current_setting('molip.test_move_duration_response', true)::jsonb
            ->> 'end_day_offset'
    )::integer,
    0,
    'the duration move returns end_day_offset 0'
);

select is(
    (
        current_setting('molip.test_move_duration_response', true)::jsonb
            ->> 'estimate_minutes'
    )::integer,
    45,
    'the duration move returns the unchanged 45-minute estimate'
);

select is(
    current_setting('molip.test_move_duration_response', true)::jsonb
        ->> 'schedule_input_mode',
    'duration',
    'the duration move returns schedule_input_mode duration'
);

-- The same move without reminder_enabled false is refused as a whole, which is
-- why the web sends it for every task that has a reminder.

select lives_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Move task keeping its reminder',
                'scheduled_date', '2026-12-06',
                'start_time', '09:00',
                'end_time', '09:30',
                'reminder_enabled', true,
                'reminder_offset_minutes', 10
            ),
            'move-reminder-create-key'
        )
    $$,
    'another end-time task with a reminder is created for yesterday 09:00-09:30'
);

select set_config(
    'molip.test_move_reminder_task_id',
    (
        select id::text
          from public.tasks
         where title = 'Move task keeping its reminder'
    ),
    true
);
select set_config(
    'molip.test_move_reminder_base_version',
    (
        select version::text
          from public.tasks
         where id = current_setting('molip.test_move_reminder_task_id')::uuid
    ),
    true
);
select set_config(
    'molip.test_move_reminder_row',
    (
        select to_jsonb(task_row)::text
          from public.tasks as task_row
         where task_row.id =
             current_setting('molip.test_move_reminder_task_id')::uuid
    ),
    true
);

select throws_ok(
    $$
        select public.api_update_task(
            current_setting('molip.test_move_reminder_task_id')::uuid,
            '{"scheduled_date":"2026-12-07","start_time":null}'::jsonb,
            current_setting('molip.test_move_reminder_base_version')::bigint,
            'move-reminder-update-key'
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: reminders require a scheduled date and start time',
    'moving a task to today without turning its reminder off is refused'
);

select is(
    (
        select to_jsonb(task_row)
          from public.tasks as task_row
         where task_row.id =
             current_setting('molip.test_move_reminder_task_id')::uuid
    ),
    current_setting('molip.test_move_reminder_row')::jsonb,
    'the refused move leaves the stored task unchanged'
);

reset role;
select * from finish(true);
rollback;
