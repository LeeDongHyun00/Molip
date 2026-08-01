begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

insert into auth.users(id, email, raw_user_meta_data)
values
    (
        'a1000000-0000-4000-8000-000000000001',
        'delete-missing-session@example.com',
        '{"timezone":"UTC","locale":"en"}'::jsonb
    ),
    (
        'a2000000-0000-4000-8000-000000000002',
        'delete-stale-session@example.com',
        '{"timezone":"UTC","locale":"en"}'::jsonb
    ),
    (
        'a3000000-0000-4000-8000-000000000003',
        'delete-recent-session@example.com',
        '{"timezone":"UTC","locale":"en"}'::jsonb
    ),
    (
        'a4000000-0000-4000-8000-000000000004',
        'delete-other-session@example.com',
        '{"timezone":"UTC","locale":"en"}'::jsonb
    );

insert into auth.sessions(id, user_id, created_at, updated_at)
values
    (
        'b2000000-0000-4000-8000-000000000002',
        'a2000000-0000-4000-8000-000000000002',
        clock_timestamp() - interval '10 minutes 1 second',
        clock_timestamp()
    ),
    (
        'b3000000-0000-4000-8000-000000000003',
        'a3000000-0000-4000-8000-000000000003',
        clock_timestamp(),
        clock_timestamp()
    ),
    (
        'b4000000-0000-4000-8000-000000000004',
        'a4000000-0000-4000-8000-000000000004',
        clock_timestamp(),
        clock_timestamp()
    );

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
    'a3000000-0000-4000-8000-000000000003',
    '2026-07-30',
    '2026-07-30',
    'en',
    true,
    true,
    true
);

select set_config('request.jwt.claim.sub', '', true);
select set_config(
    'request.jwt.claims',
    jsonb_build_object(
        'sub', 'a1000000-0000-4000-8000-000000000001',
        'role', 'authenticated'
    )::text,
    true
);
set local role authenticated;

select throws_ok(
    $$ select public.api_delete_account() $$,
    'P0001',
    'MOLIP_REAUTH: A recent sign-in is required',
    'account deletion rejects a JWT without a session_id'
);

reset role;
select set_config(
    'request.jwt.claims',
    jsonb_build_object(
        'sub', 'a2000000-0000-4000-8000-000000000002',
        'role', 'authenticated',
        'session_id', 'b2000000-0000-4000-8000-000000000002'
    )::text,
    true
);
set local role authenticated;

select throws_ok(
    $$ select public.api_delete_account() $$,
    'P0001',
    'MOLIP_REAUTH: A recent sign-in is required',
    'token refresh cannot make a session older than ten minutes recent'
);

reset role;
select set_config(
    'request.jwt.claims',
    jsonb_build_object(
        'sub', 'a3000000-0000-4000-8000-000000000003',
        'role', 'authenticated',
        'session_id', 'b4000000-0000-4000-8000-000000000004'
    )::text,
    true
);
set local role authenticated;

select throws_ok(
    $$ select public.api_delete_account() $$,
    'P0001',
    'MOLIP_REAUTH: A recent sign-in is required',
    'a recent session belonging to another user is rejected'
);

reset role;
select set_config(
    'request.jwt.claims',
    jsonb_build_object(
        'sub', 'a3000000-0000-4000-8000-000000000003',
        'role', 'authenticated',
        'session_id', 'b3000000-0000-4000-8000-000000000003'
    )::text,
    true
);
set local role authenticated;

select is(
    public.api_delete_account() ->> 'deleted',
    'true',
    'a same-user session created within ten minutes can delete the account'
);

select is(
    public.api_delete_account() ->> 'deleted',
    'true',
    'the same signed session can safely replay a deletion after its response is lost'
);

reset role;

select is(
    (
        select count(*)
          from auth.users
         where id = 'a3000000-0000-4000-8000-000000000003'
    ),
    0::bigint,
    'successful deletion removes the authenticated user'
);

select is(
    (
        select count(*)
          from public.account_consents
         where user_id = 'a3000000-0000-4000-8000-000000000003'
    ),
    0::bigint,
    'successful deletion cascades the private legal consent ledger'
);

select is(
    (
        select count(*)
          from auth.users
         where id in (
             'a1000000-0000-4000-8000-000000000001',
             'a2000000-0000-4000-8000-000000000002',
             'a4000000-0000-4000-8000-000000000004'
         )
    ),
    3::bigint,
    'failed reauthentication checks never delete another account'
);

select * from finish();
rollback;
