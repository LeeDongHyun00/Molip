begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select plan(19);

select is(
    (
        select state.current_timer_id
          from public.focus_states as state
         where state.user_id = '55555555-5555-4555-8555-555555555555'
    ),
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1'::uuid,
    'an active legacy timer is installed as the canonical focus cursor'
);

select is(
    (
        select state.revision
          from public.focus_states as state
         where state.user_id = '55555555-5555-4555-8555-555555555555'
    ),
    0::bigint,
    'the legacy cursor begins at revision zero'
);

select ok(
    (
        select state.id is not null
          from public.focus_states as state
         where state.user_id = '55555555-5555-4555-8555-555555555555'
    ),
    'the upgraded focus cursor receives an opaque Realtime delete identity'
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
    'the upgrade keeps one focus cursor per account through a unique user key'
);

select is(
    public._molip_timer_snapshot(
        '55555555-5555-4555-8555-555555555555',
        '2026-07-28T00:00:05Z'
    ) -> 'timer' ->> 'status',
    'running',
    'the canonical snapshot restores the legacy running timer'
);

select set_config(
    'request.jwt.claim.sub',
    '55555555-5555-4555-8555-555555555555',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select throws_ok(
    $$
        select public._molip_test_pinned_legacy_stop()
    $$,
    '23505',
    'MOLIP_CONFLICT: Timer client upgrade required; reload the app',
    'a legacy function body pinned before migration cannot resume a timer write after commit'
);

select is(
    public.api_timer_current() -> 'timer' ->> 'status',
    'running',
    'the pinned legacy stop rolls back without changing the upgraded active timer'
);

select throws_ok(
    $$
        select public.api_timer_action(
            'pause',
            null,
            'focus-sync-upgrade-legacy-pause'
        )
    $$,
    '23505',
    'MOLIP_CONFLICT: Timer client upgrade required; reload the app',
    'the contracted three-argument RPC rejects a fresh pause during maintenance'
);

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    0::bigint,
    'the rejected legacy pause cannot advance the canonical focus revision'
);

select throws_ok(
    $$
        select public.api_timer_action(
            'resume',
            null,
            'focus-sync-upgrade-legacy-resume'
        )
    $$,
    '23505',
    'MOLIP_CONFLICT: Timer client upgrade required; reload the app',
    'the contracted three-argument RPC rejects a fresh resume during maintenance'
);

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    0::bigint,
    'the rejected legacy resume cannot advance the canonical focus revision'
);

select lives_ok(
    $$
        select public.api_timer_action(
            'pause',
            null,
            'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
            0,
            'focus-sync-upgrade-v2-pause'
        )
    $$,
    'the revisioned RPC can transition a timer backfilled by the upgrade'
);

select is(
    public.api_timer_current() -> 'timer' ->> 'status',
    'paused',
    'the revisioned capability permits the matching active-timer transition'
);

select lives_ok(
    $$
        select public.api_set_task_completion(
            'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
            true,
            1,
            'focus-sync-upgrade-complete'
        )
    $$,
    'the completion wrapper can atomically stop an upgraded active timer'
);

select ok(
    public.api_timer_current() -> 'timer' = 'null'::jsonb,
    'completion clears the upgraded canonical focus cursor'
);

select is(
    (public.api_timer_current() ->> 'revision')::bigint,
    2::bigint,
    'revisioned pause and completion stop each advance the upgraded cursor once'
);

reset role;

select ok(
    not exists (
        select 1
          from pg_catalog.pg_constraint
         where conrelid = 'public.timers'::regclass
           and conname = 'timers_owner_key'
    ),
    'the upgrade does not build a redundant timer-owner unique index'
);

select ok(
    exists (
        select 1
          from pg_catalog.pg_trigger
         where tgrelid = 'public.timers'::regclass
           and tgname = 'molip_timers_sync_focus_state'
           and not tgisinternal
    ),
    'future timer transitions are connected to the focus cursor'
);

insert into auth.users(id, email, raw_user_meta_data)
values (
    '66666666-6666-4666-8666-666666666666',
    'focus-sync-post-upgrade@example.com',
    '{"timezone":"Asia/Seoul"}'::jsonb
);

select is(
    (
        select count(*)
          from public.focus_states
         where user_id = '66666666-6666-4666-8666-666666666666'
    ),
    1::bigint,
    'profiles created after the upgrade receive a focus cursor'
);

select * from finish();
rollback;
