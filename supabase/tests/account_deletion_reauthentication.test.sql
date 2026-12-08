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

-- _molip_require_user() tells a deleted account from a missing profile. A JWT
-- outlives the account it names, so the account deleted above stands in for
-- a token that is still unexpired after deletion.

-- The RPCs below identify the caller with _molip_require_user(), directly or
-- through _molip_require_google_web_user(), so a Google web session of the
-- deleted account gets the deleted-account error from each.
select set_config(
    'request.jwt.claims',
    jsonb_build_object(
        'sub', 'a3000000-0000-4000-8000-000000000003',
        'role', 'authenticated',
        'session_id', 'b3000000-0000-4000-8000-000000000003',
        'app_metadata', '{"provider":"google","providers":["google"]}'::jsonb
    )::text,
    true
);
set local role authenticated;

select throws_ok(
    $$ select public.api_current_consent_status() $$,
    '28000',
    'MOLIP_AUTH: Authenticated account no longer exists',
    'a deleted account''s token cannot read the consent status'
);

select throws_ok(
    $$ select public.api_require_current_consent() $$,
    '28000',
    'MOLIP_AUTH: Authenticated account no longer exists',
    'a deleted account''s token fails the consent gate as unauthenticated'
);

select throws_ok(
    $$ select public.api_update_profile('{"timezone":"UTC"}'::jsonb) $$,
    '28000',
    'MOLIP_AUTH: Authenticated account no longer exists',
    'a deleted account''s token cannot update a profile'
);

select throws_ok(
    $$ select public.api_push_settings() $$,
    '28000',
    'MOLIP_AUTH: Authenticated account no longer exists',
    'a deleted account''s Google web token cannot read push settings'
);

-- Without Google app_metadata the provider check would refuse the token with
-- 42501, so the deleted-account error shows that the identity check runs
-- first.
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

select throws_ok(
    $$ select public.api_push_settings() $$,
    '28000',
    'MOLIP_AUTH: Authenticated account no longer exists',
    'the deleted-account check runs before the Google-only provider check'
);

-- An auth user without its profile row is an operator fault, not a deleted
-- account. The signup trigger creates the profile; the owner then removes it.
reset role;

insert into auth.users(id, email, raw_user_meta_data)
values (
    'a5000000-0000-4000-8000-000000000005',
    'delete-missing-profile@example.com',
    '{"timezone":"UTC","locale":"en"}'::jsonb
);

delete from public.profiles
 where id = 'a5000000-0000-4000-8000-000000000005';

select set_config(
    'request.jwt.claims',
    jsonb_build_object(
        'sub', 'a5000000-0000-4000-8000-000000000005',
        'role', 'authenticated'
    )::text,
    true
);
set local role authenticated;

select throws_ok(
    $$ select public.api_current_consent_status() $$,
    '28000',
    'MOLIP_PROFILE_MISSING: Authenticated profile is unavailable',
    'an account without a profile row reads the consent status as a missing profile'
);

select throws_ok(
    $$ select public.api_require_current_consent() $$,
    '28000',
    'MOLIP_PROFILE_MISSING: Authenticated profile is unavailable',
    'an account without a profile row fails the consent gate as a missing profile'
);

-- The earlier branches and their order are unchanged. An action token is
-- refused before the account checks, even for a deleted account.
reset role;
select set_config(
    'request.jwt.claims',
    jsonb_build_object('role', 'authenticated')::text,
    true
);
set local role authenticated;

select throws_ok(
    $$ select public.api_require_current_consent() $$,
    '28000',
    'MOLIP_AUTH: Authentication is required',
    'a token without a subject still needs authentication'
);

reset role;
select set_config(
    'request.jwt.claims',
    jsonb_build_object(
        'sub', 'a3000000-0000-4000-8000-000000000003',
        'role', 'authenticated',
        'client_id', 'pgtap-action-client'
    )::text,
    true
);
set local role authenticated;

select throws_ok(
    $$ select public.api_require_current_consent() $$,
    '42501',
    'MOLIP_FORBIDDEN: OAuth action tokens are restricted to their action endpoint',
    'an action token is refused before the deleted-account check'
);

-- The helper is private to its owner, which calls it here with the claims of
-- a live account.
reset role;
select set_config(
    'request.jwt.claims',
    jsonb_build_object(
        'sub', 'a4000000-0000-4000-8000-000000000004',
        'role', 'authenticated'
    )::text,
    true
);

select is(
    public._molip_require_user(),
    'a4000000-0000-4000-8000-000000000004'::uuid,
    'a live account with a profile resolves to its own id'
);

-- CREATE OR REPLACE keeps the owner and grants but takes SECURITY DEFINER,
-- STABLE and SET from the new text. The owner is compared with the other
-- identity helper's.
select results_eq(
    $$
        select procedure.prosecdef,
               procedure.provolatile::text,
               procedure.prorettype::regtype::text,
               procedure.proowner = helper.proowner
          from pg_catalog.pg_proc as procedure
         cross join pg_catalog.pg_proc as helper
         where procedure.oid = 'public._molip_require_user()'::regprocedure
           and helper.oid = 'public._molip_require_google_web_user()'::regprocedure
    $$,
    $$ values (true, 's', 'uuid', true) $$,
    '_molip_require_user() stays a stable SECURITY DEFINER uuid function with the same owner'
);

-- Outside results_eq: pg_proc's text columns use the C collation, and a row
-- comparison with a default-collation literal cannot compare them.
select is(
    (
        select procedure.proconfig
          from pg_catalog.pg_proc as procedure
         where procedure.oid = 'public._molip_require_user()'::regprocedure
    ),
    '{"search_path=pg_catalog, public"}'::text[],
    '_molip_require_user() keeps its fixed search_path'
);

-- A null ACL is the default one, which lets PUBLIC execute the function.
select ok(
    (
        select procedure.proacl is not null
           and not exists (
               select 1
                 from pg_catalog.aclexplode(procedure.proacl) as acl
                where acl.privilege_type = 'EXECUTE'
                  and acl.grantee in (
                      0::oid,
                      'anon'::regrole::oid,
                      'authenticated'::regrole::oid
                  )
           )
          from pg_catalog.pg_proc as procedure
         where procedure.oid = 'public._molip_require_user()'::regprocedure
    ),
    'PUBLIC, anon and authenticated cannot execute _molip_require_user()'
);

select * from finish();
rollback;
