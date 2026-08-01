begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

insert into auth.users(id, email)
values (
    '99999999-9999-4999-8999-999999999999',
    'consent-db-test@example.com'
);

select set_config(
    'request.jwt.claim.sub',
    '99999999-9999-4999-8999-999999999999',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select is(
    (public.api_current_consent_status() ->> 'consent_required')::boolean,
    true,
    'a new account must accept the current document pair'
);

select throws_ok(
    $$
        select public.api_require_current_consent()
    $$,
    'P0001',
    'MOLIP_CONSENT_REQUIRED: Current legal documents must be accepted',
    'product access is blocked before current consent'
);

select throws_ok(
    $$
        select public.api_record_current_consent(
            '2026-07-30',
            'ko',
            false,
            true,
            true
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: all legal confirmations are required',
    'partial confirmation cannot create a consent record'
);

select is(
    (public.api_record_current_consent(
        '2026-07-30',
        'ko',
        true,
        true,
        true
    ) ->> 'consent_required')::boolean,
    false,
    'the exact current document pair can be accepted'
);

select lives_ok(
    $$
        select public.api_require_current_consent()
    $$,
    'product access is allowed after current consent'
);

select is(
    (public.api_record_current_consent(
        '2026-07-30',
        'en',
        true,
        true,
        true
    ) ->> 'consent_version'),
    '2026-07-30',
    'replaying acceptance is idempotent'
);

reset role;

select is(
    (
        select locale
          from public.profiles
         where id = '99999999-9999-4999-8999-999999999999'
    ),
    'en',
    'the reviewed document language becomes the account preference'
);

select is(
    (
        select preferences_initialized
          from public.profiles
         where id = '99999999-9999-4999-8999-999999999999'
    ),
    false,
    'legal consent does not claim a timezone that the consent form never collected'
);

select is(
    (
        select count(*)
          from public.account_consents
         where user_id = '99999999-9999-4999-8999-999999999999'
    ),
    1::bigint,
    'one immutable row represents one user and document pair'
);

select ok(
    has_function_privilege(
        'authenticated',
        'public.api_record_current_consent(text,text,boolean,boolean,boolean)',
        'EXECUTE'
    )
    and not has_table_privilege(
        'authenticated',
        'public.account_consents',
        'INSERT'
    )
    and not has_table_privilege(
        'authenticated',
        'public.account_consents',
        'UPDATE'
    )
    and not has_table_privilege(
        'authenticated',
        'public.account_consents',
        'DELETE'
    ),
    'authenticated clients can use validation RPC but cannot rewrite the ledger'
);

select * from finish();
rollback;
