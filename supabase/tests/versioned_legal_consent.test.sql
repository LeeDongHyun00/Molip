begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

-- The authenticated role cannot execute the version helper, so the current
-- version is read once here and passed to the impersonated calls below.
select set_config(
    'molip.legal_version',
    public._molip_current_legal_version(),
    true
);

insert into auth.users(id, email)
values
    (
        '99999999-9999-4999-8999-999999999999',
        'consent-db-test@example.com'
    ),
    (
        '88888888-8888-4888-8888-888888888888',
        'stale-consent-db-test@example.com'
    );

-- An existing account that acknowledged the previous document pair.
insert into public.account_consents(
    user_id,
    terms_version,
    privacy_version,
    locale,
    age_confirmed_14_plus,
    terms_accepted,
    privacy_acknowledged
) values (
    '88888888-8888-4888-8888-888888888888',
    '2026-08-02',
    '2026-08-02',
    'ko',
    true,
    true,
    true
);

select ok(
    not has_function_privilege(
        'authenticated',
        'public._molip_current_legal_version()',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public._molip_current_legal_version()',
        'EXECUTE'
    ),
    'clients read the version through consent status, not the helper'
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

select is(
    public.api_current_consent_status() ->> 'required_version',
    current_setting('molip.legal_version'),
    'consent status reports the helper version as required'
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
            current_setting('molip.legal_version'),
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
        current_setting('molip.legal_version'),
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
        current_setting('molip.legal_version'),
        'en',
        true,
        true,
        true
    ) ->> 'consent_version'),
    current_setting('molip.legal_version'),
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

select set_config(
    'request.jwt.claim.sub',
    '88888888-8888-4888-8888-888888888888',
    true
);
set local role authenticated;

select is(
    (public.api_current_consent_status() ->> 'consent_required')::boolean,
    true,
    'an acceptance of the previous pair does not satisfy the current one'
);

select throws_ok(
    $$
        select public.api_require_current_consent()
    $$,
    'P0001',
    'MOLIP_CONSENT_REQUIRED: Current legal documents must be accepted',
    'product access waits for the existing account to acknowledge the revision'
);

select throws_ok(
    $$
        select public.api_record_current_consent(
            '2026-08-02',
            'ko',
            true,
            true,
            true
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: document_version is not current',
    'the previous document pair can no longer be recorded'
);

select is(
    (public.api_record_current_consent(
        current_setting('molip.legal_version'),
        'ko',
        true,
        true,
        true
    ) ->> 'consent_required')::boolean,
    false,
    'the existing account can acknowledge the current pair'
);

reset role;

select is(
    (
        select count(*)
          from public.account_consents
         where user_id = '88888888-8888-4888-8888-888888888888'
    ),
    2::bigint,
    'the previous acceptance stays in the ledger as an audit record'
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
