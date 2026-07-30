begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

select ok(
    exists (
        select 1
          from pg_catalog.pg_attribute as attribute
         where attribute.attrelid = 'public.profiles'::regclass
           and attribute.attname = 'preferences_initialized'
           and attribute.attnotnull
           and not attribute.attisdropped
    ),
    'profiles record whether explicit preferences have been initialized'
);

insert into auth.users(id, email, raw_user_meta_data)
values
    (
        '77777777-7777-4777-8777-777777777777',
        'google-claim-db-test@example.com',
        '{"provider":"google","full_name":"OAuth User"}'::jsonb
    ),
    (
        '88888888-8888-4888-8888-888888888888',
        'email-metadata-db-test@example.com',
        '{"timezone":"Asia/Tokyo","locale":"ja"}'::jsonb
    );

select results_eq(
    $$
        select timezone, locale, preferences_initialized
          from public.profiles
         where id = '77777777-7777-4777-8777-777777777777'
    $$,
    $$
        values ('UTC'::text, 'ko'::text, false)
    $$,
    'an OAuth-created profile remains claimable instead of treating defaults as choices'
);

select results_eq(
    $$
        select timezone, locale, preferences_initialized
          from public.profiles
         where id = '88888888-8888-4888-8888-888888888888'
    $$,
    $$
        values ('Asia/Tokyo'::text, 'ja'::text, true)
    $$,
    'complete explicit signup metadata initializes preferences immediately'
);

select set_config(
    'request.jwt.claim.sub',
    '77777777-7777-4777-8777-777777777777',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select results_eq(
    $$
        select
            response ->> 'timezone',
            response ->> 'locale',
            (response ->> 'preferences_initialized')::boolean
          from (
              select public.api_claim_profile_preferences(
                  'America/New_York',
                  'en'
              ) as response
          ) as claimed
    $$,
    $$
        values ('America/New_York'::text, 'en'::text, true)
    $$,
    'the first authenticated client atomically claims both preferences'
);

select results_eq(
    $$
        select
            response ->> 'timezone',
            response ->> 'locale'
          from (
              select public.api_claim_profile_preferences(
                  'Asia/Seoul',
                  'ko'
              ) as response
          ) as replayed
    $$,
    $$
        values ('America/New_York'::text, 'en'::text)
    $$,
    'later claims preserve the preferences chosen by the first claimant'
);

select results_eq(
    $$
        select timezone, locale, preferences_initialized
          from public.profiles
         where id = '77777777-7777-4777-8777-777777777777'
    $$,
    $$
        values ('America/New_York'::text, 'en'::text, true)
    $$,
    'the claimed profile remains initialized with one consistent pair'
);

select throws_ok(
    $$
        select public.api_claim_profile_preferences(
            'Invalid/Zone',
            'ja'
        )
    $$,
    '22023',
    'MOLIP_VALIDATION: timezone must be a valid IANA timezone',
    'claim validation remains enforced even after initialization'
);

reset role;

select ok(
    has_function_privilege(
        'authenticated',
        'public.api_claim_profile_preferences(text,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_claim_profile_preferences(text,text)',
        'EXECUTE'
    ),
    'only authenticated clients can claim profile preferences'
);

select * from finish();
rollback;
