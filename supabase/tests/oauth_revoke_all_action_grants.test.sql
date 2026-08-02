begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

insert into auth.users(id, email, raw_app_meta_data)
values
    (
        'ca111111-1111-4111-8111-111111111111',
        'revoke-all-primary@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
    ),
    (
        'ca222222-2222-4222-8222-222222222222',
        'revoke-all-secondary@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
    );

create temporary table oauth_revoke_all_fixtures (
    name text primary key,
    value text not null
) on commit drop;

with first_client as (
    select public.api_oauth_register_action_client(
        'Molip revoke-all client one',
        'https://chat.openai.com/aip/g-revoke-all-one/oauth/callback',
        'https://www.molip.app',
        null
    ) as body
), second_client as (
    select public.api_oauth_register_action_client(
        'Molip revoke-all client two',
        'https://chat.openai.com/aip/g-revoke-all-two/oauth/callback',
        'https://www.molip.app',
        null
    ) as body
)
insert into pg_temp.oauth_revoke_all_fixtures(name, value)
select 'client_one', first_client.body ->> 'client_id' from first_client
union all
select 'client_two', second_client.body ->> 'client_id' from second_client;

insert into public.oauth_action_authorizations(
    client_id,
    redirect_uri,
    state,
    scope,
    user_id,
    status
)
values
    (
        (select value from pg_temp.oauth_revoke_all_fixtures where name = 'client_one'),
        'https://chat.openai.com/aip/g-revoke-all-one/oauth/callback',
        'primary-pending',
        'roadmap.write',
        'ca111111-1111-4111-8111-111111111111',
        'pending'
    ),
    (
        (select value from pg_temp.oauth_revoke_all_fixtures where name = 'client_one'),
        'https://chat.openai.com/aip/g-revoke-all-one/oauth/callback',
        'secondary-pending',
        'roadmap.write',
        'ca222222-2222-4222-8222-222222222222',
        'pending'
    );

insert into public.oauth_action_authorizations(
    client_id,
    redirect_uri,
    state,
    scope,
    user_id,
    status,
    authorization_code_hash,
    decided_at,
    code_expires_at,
    consumed_at
)
values
    (
        (select value from pg_temp.oauth_revoke_all_fixtures where name = 'client_two'),
        'https://chat.openai.com/aip/g-revoke-all-two/oauth/callback',
        'primary-approved',
        'roadmap.write',
        'ca111111-1111-4111-8111-111111111111',
        'approved',
        public._molip_oauth_hash('revoke-all-approved-code'),
        clock_timestamp(),
        clock_timestamp() + interval '5 minutes',
        null
    ),
    (
        (select value from pg_temp.oauth_revoke_all_fixtures where name = 'client_two'),
        'https://chat.openai.com/aip/g-revoke-all-two/oauth/callback',
        'primary-consumed',
        'roadmap.write',
        'ca111111-1111-4111-8111-111111111111',
        'consumed',
        public._molip_oauth_hash('revoke-all-consumed-code'),
        clock_timestamp(),
        clock_timestamp() + interval '5 minutes',
        clock_timestamp()
    );

with grants as (
    insert into public.oauth_action_grants(
        user_id,
        client_id,
        revoked_at
    )
    values
        (
            'ca111111-1111-4111-8111-111111111111',
            (select value from pg_temp.oauth_revoke_all_fixtures where name = 'client_one'),
            null
        ),
        (
            'ca111111-1111-4111-8111-111111111111',
            (select value from pg_temp.oauth_revoke_all_fixtures where name = 'client_two'),
            null
        ),
        (
            'ca111111-1111-4111-8111-111111111111',
            (select value from pg_temp.oauth_revoke_all_fixtures where name = 'client_one'),
            clock_timestamp() - interval '1 day'
        ),
        (
            'ca222222-2222-4222-8222-222222222222',
            (select value from pg_temp.oauth_revoke_all_fixtures where name = 'client_one'),
            null
        )
    returning grant_id, user_id
), access_rows as (
    insert into public.oauth_action_access_tokens(token_hash, grant_id, expires_at)
    select
        public._molip_oauth_hash('molip_at_revoke_all_' || grants.grant_id::text),
        grants.grant_id,
        clock_timestamp() + interval '1 hour'
    from grants
    returning grant_id
)
insert into public.oauth_action_refresh_tokens(token_hash, grant_id, expires_at)
select
    public._molip_oauth_hash('molip_rt_revoke_all_' || grants.grant_id::text),
    grants.grant_id,
    clock_timestamp() + interval '30 days'
from grants;

update public.oauth_action_clients as client
   set enabled = false
 where client.client_id = (
     select value from pg_temp.oauth_revoke_all_fixtures where name = 'client_two'
 );

select ok(
    has_function_privilege(
        'authenticated',
        'public.api_oauth_revoke_all_action_grants()',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_oauth_revoke_all_action_grants()',
        'EXECUTE'
    ),
    'only an authenticated session can invoke all-client Action revocation'
);

select set_config('request.jwt.claim.sub', 'ca111111-1111-4111-8111-111111111111', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
    'request.jwt.claims',
    '{"sub":"ca111111-1111-4111-8111-111111111111","role":"authenticated","app_metadata":{"provider":"email","providers":["email"]}}',
    true
);
set local role authenticated;

select throws_ok(
    'select public.api_oauth_revoke_all_action_grants()',
    '42501',
    'MOLIP_FORBIDDEN: A Google-only Molip web session is required',
    'a non-Google session cannot revoke Action grants'
);

reset role;
select set_config(
    'request.jwt.claims',
    '{"sub":"ca111111-1111-4111-8111-111111111111","role":"authenticated","client_id":"action-client-token","app_metadata":{"provider":"google","providers":["google"]}}',
    true
);
set local role authenticated;

select throws_ok(
    'select public.api_oauth_revoke_all_action_grants()',
    '42501',
    'MOLIP_FORBIDDEN: OAuth action tokens are restricted to their action endpoint',
    'an Action bearer token cannot invoke the web-session disconnect RPC'
);

reset role;
select set_config(
    'request.jwt.claims',
    '{"sub":"ca111111-1111-4111-8111-111111111111","role":"authenticated","app_metadata":{"provider":"google","providers":["google"]}}',
    true
);
set local role authenticated;

select is(
    public.api_oauth_revoke_all_action_grants(),
    '{"disconnected":true}'::jsonb,
    'a Google web session can disconnect every client without legal consent'
);

select is(
    public.api_oauth_revoke_all_action_grants(),
    '{"disconnected":true}'::jsonb,
    'all-client disconnect is idempotent'
);

reset role;

select is(
    (
        select count(*)
          from public.oauth_action_grants as grant_row
         where grant_row.user_id = 'ca111111-1111-4111-8111-111111111111'
           and grant_row.revoked_at is null
    ),
    0::bigint,
    'every active grant belonging to the signed-in user is revoked'
);

select is(
    (
        select count(*)
          from public.oauth_action_access_tokens as access_row
          join public.oauth_action_grants as grant_row
            on grant_row.grant_id = access_row.grant_id
         where grant_row.user_id = 'ca111111-1111-4111-8111-111111111111'
    ),
    0::bigint,
    'all access-token hashes belonging to the signed-in user are deleted'
);

select is(
    (
        select count(*)
          from public.oauth_action_refresh_tokens as refresh_row
          join public.oauth_action_grants as grant_row
            on grant_row.grant_id = refresh_row.grant_id
         where grant_row.user_id = 'ca111111-1111-4111-8111-111111111111'
    ),
    0::bigint,
    'all refresh-token hashes belonging to the signed-in user are deleted'
);

select ok(
    not exists (
        select 1
          from public.oauth_action_authorizations as auth_request
         where auth_request.user_id = 'ca111111-1111-4111-8111-111111111111'
           and auth_request.status in ('pending', 'approved')
    )
    and exists (
        select 1
          from public.oauth_action_authorizations as auth_request
         where auth_request.user_id = 'ca111111-1111-4111-8111-111111111111'
           and auth_request.status = 'consumed'
    ),
    'live authorization requests are invalidated while consumed history is retained'
);

select ok(
    exists (
        select 1
          from public.oauth_action_grants as grant_row
          join public.oauth_action_access_tokens as access_row
            on access_row.grant_id = grant_row.grant_id
          join public.oauth_action_refresh_tokens as refresh_row
            on refresh_row.grant_id = grant_row.grant_id
         where grant_row.user_id = 'ca222222-2222-4222-8222-222222222222'
           and grant_row.revoked_at is null
    )
    and exists (
        select 1
          from public.oauth_action_authorizations as auth_request
         where auth_request.user_id = 'ca222222-2222-4222-8222-222222222222'
           and auth_request.status = 'pending'
    ),
    'another user connection, tokens, and pending authorization remain untouched'
);

select * from finish();
rollback;
