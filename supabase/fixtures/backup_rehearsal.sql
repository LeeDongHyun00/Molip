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

-- Web Push rows. The endpoint and keys only have the real shapes; no push
-- service knows them. Times are relative so the hourly retention job cannot
-- remove the rows between this insert and the dump.
update public.profiles
   set push_show_task_title = false
 where id = '22222222-2222-4222-8222-222222222222';

insert into public.push_subscriptions(
    id,
    user_id,
    endpoint,
    endpoint_hash,
    p256dh,
    auth_secret,
    last_success_at
)
values (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaae1',
    '11111111-1111-4111-8111-111111111111',
    'https://fcm.googleapis.com/fcm/send/rehearsal-synthetic-device',
    sha256(convert_to('https://fcm.googleapis.com/fcm/send/rehearsal-synthetic-device', 'UTF8')),
    'BB' || repeat('r', 85),
    'rehearsal-auth-secret0',
    clock_timestamp() - interval '1 hour'
);

insert into public.push_dispatch_batches(
    id,
    net_request_id,
    message_count,
    status,
    created_at,
    applied_at
)
values (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaf1',
    1,
    1,
    'applied',
    clock_timestamp() - interval '1 hour',
    clock_timestamp() - interval '59 minutes'
);

insert into public.reminder_deliveries(
    id,
    user_id,
    task_id,
    subscription_id,
    fire_at,
    status,
    attempts,
    batch_id,
    http_status,
    sent_at
)
values (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaae1',
    clock_timestamp() - interval '1 hour',
    'sent',
    1,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaf1',
    201,
    clock_timestamp() - interval '59 minutes'
);

-- What a production database holds once push dispatch is switched on: a
-- Vault secret and pg_net requests and responses. Both are synthetic; the
-- request goes to the discard port of the runner itself and fails there. The
-- dump step then shows whether `supabase db dump --data-only` carries vault
-- or net rows: the restore keeps only auth and public, and its filter fails
-- naming any other table that holds rows.
select vault.create_secret(
    'https://push-dispatch.invalid/functions/v1/api/api/v1/internal/push/dispatch',
    'molip_push_dispatch_url'
) is not null as rehearsal_vault_secret_created;

select net.http_get('http://127.0.0.1:9/') is not null as rehearsal_pg_net_request_queued;
