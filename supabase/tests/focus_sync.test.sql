begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

insert into auth.users(id, email, raw_user_meta_data)
values (
    '33333333-3333-4333-8333-333333333333',
    'focus-sync-db-test@example.com',
    '{"timezone":"Asia/Seoul"}'::jsonb
);

insert into public.tasks(id, user_id, title)
values
    (
        'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
        '33333333-3333-4333-8333-333333333333',
        'Focus sync task A'
    ),
    (
        'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
        '33333333-3333-4333-8333-333333333333',
        'Focus sync task B'
    );

select set_config(
    'request.jwt.claim.sub',
    '33333333-3333-4333-8333-333333333333',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    0::bigint,
    'a new account starts at focus revision zero'
);

select ok(
    public.api_timer_current() -> 'timer' = 'null'::jsonb,
    'a new account has no canonical timer'
);

select lives_ok(
    $$
        select public.api_timer_action(
            'start',
            'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
            null,
            0,
            'focus-sync-start-a'
        )
    $$,
    'client A starts a timer from the canonical empty revision'
);

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    1::bigint,
    'starting timer A advances the canonical revision once'
);

select set_config(
    'molip_test.timer_a',
    public.api_timer_current() -> 'timer' ->> 'id',
    true
);

select lives_ok(
    format(
        $command$
            select public.api_timer_action(
                'pause',
                null,
                %L::uuid,
                1,
                'focus-sync-pause-a'
            )
        $command$,
        current_setting('molip_test.timer_a')
    ),
    'client B pauses the exact timer and revision observed from client A'
);

select is(
    public.api_timer_current() -> 'timer' ->> 'status',
    'paused',
    'client A can recover client B pause from the canonical snapshot'
);

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    2::bigint,
    'pause advances the canonical revision once'
);

select lives_ok(
    format(
        $command$
            select public.api_timer_action(
                'resume',
                null,
                %L::uuid,
                2,
                'focus-sync-resume-a'
            )
        $command$,
        current_setting('molip_test.timer_a')
    ),
    'client B resumes the same canonical timer'
);

select is(
    public.api_timer_current() -> 'timer' ->> 'status',
    'running',
    'client A can recover client B resume from the canonical snapshot'
);

select lives_ok(
    format(
        $command$
            select public.api_timer_action(
                'stop',
                null,
                %L::uuid,
                3,
                'focus-sync-stop-a'
            )
        $command$,
        current_setting('molip_test.timer_a')
    ),
    'timer A stops only with its matching identity and revision'
);

select lives_ok(
    $$
        select public.api_timer_action(
            'start',
            'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
            null,
            4,
            'focus-sync-start-b'
        )
    $$,
    'client B starts a new timer after timer A is stopped'
);

select set_config(
    'molip_test.timer_b',
    public.api_timer_current() -> 'timer' ->> 'id',
    true
);

select throws_ok(
    format(
        $command$
            select public.api_timer_action(
                'stop',
                null,
                %L::uuid,
                1,
                'focus-sync-stale-stop-a'
            )
        $command$,
        current_setting('molip_test.timer_a')
    ),
    'P0001',
    'MOLIP_CONFLICT: Focus state is stale',
    'a delayed stop from timer A is rejected after timer B starts'
);

select is(
    public.api_timer_current() -> 'timer' ->> 'id',
    current_setting('molip_test.timer_b'),
    'the stale timer A command cannot stop or replace timer B'
);

select is(
    public.api_timer_current() -> 'timer' ->> 'task_id',
    'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
    'timer B remains attached to its original task after the stale command'
);

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    5::bigint,
    'a rejected stale command does not advance the focus revision'
);

select lives_ok(
    format(
        $command$
            select public.api_timer_action(
                'stop',
                null,
                %L::uuid,
                5,
                'focus-sync-stop-b'
            )
        $command$,
        current_setting('molip_test.timer_b')
    ),
    'the revisioned protocol can stop timer B before a legacy transition'
);

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    6::bigint,
    'stopping timer B advances the canonical revision once'
);

select throws_ok(
    $$
        select public.api_timer_action_legacy_replay(
            'start',
            'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
            'focus-sync-fresh-legacy-start'
        )
    $$,
    '23505',
    'MOLIP_CONFLICT: Timer client upgrade required; reload the app',
    'a fresh revision-less start fails closed'
);

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    6::bigint,
    'a rejected fresh legacy command does not advance focus state'
);

reset role;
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
    '33333333-3333-4333-8333-333333333333',
    'focus-sync-legacy-replay',
    'POST',
    'api_timer_action:start',
    public._molip_request_hash(
        'api_timer_action:start',
        jsonb_build_object(
            'task_id',
            'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'::uuid
        )
    ),
    200,
    jsonb_build_object(
        'timer', 'null'::jsonb,
        'server_now', '2026-07-28T00:00:00Z',
        'elapsed_seconds', 0
    )
);
set local role authenticated;

select is(
    public.api_timer_action_legacy_replay(
        'start',
        'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
        'focus-sync-legacy-replay'
    ),
    jsonb_build_object(
        'timer', 'null'::jsonb,
        'server_now', '2026-07-28T00:00:00Z',
        'elapsed_seconds', 0
    ),
    'a response-lost legacy request still replays its stored response'
);

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    6::bigint,
    'a legacy replay does not mutate the timer or revision'
);

select set_config(
    'molip_test.timer_c',
    public.api_timer_action(
        'start',
        'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
        null,
        6,
        'focus-sync-start-c'
    ) -> 'timer' ->> 'id',
    true
);

reset role;
update public.timers as timer
   set status = timer.status
 where timer.id = current_setting('molip_test.timer_c')::uuid;
set local role authenticated;

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    7::bigint,
    'a no-op status assignment does not create a false focus revision'
);

select throws_ok(
    $$
        select public.api_timer_action(
            'stop',
            null,
            'focus-sync-fresh-legacy-stop'
        )
    $$,
    '23505',
    'MOLIP_CONFLICT: Timer client upgrade required; reload the app',
    'a delayed revision-less stop cannot stop a newer timer'
);

select is(
    public.api_timer_current() -> 'timer' ->> 'id',
    current_setting('molip_test.timer_c'),
    'the newer timer remains active after the rejected legacy stop'
);

select lives_ok(
    format(
        $command$
            select public.api_timer_action(
                'stop',
                null,
                %L::uuid,
                7,
                'focus-sync-stop-c'
            )
        $command$,
        current_setting('molip_test.timer_c')
    ),
    'the revisioned protocol can stop the matching newer timer'
);

select ok(
    public.api_timer_current() -> 'timer' = 'null'::jsonb,
    'the matching revisioned stop clears the canonical focus cursor'
);

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    8::bigint,
    'only accepted revisioned transitions advance the canonical revision'
);

reset role;

select is(
    (
        select item.path
          from public.idempotency_keys as item
         where item.user_id = '33333333-3333-4333-8333-333333333333'
           and item.key = 'focus-sync-start-a'
    ),
    'api_timer_action_v2:start',
    'revisioned timer keys use an independently versioned idempotency path'
);

select is(
    (
        select item.path
          from public.idempotency_keys as item
         where item.user_id = '33333333-3333-4333-8333-333333333333'
           and item.key = 'focus-sync-legacy-replay'
    ),
    'api_timer_action:start',
    'legacy replay keys retain their pre-migration idempotency path'
);

select ok(
    not pg_catalog.has_function_privilege(
        'anon',
        'public._molip_timer_snapshot(uuid,timestamptz)',
        'EXECUTE'
    ),
    'anon cannot execute the cross-user focus snapshot helper'
);

select ok(
    not pg_catalog.has_function_privilege(
        'authenticated',
        'public._molip_timer_snapshot(uuid,timestamptz)',
        'EXECUTE'
    ),
    'authenticated clients cannot bypass RLS through the snapshot helper'
);

select ok(
    exists (
        select 1
          from pg_catalog.pg_publication_tables
         where pubname = 'supabase_realtime'
           and schemaname = 'public'
           and tablename = 'focus_states'
    ),
    'the compact focus cursor is published for Realtime invalidation'
);

select set_config(
    'molip_test.backfill_timer',
    (
        select timer.id::text
          from public.timers as timer
         where timer.user_id = '33333333-3333-4333-8333-333333333333'
         order by timer.created_at desc
         limit 1
    ),
    true
);

update public.timers
   set status = 'paused',
       segment_started_at = null,
       stopped_at = null,
       updated_at = clock_timestamp()
 where id = current_setting('molip_test.backfill_timer')::uuid;

delete from public.focus_states
 where user_id = '33333333-3333-4333-8333-333333333333';

insert into public.focus_states(
    user_id,
    current_timer_id,
    revision,
    updated_at
)
select
    profile.id,
    active_timer.id,
    0,
    coalesce(active_timer.updated_at, clock_timestamp())
from public.profiles as profile
left join lateral (
    select timer.id, timer.updated_at
      from public.timers as timer
     where timer.user_id = profile.id
       and timer.status in ('running', 'paused')
     limit 1
) as active_timer on true
where profile.id = '33333333-3333-4333-8333-333333333333'
on conflict (user_id) do update
set current_timer_id = excluded.current_timer_id,
    updated_at = excluded.updated_at;

select is(
    (
        select state.current_timer_id::text
          from public.focus_states as state
         where state.user_id = '33333333-3333-4333-8333-333333333333'
    ),
    current_setting('molip_test.backfill_timer'),
    'the upgrade backfill preserves an already-active timer'
);

select is(
    (
        select state.revision
          from public.focus_states as state
         where state.user_id = '33333333-3333-4333-8333-333333333333'
    ),
    0::bigint,
    'a migrated active timer begins from a valid revision-zero cursor'
);

insert into auth.users(id, email, raw_user_meta_data)
values (
    '44444444-4444-4444-8444-444444444444',
    'focus-sync-owner-test@example.com',
    '{"timezone":"Asia/Seoul"}'::jsonb
);

select throws_ok(
    format(
        $command$
            update public.focus_states
               set current_timer_id = %L::uuid
             where user_id = '44444444-4444-4444-8444-444444444444'
        $command$,
        current_setting('molip_test.backfill_timer')
    ),
    '23503',
    'MOLIP_CONFLICT: Focus timer owner does not match',
    'the focus cursor cannot reference another account timer'
);

select throws_ok(
    format(
        $command$
            update public.timers
               set user_id = '44444444-4444-4444-8444-444444444444'
             where id = %L::uuid
        $command$,
        current_setting('molip_test.backfill_timer')
    ),
    '23514',
    'MOLIP_CONFLICT: Timer owner is immutable',
    'an existing focus cursor cannot become cross-owned through a timer update'
);

select * from finish(true);
rollback;
