-- Synthetic rows for the backup rehearsal in .github/workflows/backup.yml.
-- Every value is made up; this file never holds production data. The notes
-- carry tabs, newlines, backslashes, quotes, Korean text, and an emoji so the
-- dump, the encryption round trip, and the restore must keep them intact.
-- Columns a row does not care about take DEFAULT: notes, estimate_minutes and
-- priority are NOT NULL with defaults.

insert into auth.users(id, email, raw_user_meta_data)
values
    (
        '11111111-1111-4111-8111-111111111111',
        'rehearsal-alice@example.com',
        '{"timezone":"Asia/Seoul"}'::jsonb
    ),
    (
        '22222222-2222-4222-8222-222222222222',
        'rehearsal-bob@example.com',
        '{"timezone":"UTC"}'::jsonb
    );

-- Profiles come from the molip_create_profile trigger on auth.users.

-- A fixed synthetic document version: the rehearsal compares row counts only
-- and never checks it. The legal version helper exists only in some legal
-- revisions, and this file must load under any of them.
insert into public.account_consents(
    user_id,
    terms_version,
    privacy_version,
    locale,
    age_confirmed_14_plus,
    terms_accepted,
    privacy_acknowledged
)
values (
    '11111111-1111-4111-8111-111111111111',
    '2026-08-02',
    '2026-08-02',
    'ko',
    true,
    true,
    true
);

insert into public.projects(id, user_id, name, color)
values (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    '11111111-1111-4111-8111-111111111111',
    'Rehearsal project',
    '#3366FF'
);

insert into public.tasks(
    id,
    user_id,
    project_id,
    title,
    notes,
    estimate_minutes,
    priority,
    completed_at
)
values
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
        '11111111-1111-4111-8111-111111111111',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        'Rehearsal "quoted" task',
        E'line one\nline two\twith a tab, a backslash \\ and 한국어 메모 🎯',
        25,
        4,
        null
    ),
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab2',
        '11111111-1111-4111-8111-111111111111',
        null,
        'Rehearsal completed task',
        default,
        default,
        default,
        clock_timestamp() - interval '1 hour'
    ),
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab3',
        '22222222-2222-4222-8222-222222222222',
        null,
        'Bob''s rehearsal task',
        E'\\. looks like the end of a COPY block but is data',
        default,
        default,
        null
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
values (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac1',
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
    'stopped',
    '2026-12-01T00:00:00Z',
    null,
    1500000,
    '2026-12-01T00:30:00Z'
);

insert into public.timer_segments(id, timer_id, user_id, task_id, started_at, ended_at)
values
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad1',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac1',
        '11111111-1111-4111-8111-111111111111',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
        '2026-12-01T00:00:00Z',
        '2026-12-01T00:10:00Z'
    ),
    (
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaad2',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac1',
        '11111111-1111-4111-8111-111111111111',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
        '2026-12-01T00:15:00Z',
        '2026-12-01T00:30:00Z'
    );
