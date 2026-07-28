-- Legacy production-shaped fixture applied before the focus-state migration.
insert into auth.users(id, email, raw_user_meta_data)
values (
    '55555555-5555-4555-8555-555555555555',
    'focus-sync-upgrade@example.com',
    '{"timezone":"Asia/Seoul"}'::jsonb
);

insert into public.tasks(id, user_id, title)
values (
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
    '55555555-5555-4555-8555-555555555555',
    'Active before focus sync migration'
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
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
    '55555555-5555-4555-8555-555555555555',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
    'running',
    '2026-07-28T00:00:00Z',
    '2026-07-28T00:00:00Z'
);

-- Models a legacy timer RPC body that PostgreSQL selected before the focus
-- migration committed, then resumed after its write-blocking locks released.
-- The post-migration timer guard must reject this body even though the public
-- three-argument function has already been replaced.
create function public._molip_test_pinned_legacy_stop()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    update public.timers as timer
       set status = 'stopped',
           segment_started_at = null,
           stopped_at = clock_timestamp(),
           updated_at = clock_timestamp()
     where timer.user_id = '55555555-5555-4555-8555-555555555555'
       and timer.status in ('running', 'paused');
end;
$$;
