begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

insert into auth.users(id, email, raw_user_meta_data)
values (
    '55555555-5555-4555-8555-555555555555',
    'timer-effective-intents-db-test@example.com',
    '{"timezone":"Asia/Seoul"}'::jsonb
);

insert into public.tasks(id, user_id, title)
values
    (
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
        '55555555-5555-4555-8555-555555555555',
        'Effective intent task'
    ),
    (
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2',
        '55555555-5555-4555-8555-555555555555',
        'Completed effective intent task'
    );

update public.tasks
   set completed_at = clock_timestamp()
 where id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';

select set_config(
    'request.jwt.claim.sub',
    '55555555-5555-4555-8555-555555555555',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
    'molip_test.intent_start',
    (clock_timestamp() - interval '30 seconds')::text,
    true
);
select set_config(
    'molip_test.intent_pause',
    (
        current_setting('molip_test.intent_start')::timestamptz
        + interval '10 seconds'
    )::text,
    true
);
select set_config(
    'molip_test.intent_resume',
    (
        current_setting('molip_test.intent_start')::timestamptz
        + interval '12 seconds'
    )::text,
    true
);
select set_config(
    'molip_test.intent_stop',
    (
        current_setting('molip_test.intent_start')::timestamptz
        + interval '17 seconds'
    )::text,
    true
);

set local role authenticated;

select set_config(
    'molip_test.intent_timer',
    public.api_timer_action_v3(
        'start',
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
        null,
        0,
        current_setting('molip_test.intent_start')::timestamptz,
        0,
        'effective-start-key'
    ) -> 'timer' ->> 'id',
    true
);

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    1::bigint,
    'v3 start advances the canonical revision'
);

select throws_ok(
    format(
        $command$
            select public.api_timer_action_v3(
                'pause',
                null,
                %L::uuid,
                1,
                %L::timestamptz,
                99,
                'effective-bad-elapsed'
            )
        $command$,
        current_setting('molip_test.intent_timer'),
        current_setting('molip_test.intent_pause')
    ),
    '22023',
    'MOLIP_VALIDATION: effective_elapsed_seconds does not match effective_at',
    'a client elapsed value inconsistent with the semantic boundary is rejected'
);

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    1::bigint,
    'a rejected effective intent does not advance the revision'
);

select set_config(
    'molip_test.pause_response',
    public.api_timer_action_v3(
        'pause',
        null,
        current_setting('molip_test.intent_timer')::uuid,
        1,
        current_setting('molip_test.intent_pause')::timestamptz,
        10,
        'effective-pause-key'
    )::text,
    true
);

select is(
    public.api_timer_current() -> 'timer' ->> 'status',
    'paused',
    'v3 pause changes the canonical timer immediately'
);

select is(
    public.api_timer_action_v3(
        'pause',
        null,
        current_setting('molip_test.intent_timer')::uuid,
        1,
        current_setting('molip_test.intent_pause')::timestamptz,
        10,
        'effective-pause-key'
    ),
    current_setting('molip_test.pause_response')::jsonb,
    'an identical response-lost v3 request replays its stored response'
);

set local timezone = 'America/Los_Angeles';

select is(
    public.api_timer_action_v3(
        'pause',
        null,
        current_setting('molip_test.intent_timer')::uuid,
        1,
        current_setting('molip_test.intent_pause')::timestamptz,
        10,
        'effective-pause-key'
    ),
    current_setting('molip_test.pause_response')::jsonb,
    'the same instant and key replay after the database TimeZone changes'
);

set local timezone = 'UTC';

select throws_ok(
    format(
        $command$
            select public.api_timer_action_v3(
                'pause',
                null,
                %L::uuid,
                1,
                %L::timestamptz,
                11,
                'effective-pause-key'
            )
        $command$,
        current_setting('molip_test.intent_timer'),
        current_setting('molip_test.intent_pause')
    ),
    '23505',
    'MOLIP_CONFLICT: key was already used for a different request',
    'the v3 idempotency hash includes the effective elapsed value'
);

select lives_ok(
    format(
        $command$
            select public.api_timer_action_v3(
                'resume',
                null,
                %L::uuid,
                2,
                %L::timestamptz,
                10,
                'effective-resume-key'
            )
        $command$,
        current_setting('molip_test.intent_timer'),
        current_setting('molip_test.intent_resume')
    ),
    'v3 resume accepts the next queued semantic boundary'
);

select is(
    public.api_timer_current() -> 'timer' ->> 'status',
    'running',
    'v3 resume restores the canonical running state'
);

select set_config(
    'molip_test.stop_response',
    public.api_timer_action_v3(
        'stop',
        null,
        current_setting('molip_test.intent_timer')::uuid,
        3,
        current_setting('molip_test.intent_stop')::timestamptz,
        15,
        'effective-stop-key'
    )::text,
    true
);

select ok(
    current_setting('molip_test.stop_response')::jsonb -> 'timer'
        = 'null'::jsonb,
    'v3 stop clears the active timer'
);

select is(
    (
        current_setting('molip_test.stop_response')::jsonb
        ->> 'elapsed_seconds'
    )::bigint,
    15::bigint,
    'rapid queued boundaries preserve the intended total elapsed time'
);

select is(
    (
        current_setting('molip_test.stop_response')::jsonb
        ->> 'revision'
    )::bigint,
    4::bigint,
    'the accepted v3 burst advances one revision per transition'
);

select throws_ok(
    format(
        $command$
            select public.api_timer_action_v3(
                'start',
                'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
                null,
                4,
                %L::timestamptz,
                0,
                'effective-overlap-start'
            )
        $command$,
        (
            current_setting('molip_test.intent_stop')::timestamptz
            - interval '1 second'
        )
    ),
    '22023',
    'MOLIP_VALIDATION: effective_at precedes the previous timer stop',
    'a new timer cannot overlap the previous timer for the same user'
);

select throws_ok(
    format(
        $command$
            select public.api_timer_action_v3(
                'start',
                'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2',
                null,
                4,
                %L::timestamptz,
                0,
                'effective-completed-start'
            )
        $command$,
        clock_timestamp()
    ),
    '23505',
    'MOLIP_CONFLICT: Completed tasks cannot start a timer',
    'v3 rejects a completed task before inserting a timer'
);

select throws_ok(
    $command$
        select public.api_timer_action_v3(
            'start',
            'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
            null,
            4,
            'infinity'::timestamptz,
            0,
            'effective-infinite-start'
        )
    $command$,
    '22023',
    'MOLIP_VALIDATION: effective_at must be a finite timestamp',
    'an infinite timestamp is rejected before request hashing'
);

select throws_ok(
    $command$
        select public.api_timer_action_v3(
            'start',
            'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
            null,
            4,
            '9999-12-31T23:59:59Z'::timestamptz,
            0,
            'effective-extreme-start'
        )
    $command$,
    '22023',
    'MOLIP_VALIDATION: effective_at is outside the accepted command window',
    'an extreme finite timestamp produces a controlled validation error'
);

select throws_ok(
    format(
        $command$
            select public.api_timer_action_v3(
                'start',
                'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
                null,
                4,
                %L::timestamptz,
                0,
                'effective-too-far-future'
            )
        $command$,
        clock_timestamp() + interval '7 seconds'
    ),
    '22023',
    'MOLIP_VALIDATION: effective_at is outside the accepted command window',
    'an effective timestamp beyond the skew allowance is rejected'
);

select set_config(
    'molip_test.delayed_start_response',
    public.api_timer_action_v3(
        'start',
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
        null,
        4,
        clock_timestamp() - interval '10 seconds',
        0,
        'effective-delayed-start'
    )::text,
    true
);

select set_config(
    'molip_test.delayed_pause_response',
    public.api_timer_action_v3(
        'pause',
        null,
        (
            current_setting('molip_test.delayed_start_response')::jsonb
            -> 'timer' ->> 'id'
        )::uuid,
        5,
        (
            current_setting('molip_test.delayed_start_response')::jsonb
            -> 'timer' ->> 'started_at'
        )::timestamptz + interval '5 seconds',
        2,
        'effective-delayed-pause'
    )::text,
    true
);

select ok(
    (
        select max(segment.ended_at)
          from public.timer_segments as segment
         where segment.timer_id = (
            current_setting('molip_test.delayed_start_response')::jsonb
            -> 'timer' ->> 'id'
         )::uuid
    ) >= (
        current_setting('molip_test.delayed_start_response')::jsonb
        -> 'timer' ->> 'started_at'
    )::timestamptz + interval '2 seconds'
    and (
        select max(segment.ended_at)
          from public.timer_segments as segment
         where segment.timer_id = (
            current_setting('molip_test.delayed_start_response')::jsonb
            -> 'timer' ->> 'id'
         )::uuid
    ) < (
        current_setting('molip_test.delayed_start_response')::jsonb
        -> 'timer' ->> 'started_at'
    )::timestamptz + interval '3 seconds',
    'elapsed bucket normalizes a delayed skewed pause without rejection'
);

select is(
    (
        current_setting('molip_test.delayed_pause_response')::jsonb
        ->> 'elapsed_seconds'
    )::bigint,
    2::bigint,
    'the normalized delayed pause preserves the visible elapsed bucket'
);

select set_config(
    'molip_test.delayed_stop_response',
    public.api_timer_action_v3(
        'stop',
        null,
        (
            current_setting('molip_test.delayed_start_response')::jsonb
            -> 'timer' ->> 'id'
        )::uuid,
        6,
        clock_timestamp(),
        2,
        'effective-delayed-stop'
    )::text,
    true
);

select set_config(
    'molip_test.future_start_response',
    public.api_timer_action_v3(
        'start',
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
        null,
        7,
        clock_timestamp() + interval '2 seconds',
        0,
        'effective-future-start'
    )::text,
    true
);

select ok(
    (
        current_setting('molip_test.future_start_response')::jsonb
        -> 'timer' ->> 'started_at'
    )::timestamptz <= (
        current_setting('molip_test.future_start_response')::jsonb
        ->> 'server_now'
    )::timestamptz,
    'a tolerated future start is stored at server time'
);

select set_config(
    'molip_test.future_pause_response',
    public.api_timer_action_v3(
        'pause',
        null,
        (
            current_setting('molip_test.future_start_response')::jsonb
            -> 'timer' ->> 'id'
        )::uuid,
        8,
        clock_timestamp() + interval '3 seconds',
        (
            current_setting('molip_test.future_start_response')::jsonb
            ->> 'elapsed_seconds'
        )::bigint,
        'effective-future-pause'
    )::text,
    true
);

select ok(
    (
        select max(segment.ended_at)
          from public.timer_segments as segment
         where segment.timer_id = (
            current_setting('molip_test.future_start_response')::jsonb
            -> 'timer' ->> 'id'
         )::uuid
    ) <= (
        current_setting('molip_test.future_pause_response')::jsonb
        ->> 'server_now'
    )::timestamptz,
    'future-skew pause validates and stores the same clamped segment boundary'
);

select set_config(
    'molip_test.future_resume_response',
    public.api_timer_action_v3(
        'resume',
        null,
        (
            current_setting('molip_test.future_start_response')::jsonb
            -> 'timer' ->> 'id'
        )::uuid,
        9,
        (
            current_setting('molip_test.future_pause_response')::jsonb
            ->> 'server_now'
        )::timestamptz,
        (
            current_setting('molip_test.future_pause_response')::jsonb
            ->> 'elapsed_seconds'
        )::bigint,
        'effective-future-resume'
    )::text,
    true
);

select set_config(
    'molip_test.future_pause_two_response',
    public.api_timer_action_v3(
        'pause',
        null,
        (
            current_setting('molip_test.future_start_response')::jsonb
            -> 'timer' ->> 'id'
        )::uuid,
        10,
        clock_timestamp() + interval '3 seconds',
        (
            current_setting('molip_test.future_resume_response')::jsonb
            ->> 'elapsed_seconds'
        )::bigint,
        'effective-future-pause-two'
    )::text,
    true
);

select set_config(
    'molip_test.future_resume_two_response',
    public.api_timer_action_v3(
        'resume',
        null,
        (
            current_setting('molip_test.future_start_response')::jsonb
            -> 'timer' ->> 'id'
        )::uuid,
        11,
        (
            current_setting('molip_test.future_pause_two_response')::jsonb
            ->> 'server_now'
        )::timestamptz,
        (
            current_setting('molip_test.future_pause_two_response')::jsonb
            ->> 'elapsed_seconds'
        )::bigint,
        'effective-future-resume-two'
    )::text,
    true
);

select set_config(
    'molip_test.future_stop_response',
    public.api_timer_action_v3(
        'stop',
        null,
        (
            current_setting('molip_test.future_start_response')::jsonb
            -> 'timer' ->> 'id'
        )::uuid,
        12,
        clock_timestamp() + interval '3 seconds',
        (
            current_setting('molip_test.future_resume_two_response')::jsonb
            ->> 'elapsed_seconds'
        )::bigint,
        'effective-future-stop'
    )::text,
    true
);

select ok(
    (
        select timer.stopped_at
          from public.timers as timer
         where timer.id = (
            current_setting('molip_test.future_start_response')::jsonb
            -> 'timer' ->> 'id'
         )::uuid
    ) <= (
        current_setting('molip_test.future_stop_response')::jsonb
        ->> 'server_now'
    )::timestamptz,
    'future-skew stop validates and stores the same clamped boundary'
);

select is(
    (
        current_setting('molip_test.future_stop_response')::jsonb
        ->> 'revision'
    )::bigint,
    13::bigint,
    'repeated future-skew commands advance one canonical revision each'
);

reset role;

select is(
    (
        select timer.accumulated_milliseconds
          from public.timers as timer
         where timer.id =
            current_setting('molip_test.intent_timer')::uuid
    ),
    15000::bigint,
    'the timer stores exact milliseconds derived from semantic boundaries'
);

select is(
    (
        select timer.stopped_at
          from public.timers as timer
         where timer.id =
            current_setting('molip_test.intent_timer')::uuid
    ),
    current_setting('molip_test.intent_stop')::timestamptz,
    'stopped_at records the stop click instead of server processing time'
);

select is(
    (
        select count(*)
          from public.timer_segments as segment
         where segment.timer_id =
            current_setting('molip_test.intent_timer')::uuid
    ),
    2::bigint,
    'pause and stop create exactly two running segments'
);

select is(
    (
        select array_agg(segment.started_at order by segment.started_at)
          from public.timer_segments as segment
         where segment.timer_id =
            current_setting('molip_test.intent_timer')::uuid
    ),
    array[
        current_setting('molip_test.intent_start')::timestamptz,
        current_setting('molip_test.intent_resume')::timestamptz
    ],
    'running segments start at the start and resume clicks'
);

select is(
    (
        select array_agg(segment.ended_at order by segment.started_at)
          from public.timer_segments as segment
         where segment.timer_id =
            current_setting('molip_test.intent_timer')::uuid
    ),
    array[
        current_setting('molip_test.intent_pause')::timestamptz,
        current_setting('molip_test.intent_stop')::timestamptz
    ],
    'running segments end at the pause and stop clicks'
);

select is(
    (
        select item.path
          from public.idempotency_keys as item
         where item.user_id =
            '55555555-5555-4555-8555-555555555555'
           and item.key = 'effective-pause-key'
    ),
    'api_timer_action_v3:pause',
    'effective intents use an independently versioned idempotency path'
);

select ok(
    pg_catalog.to_regprocedure(
        'public.api_timer_action(text,uuid,text)'
    ) is not null,
    'the replay-only three-argument timer RPC remains installed'
);

select ok(
    pg_catalog.to_regprocedure(
        'public.api_timer_action(text,uuid,uuid,bigint,text)'
    ) is not null,
    'the revisioned five-argument timer RPC remains installed'
);

select ok(
    not pg_catalog.has_function_privilege(
        'anon',
        'public.api_timer_action_v3(text,uuid,uuid,bigint,timestamptz,bigint,text)',
        'EXECUTE'
    ),
    'anon cannot execute the effective-intent RPC'
);

select ok(
    pg_catalog.has_function_privilege(
        'authenticated',
        'public.api_timer_action_v3(text,uuid,uuid,bigint,timestamptz,bigint,text)',
        'EXECUTE'
    ),
    'authenticated clients can execute the effective-intent RPC'
);

select * from finish();
rollback;
