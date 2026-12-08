begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

insert into auth.users(id, email, raw_app_meta_data)
values
    (
        'b9111111-1111-4111-8111-111111111111',
        'oauth-broker-primary@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
    ),
    (
        'b9222222-2222-4222-8222-222222222222',
        'oauth-broker-secondary@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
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
values
    (
        'b9111111-1111-4111-8111-111111111111',
        '2026-08-02',
        '2026-08-02',
        'en',
        true,
        true,
        true
    ),
    (
        'b9222222-2222-4222-8222-222222222222',
        '2026-08-02',
        '2026-08-02',
        'en',
        true,
        true,
        true
    );

create temporary table oauth_broker_fixtures (
    name text primary key,
    value text not null
) on commit drop;
grant select, insert, update on pg_temp.oauth_broker_fixtures to authenticated;

with registration as (
    select public.api_oauth_register_action_client(
        'Molip GPT broker pgTAP client',
        'https://chat.openai.com/aip/g-broker-test/oauth/callback',
        'https://www.molip.app',
        'https://www.molip.app/icon-512.png'
    ) as body
)
insert into pg_temp.oauth_broker_fixtures(name, value)
select 'client_id', registration.body ->> 'client_id' from registration
union all
select 'client_secret', registration.body ->> 'client_secret' from registration;

insert into public.oauth_action_endpoint_clients(endpoint, client_id)
select
    'gpt.roadmaps.create',
    value
from pg_temp.oauth_broker_fixtures
where name = 'client_id';

insert into pg_temp.oauth_broker_fixtures(name, value)
values (
    'pkce_verifier',
    'molip-pkce-verifier-0123456789012345678901234567890123456789'
);

insert into pg_temp.oauth_broker_fixtures(name, value)
select
    'pkce_challenge',
    translate(
        rtrim(
            encode(
                public._molip_oauth_hash(
                    (select value from pg_temp.oauth_broker_fixtures where name = 'pkce_verifier')
                ),
                'base64'
            ),
            '='
        ),
        '+/',
        '-_'
    );

select ok(
    has_function_privilege(
        'service_role',
        'public.api_oauth_register_action_client(text,text,text,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'service_role',
        'public.api_oauth_create_authorization_request(text,text,text,text,text,text,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'service_role',
        'public.api_oauth_exchange_authorization_code(text,text,text,text,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'service_role',
        'public.api_oauth_refresh_access_token(text,text,text,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'service_role',
        'public.api_oauth_record_token_attempt(text,text)',
        'EXECUTE'
    )
    and has_function_privilege(
        'service_role',
        'public.api_import_gpt_roadmap_oauth(text,jsonb,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public.api_oauth_exchange_authorization_code(text,text,text,text,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public.api_oauth_refresh_access_token(text,text,text,text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public.api_oauth_record_token_attempt(text,text)',
        'EXECUTE'
    ),
    'client registration, token exchange, refresh, and opaque import are service-role only'
);

select ok(
    has_function_privilege(
        'authenticated',
        'public.api_oauth_authorization_details(uuid)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_oauth_approve_authorization(uuid)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_oauth_deny_authorization(uuid)',
        'EXECUTE'
    )
    and has_function_privilege(
        'authenticated',
        'public.api_oauth_revoke_action_grant(text)',
        'EXECUTE'
    )
    and not has_function_privilege(
        'anon',
        'public.api_oauth_revoke_action_grant(text)',
        'EXECUTE'
    ),
    'only signed-in users can review, decide, and disconnect their OAuth grant'
);

select ok(
    (
        select bool_and(relation.relrowsecurity)
        from pg_catalog.pg_class as relation
        where relation.oid = any(array[
            'public.oauth_action_clients'::regclass,
            'public.oauth_action_authorizations'::regclass,
            'public.oauth_action_grants'::regclass,
            'public.oauth_action_access_tokens'::regclass,
            'public.oauth_action_refresh_tokens'::regclass,
            'public.oauth_action_token_attempts'::regclass
        ])
    )
    and not has_table_privilege(
        'authenticated',
        'public.oauth_action_clients',
        'SELECT'
    )
    and not has_table_privilege(
        'authenticated',
        'public.oauth_action_authorizations',
        'SELECT'
    )
    and not has_table_privilege(
        'authenticated',
        'public.oauth_action_access_tokens',
        'SELECT'
    )
    and has_table_privilege(
        'service_role',
        'public.oauth_action_clients',
        'SELECT,INSERT,UPDATE,DELETE'
    ),
    'all broker state is RLS-protected and hidden from web roles'
);

select ok(
    not has_function_privilege(
        'anon',
        'public._molip_purge_expired_oauth_data()',
        'EXECUTE'
    )
    and not has_function_privilege(
        'authenticated',
        'public._molip_purge_expired_oauth_data()',
        'EXECUTE'
    )
    and not has_function_privilege(
        'service_role',
        'public._molip_purge_expired_oauth_data()',
        'EXECUTE'
    ),
    'the OAuth retention purge is private even from API roles'
);

select is(
    (
        select count(*)::integer
          from cron.job
         where jobname = 'molip-oauth-data-retention'
           and schedule = '37 * * * *'
           and command =
               'select public._molip_purge_expired_oauth_data();'
           and active
    ),
    1,
    'exactly one bounded hourly OAuth retention job is scheduled'
);

select ok(
    pg_catalog.pg_get_functiondef(
        'public.api_oauth_create_authorization_request(text,text,text,text,text,text,text)'::regprocedure
    ) like '%pg_advisory_xact_lock%'
    and pg_catalog.pg_get_functiondef(
        'public.api_oauth_record_token_attempt(text,text)'::regprocedure
    ) like '%pg_advisory_xact_lock%'
    and pg_catalog.pg_get_functiondef(
        'public.api_oauth_exchange_authorization_code(text,text,text,text,text)'::regprocedure
    ) like '%pg_advisory_xact_lock%'
    and pg_catalog.pg_get_functiondef(
        'public.api_oauth_revoke_action_grant(text)'::regprocedure
    ) like '%pg_advisory_xact_lock%'
    and exists (
        select 1
          from pg_catalog.pg_index as index_row
         where index_row.indexrelid =
               'public.oauth_action_grants_one_active_slot_idx'::regclass
           and index_row.indisunique
           and pg_catalog.pg_get_indexdef(index_row.indexrelid) like
               '%(user_id, client_id, slot)%'
           and pg_catalog.pg_get_expr(
               index_row.indpred,
               index_row.indrelid
           ) = '(revoked_at IS NULL)'
    ),
    'rate limits and user-client grant replacement are serialized with one active grant per slot'
);

select throws_ok(
    format(
        $sql$
        select public.api_oauth_create_authorization_request(
            %L,
            'https://evil.example/oauth/callback',
            'code',
            'exact-redirect-state',
            'roadmap.write',
            null,
            null
        )
        $sql$,
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_id')
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed',
    'the authorization endpoint requires the registered redirect URI byte-for-byte'
);

select throws_ok(
    format(
        $sql$
        select public.api_oauth_create_authorization_request(
            %L,
            'https://chat.openai.com/aip/g-broker-test/oauth/callback',
            'code',
            'invalid-scope-state',
            'email',
            null,
            null
        )
        $sql$,
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_id')
    ),
    '22023',
    'MOLIP_OAUTH_INVALID_SCOPE: Requested scope is invalid',
    'the broker accepts only the narrow roadmap.write scope'
);

insert into pg_temp.oauth_broker_fixtures(name, value)
select
    'authorization_id',
    public.api_oauth_create_authorization_request(
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_id'),
        'https://chat.openai.com/aip/g-broker-test/oauth/callback',
        'code',
        'pkce-state-0123456789',
        'roadmap.write',
        (select value from pg_temp.oauth_broker_fixtures where name = 'pkce_challenge'),
        'S256'
    ) ->> 'authorization_id';

select ok(
    (
        select auth_request.expires_at <= auth_request.created_at + interval '10 minutes 1 second'
           and auth_request.expires_at > auth_request.created_at
           and auth_request.status = 'pending'
        from public.oauth_action_authorizations as auth_request
        where auth_request.authorization_id = (
            select value::uuid from pg_temp.oauth_broker_fixtures where name = 'authorization_id'
        )
    ),
    'authorization requests are pending and short-lived'
);

select set_config('request.jwt.claim.sub', 'b9111111-1111-4111-8111-111111111111', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
    'request.jwt.claims',
    jsonb_build_object(
        'sub', 'b9111111-1111-4111-8111-111111111111',
        'role', 'authenticated',
        'app_metadata', jsonb_build_object(
            'provider', 'google',
            'providers', jsonb_build_array('google')
        )
    )::text,
    true
);
set local role authenticated;

select is(
    public.api_oauth_authorization_details(
        (select value::uuid from pg_temp.oauth_broker_fixtures where name = 'authorization_id')
    ) ->> 'scope',
    'roadmap.write',
    'the consent page sees only the registered narrow scope'
);

select is(
    public.api_oauth_authorization_details(
        (select value::uuid from pg_temp.oauth_broker_fixtures where name = 'authorization_id')
    ) #>> '{user,id}',
    'b9111111-1111-4111-8111-111111111111',
    'authorization details bind the currently signed-in Google user'
);

insert into pg_temp.oauth_broker_fixtures(name, value)
select 'authorization_code', approval.body ->> 'code'
from (
    select public.api_oauth_approve_authorization(
        (select value::uuid from pg_temp.oauth_broker_fixtures where name = 'authorization_id')
    ) as body
) as approval;

select throws_ok(
    format(
        'select public.api_oauth_approve_authorization(%L::uuid)',
        (select value from pg_temp.oauth_broker_fixtures where name = 'authorization_id')
    ),
    'P0002',
    'MOLIP_NOT_FOUND: OAuth authorization request',
    'approval is single-use'
);

reset role;

select ok(
    (
        select auth_request.status = 'approved'
           and octet_length(auth_request.authorization_code_hash) = 32
           and auth_request.code_expires_at <= auth_request.decided_at + interval '5 minutes 1 second'
           and auth_request.code_expires_at <= auth_request.expires_at
        from public.oauth_action_authorizations as auth_request
        where auth_request.authorization_id = (
            select value::uuid from pg_temp.oauth_broker_fixtures where name = 'authorization_id'
        )
    ),
    'approval stores only a SHA-256 code hash with a five-minute maximum lifetime'
);

select throws_ok(
    format(
        $sql$
        select public.api_oauth_exchange_authorization_code(
            %L,
            %L,
            %L,
            'https://chat.openai.com/aip/g-broker-test/oauth/callback',
            'wrong-pkce-verifier-012345678901234567890123456789012345'
        )
        $sql$,
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_id'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_secret'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'authorization_code')
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'an incorrect PKCE verifier cannot consume the authorization code'
);

with token_response as (
    select public.api_oauth_exchange_authorization_code(
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_id'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_secret'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'authorization_code'),
        'https://chat.openai.com/aip/g-broker-test/oauth/callback',
        (select value from pg_temp.oauth_broker_fixtures where name = 'pkce_verifier')
    ) as body
)
insert into pg_temp.oauth_broker_fixtures(name, value)
select 'access_token', token_response.body ->> 'access_token' from token_response
union all
select 'refresh_token', token_response.body ->> 'refresh_token' from token_response
union all
select 'token_type', token_response.body ->> 'token_type' from token_response
union all
select 'token_scope', token_response.body ->> 'scope' from token_response
union all
select 'token_expires_in', token_response.body ->> 'expires_in' from token_response;

select throws_ok(
    format(
        $sql$
        select public.api_oauth_exchange_authorization_code(
            %L,
            %L,
            %L,
            'https://chat.openai.com/aip/g-broker-test/oauth/callback',
            %L
        )
        $sql$,
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_id'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_secret'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'authorization_code'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'pkce_verifier')
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'an authorization code cannot be exchanged twice'
);

select ok(
    (select value ~ '^molip_at_[A-Za-z0-9_-]+$' from pg_temp.oauth_broker_fixtures where name = 'access_token')
    and (select value ~ '^molip_rt_[A-Za-z0-9_-]+$' from pg_temp.oauth_broker_fixtures where name = 'refresh_token')
    and (select value = 'Bearer' from pg_temp.oauth_broker_fixtures where name = 'token_type')
    and (select value = 'roadmap.write' from pg_temp.oauth_broker_fixtures where name = 'token_scope')
    and (select value::integer = 3600 from pg_temp.oauth_broker_fixtures where name = 'token_expires_in')
    and (
        select count(*) = 1
        from public.oauth_action_access_tokens as access_row
        where access_row.token_hash = public._molip_oauth_hash(
            (select value from pg_temp.oauth_broker_fixtures where name = 'access_token')
        )
    )
    and (
        select count(*) = 1
        from public.oauth_action_refresh_tokens as refresh_row
        where refresh_row.token_hash = public._molip_oauth_hash(
            (select value from pg_temp.oauth_broker_fixtures where name = 'refresh_token')
        )
    ),
    'token responses are opaque and only their SHA-256 hashes are persisted'
);

select ok(
    not exists (
        select 1
        from public.oauth_action_clients as client
        where strpos(
            row_to_json(client)::text,
            (select value from pg_temp.oauth_broker_fixtures where name = 'client_secret')
        ) > 0
    )
    and not exists (
        select 1
        from public.oauth_action_authorizations as auth_request
        where strpos(
            row_to_json(auth_request)::text,
            (select value from pg_temp.oauth_broker_fixtures where name = 'authorization_code')
        ) > 0
    )
    and not exists (
        select 1
        from public.oauth_action_access_tokens as access_row
        where strpos(
            row_to_json(access_row)::text,
            (select value from pg_temp.oauth_broker_fixtures where name = 'access_token')
        ) > 0
    )
    and not exists (
        select 1
        from public.oauth_action_refresh_tokens as refresh_row
        where strpos(
            row_to_json(refresh_row)::text,
            (select value from pg_temp.oauth_broker_fixtures where name = 'refresh_token')
        ) > 0
    ),
    'raw client secrets, codes, access tokens, and refresh tokens never enter persistent rows'
);

select is(
    public.api_import_gpt_roadmap_oauth(
        (select value from pg_temp.oauth_broker_fixtures where name = 'access_token'),
        '{"project":{"name":"Broker import"},"stages":[{"title":"Plan","tasks":[{"title":"Save automatically"}]}]}'::jsonb,
        'broker-import-0001'
    ) -> 'created',
    '{"stages":1,"tasks":1}'::jsonb,
    'the issued opaque access token performs the atomic roadmap import'
);

update public.oauth_action_clients as client
set enabled = false
where client.client_id = (
    select value from pg_temp.oauth_broker_fixtures where name = 'client_id'
);

select throws_ok(
    format(
        $sql$
        select public.api_import_gpt_roadmap_oauth(
            %L,
            '{"project":{"name":"Disabled"},"stages":[{"title":"Plan","tasks":[{"title":"Task"}]}]}'::jsonb,
            'broker-disabled-client'
        )
        $sql$,
        (select value from pg_temp.oauth_broker_fixtures where name = 'access_token')
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_TOKEN: Access token is invalid or expired',
    'disabling a client invalidates its access tokens without disclosing why'
);

update public.oauth_action_clients as client
set enabled = true
where client.client_id = (
    select value from pg_temp.oauth_broker_fixtures where name = 'client_id'
);

update public.oauth_action_grants as grant_row
set revoked_at = clock_timestamp()
where grant_row.grant_id = (
    select access_row.grant_id
    from public.oauth_action_access_tokens as access_row
    where access_row.token_hash = public._molip_oauth_hash(
        (select value from pg_temp.oauth_broker_fixtures where name = 'access_token')
    )
);

select throws_ok(
    format(
        $sql$
        select public.api_import_gpt_roadmap_oauth(
            %L,
            '{"project":{"name":"Revoked"},"stages":[{"title":"Plan","tasks":[{"title":"Task"}]}]}'::jsonb,
            'broker-revoked-grant'
        )
        $sql$,
        (select value from pg_temp.oauth_broker_fixtures where name = 'access_token')
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_TOKEN: Access token is invalid or expired',
    'a revoked grant immediately invalidates its access token'
);

update public.oauth_action_grants as grant_row
set revoked_at = null
where grant_row.client_id = (
    select value from pg_temp.oauth_broker_fixtures where name = 'client_id'
)
  and grant_row.user_id = 'b9111111-1111-4111-8111-111111111111';

update public.oauth_action_access_tokens as access_row
set expires_at = clock_timestamp() - interval '1 second'
where access_row.token_hash = public._molip_oauth_hash(
    (select value from pg_temp.oauth_broker_fixtures where name = 'access_token')
);

select throws_ok(
    format(
        $sql$
        select public.api_import_gpt_roadmap_oauth(
            %L,
            '{"project":{"name":"Expired"},"stages":[{"title":"Plan","tasks":[{"title":"Task"}]}]}'::jsonb,
            'broker-expired-access'
        )
        $sql$,
        (select value from pg_temp.oauth_broker_fixtures where name = 'access_token')
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_TOKEN: Access token is invalid or expired',
    'an expired access token fails with the same non-disclosing error'
);

update public.oauth_action_access_tokens as access_row
set expires_at = clock_timestamp() + interval '1 hour'
where access_row.token_hash = public._molip_oauth_hash(
    (select value from pg_temp.oauth_broker_fixtures where name = 'access_token')
);

with token_response as (
    select public.api_oauth_refresh_access_token(
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_id'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_secret'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'refresh_token'),
        'roadmap.write'
    ) as body
)
insert into pg_temp.oauth_broker_fixtures(name, value)
select 'rotated_access_token', token_response.body ->> 'access_token' from token_response
union all
select 'rotated_refresh_token', token_response.body ->> 'refresh_token' from token_response;

select ok(
    not exists (
        select 1
        from public.oauth_action_access_tokens as access_row
        where access_row.token_hash = public._molip_oauth_hash(
            (select value from pg_temp.oauth_broker_fixtures where name = 'access_token')
        )
    )
    and exists (
        select 1
        from public.oauth_action_refresh_tokens as refresh_row
        where refresh_row.token_hash = public._molip_oauth_hash(
            (select value from pg_temp.oauth_broker_fixtures where name = 'refresh_token')
        )
          and refresh_row.consumed_at is not null
    )
    and exists (
        select 1
        from public.oauth_action_refresh_tokens as refresh_row
        where refresh_row.token_hash = public._molip_oauth_hash(
            (select value from pg_temp.oauth_broker_fixtures where name = 'rotated_refresh_token')
        )
          and refresh_row.consumed_at is null
    ),
    'refresh rotation consumes the old refresh token and removes the old access token'
);

insert into pg_temp.oauth_broker_fixtures(name, value)
select 'rotated_grant_id', access_row.grant_id::text
  from public.oauth_action_access_tokens as access_row
 where access_row.token_hash = public._molip_oauth_hash(
     (select value from pg_temp.oauth_broker_fixtures where name = 'rotated_access_token')
 );

select is(
    public.api_oauth_refresh_access_token(
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_id'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_secret'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'refresh_token'),
        'roadmap.write'
    ),
    '{"error":"invalid_grant"}'::jsonb,
    'a consumed refresh-token replay commits a family-revocation marker'
);

select ok(
    exists (
        select 1
          from public.oauth_action_grants as grant_row
         where grant_row.grant_id = (
             select value::uuid from pg_temp.oauth_broker_fixtures where name = 'rotated_grant_id'
         )
           and grant_row.revoked_at is not null
    )
    and not exists (
        select 1
          from public.oauth_action_access_tokens as access_row
         where access_row.grant_id = (
             select value::uuid from pg_temp.oauth_broker_fixtures where name = 'rotated_grant_id'
         )
    )
    and not exists (
        select 1
          from public.oauth_action_refresh_tokens as refresh_row
         where refresh_row.grant_id = (
             select value::uuid from pg_temp.oauth_broker_fixtures where name = 'rotated_grant_id'
         )
    ),
    'refresh-token replay revokes the grant and deletes every token hash in the family'
);

select throws_ok(
    format(
        $sql$
        select public.api_import_gpt_roadmap_oauth(
            %L,
            '{"project":{"name":"Blocked replay"},"stages":[{"title":"Plan","tasks":[{"title":"Must reconnect"}]}]}'::jsonb,
            'broker-import-replayed-family'
        )
        $sql$,
        (select value from pg_temp.oauth_broker_fixtures where name = 'rotated_access_token')
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_TOKEN: Access token is invalid or expired',
    'the access token issued by the compromised rotation is unusable after replay detection'
);

-- Expired authorization requests cannot be reviewed.
insert into pg_temp.oauth_broker_fixtures(name, value)
select
    'expired_authorization_id',
    public.api_oauth_create_authorization_request(
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_id'),
        'https://chat.openai.com/aip/g-broker-test/oauth/callback',
        'code',
        'expired-authorization-state',
        'roadmap.write',
        null,
        null
    ) ->> 'authorization_id';

update public.oauth_action_authorizations as auth_request
set expires_at = clock_timestamp() - interval '1 second'
where auth_request.authorization_id = (
    select value::uuid from pg_temp.oauth_broker_fixtures where name = 'expired_authorization_id'
);

select set_config('request.jwt.claim.sub', 'b9111111-1111-4111-8111-111111111111', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
    'request.jwt.claims',
    '{"sub":"b9111111-1111-4111-8111-111111111111","role":"authenticated","app_metadata":{"provider":"google","providers":["google"]}}',
    true
);
set local role authenticated;

select throws_ok(
    format(
        'select public.api_oauth_authorization_details(%L::uuid)',
        (select value from pg_temp.oauth_broker_fixtures where name = 'expired_authorization_id')
    ),
    'P0002',
    'MOLIP_NOT_FOUND: OAuth authorization request',
    'an expired authorization request cannot reach the consent page'
);

reset role;

-- A dedicated client exercises user-controlled disconnect without disturbing
-- the main refresh-token fixture above.
with registration as (
    select public.api_oauth_register_action_client(
        'Molip disconnect pgTAP client',
        'https://chat.openai.com/aip/g-disconnect-test/oauth/callback',
        'https://www.molip.app',
        null
    ) as body
)
insert into pg_temp.oauth_broker_fixtures(name, value)
select 'disconnect_client_id', registration.body ->> 'client_id' from registration
union all
select 'disconnect_client_secret', registration.body ->> 'client_secret' from registration;

insert into pg_temp.oauth_broker_fixtures(name, value)
select
    'disconnect_pending_authorization_id',
    public.api_oauth_create_authorization_request(
        (select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id'),
        'https://chat.openai.com/aip/g-disconnect-test/oauth/callback',
        'code',
        'disconnect-pending-state',
        'roadmap.write',
        null,
        null
    ) ->> 'authorization_id'
union all
select
    'disconnect_approved_authorization_id',
    public.api_oauth_create_authorization_request(
        (select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id'),
        'https://chat.openai.com/aip/g-disconnect-test/oauth/callback',
        'code',
        'disconnect-approved-state',
        'roadmap.write',
        null,
        null
    ) ->> 'authorization_id';

select set_config('request.jwt.claim.sub', 'b9111111-1111-4111-8111-111111111111', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
    'request.jwt.claims',
    '{"sub":"b9111111-1111-4111-8111-111111111111","role":"authenticated","app_metadata":{"provider":"google","providers":["google"]}}',
    true
);
set local role authenticated;

select is(
    public.api_oauth_authorization_details(
        (select value::uuid from pg_temp.oauth_broker_fixtures where name = 'disconnect_pending_authorization_id')
    ) #>> '{user,id}',
    'b9111111-1111-4111-8111-111111111111',
    'review binds a still-pending authorization request to the signed-in user'
);

select public.api_oauth_authorization_details(
    (select value::uuid from pg_temp.oauth_broker_fixtures where name = 'disconnect_approved_authorization_id')
);

insert into pg_temp.oauth_broker_fixtures(name, value)
select 'disconnect_authorization_code', approval.body ->> 'code'
from (
    select public.api_oauth_approve_authorization(
        (select value::uuid from pg_temp.oauth_broker_fixtures where name = 'disconnect_approved_authorization_id')
    ) as body
) as approval;

reset role;

with grants as (
    insert into public.oauth_action_grants(user_id, client_id)
    values
        (
            'b9111111-1111-4111-8111-111111111111',
            (select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id')
        ),
        (
            'b9222222-2222-4222-8222-222222222222',
            (select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id')
        )
    returning grant_id, user_id
), access_rows as (
    insert into public.oauth_action_access_tokens(token_hash, grant_id, expires_at)
    select
        public._molip_oauth_hash('molip_at_disconnect_' || grants.user_id::text),
        grants.grant_id,
        clock_timestamp() + interval '1 hour'
    from grants
    returning grant_id
)
insert into public.oauth_action_refresh_tokens(token_hash, grant_id, expires_at)
select
    public._molip_oauth_hash('molip_rt_disconnect_' || grants.user_id::text),
    grants.grant_id,
    clock_timestamp() + interval '30 days'
from grants;

select set_config('request.jwt.claim.sub', 'b9111111-1111-4111-8111-111111111111', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
    'request.jwt.claims',
    '{"sub":"b9111111-1111-4111-8111-111111111111","role":"authenticated","app_metadata":{"provider":"google","providers":["google"]}}',
    true
);
set local role authenticated;

select is(
    public.api_oauth_revoke_action_grant(
        (select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id')
    ),
    '{"disconnected":true}'::jsonb,
    'disconnect revokes the signed-in user connection'
);

reset role;

select throws_ok(
    format(
        $sql$
        select public.api_oauth_exchange_authorization_code(
            %L,
            %L,
            %L,
            'https://chat.openai.com/aip/g-disconnect-test/oauth/callback',
            null
        )
        $sql$,
        (select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_secret'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_authorization_code')
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'disconnect cancels an approved but unexchanged authorization code'
);

select ok(
    not exists (
        select 1
          from public.oauth_action_authorizations as auth_request
         where auth_request.user_id = 'b9111111-1111-4111-8111-111111111111'
           and auth_request.client_id = (
               select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id'
           )
           and auth_request.status in ('pending', 'approved')
    ),
    'disconnect removes the user-bound pending and approved authorization requests'
);

update public.oauth_action_clients as client
set enabled = false
where client.client_id = (
    select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id'
);

select set_config('request.jwt.claim.sub', 'b9111111-1111-4111-8111-111111111111', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
    'request.jwt.claims',
    '{"sub":"b9111111-1111-4111-8111-111111111111","role":"authenticated","app_metadata":{"provider":"google","providers":["google"]}}',
    true
);
set local role authenticated;

select is(
    public.api_oauth_revoke_action_grant('unknown-client-does-not-exist'),
    '{"disconnected":true}'::jsonb,
    'disconnect does not reveal whether an unknown client exists'
);

select is(
    public.api_oauth_revoke_action_grant(
        (select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id')
    ),
    '{"disconnected":true}'::jsonb,
    'disconnect remains idempotent after the client is disabled'
);

reset role;

select ok(
    exists (
        select 1
        from public.oauth_action_grants as grant_row
        where grant_row.user_id = 'b9111111-1111-4111-8111-111111111111'
          and grant_row.client_id = (
              select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id'
          )
          and grant_row.revoked_at is not null
    ),
    'disconnect marks only the signed-in user grant revoked'
);

select ok(
    not exists (
        select 1
        from public.oauth_action_access_tokens as access_row
        join public.oauth_action_grants as grant_row on grant_row.grant_id = access_row.grant_id
        where grant_row.user_id = 'b9111111-1111-4111-8111-111111111111'
          and grant_row.client_id = (
              select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id'
          )
    ),
    'disconnect deletes the signed-in user access-token hashes'
);

select ok(
    not exists (
        select 1
        from public.oauth_action_refresh_tokens as refresh_row
        join public.oauth_action_grants as grant_row on grant_row.grant_id = refresh_row.grant_id
        where grant_row.user_id = 'b9111111-1111-4111-8111-111111111111'
          and grant_row.client_id = (
              select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id'
          )
    ),
    'disconnect deletes the signed-in user refresh-token hashes'
);

select ok(
    exists (
        select 1
        from public.oauth_action_grants as grant_row
        join public.oauth_action_access_tokens as access_row on access_row.grant_id = grant_row.grant_id
        join public.oauth_action_refresh_tokens as refresh_row on refresh_row.grant_id = grant_row.grant_id
        where grant_row.user_id = 'b9222222-2222-4222-8222-222222222222'
          and grant_row.client_id = (
              select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id'
          )
          and grant_row.revoked_at is null
    ),
    'disconnect leaves another user grant and token hashes untouched'
);

insert into public.oauth_action_refresh_tokens(
    token_hash,
    grant_id,
    expires_at,
    consumed_at
)
select
    public._molip_oauth_hash('molip_rt_active_consumed_replay_marker'),
    grant_row.grant_id,
    grant_row.expires_at,
    clock_timestamp()
  from public.oauth_action_grants as grant_row
 where grant_row.user_id = 'b9222222-2222-4222-8222-222222222222'
   and grant_row.client_id = (
       select value from pg_temp.oauth_broker_fixtures where name = 'disconnect_client_id'
   )
   and grant_row.revoked_at is null;

select lives_ok(
    $rate$
    do $block$
    begin
        for attempt in 1..60 loop
            perform public.api_oauth_record_token_attempt(
                'unknown-token-rate-client',
                'invalid-client-secret-value'
            );
        end loop;
    end
    $block$
    $rate$,
    'sixty unknown or invalid client attempts share the invalid bucket'
);

select throws_ok(
    $$
    select public.api_oauth_record_token_attempt(
        'another-unknown-token-rate-client',
        'another-invalid-secret-value'
    )
    $$,
    'P0001',
    'MOLIP_OAUTH_RATE_LIMIT: Too many token requests',
    'the sixty-first invalid client request is rate-limited'
);

select lives_ok(
    $rate$
    do $block$
    begin
        for attempt in 1..30 loop
            perform public.api_oauth_record_token_attempt(
                (select value from pg_temp.oauth_broker_fixtures where name = 'client_id'),
                (select value from pg_temp.oauth_broker_fixtures where name = 'client_secret')
            );
        end loop;
    end
    $block$
    $rate$,
    'an exhausted invalid bucket cannot consume a valid client allowance'
);

select throws_ok(
    format(
        'select public.api_oauth_record_token_attempt(%L, %L)',
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_id'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_secret')
    ),
    'P0001',
    'MOLIP_OAUTH_RATE_LIMIT: Too many token requests',
    'the thirty-first authenticated request for one client is rate-limited'
);

with registration as (
    select public.api_oauth_register_action_client(
        'Molip authorization rate pgTAP client',
        'https://chat.openai.com/aip/g-rate-test/oauth/callback',
        'https://www.molip.app',
        null
    ) as body
)
insert into pg_temp.oauth_broker_fixtures(name, value)
select 'rate_client_id', registration.body ->> 'client_id' from registration;

select lives_ok(
    $rate$
    do $block$
    begin
        for attempt in 1..100 loop
            perform public.api_oauth_create_authorization_request(
                (select value from pg_temp.oauth_broker_fixtures where name = 'rate_client_id'),
                'https://chat.openai.com/aip/g-rate-test/oauth/callback',
                'code',
                'rate-state-' || attempt::text,
                'roadmap.write',
                null,
                null
            );
        end loop;
    end
    $block$
    $rate$,
    'one hundred unclaimed authorization requests fit in the bounded client queue'
);

insert into pg_temp.oauth_broker_fixtures(name, value)
select
    'replacement_authorization_id',
    public.api_oauth_create_authorization_request(
            (select value from pg_temp.oauth_broker_fixtures where name = 'rate_client_id'),
            'https://chat.openai.com/aip/g-rate-test/oauth/callback',
            'code',
            'rate-state-replacement',
            'roadmap.write',
            null,
            null
        ) ->> 'authorization_id';

select ok(
    (
        select count(*) = 100
          from public.oauth_action_authorizations as auth_request
         where auth_request.client_id = (
             select value from pg_temp.oauth_broker_fixtures where name = 'rate_client_id'
         )
           and auth_request.status = 'pending'
           and auth_request.user_id is null
    )
    and exists (
        select 1
          from public.oauth_action_authorizations as auth_request
         where auth_request.authorization_id = (
             select value::uuid from pg_temp.oauth_broker_fixtures
              where name = 'replacement_authorization_id'
         )
    )
    and not exists (
        select 1
          from public.oauth_action_authorizations as auth_request
         where auth_request.client_id = (
             select value from pg_temp.oauth_broker_fixtures where name = 'rate_client_id'
         )
           and auth_request.state = 'rate-state-1'
    ),
    'the next anonymous request replaces the oldest unclaimed row instead of locking out the client'
);

-- Once a signed-in user opens a request, anonymous queue churn cannot evict it.
update public.oauth_action_authorizations as auth_request
set user_id = 'b9111111-1111-4111-8111-111111111111'
where auth_request.authorization_id = (
    select value::uuid from pg_temp.oauth_broker_fixtures
    where name = 'replacement_authorization_id'
);

select lives_ok(
    format(
        $sql$
        select public.api_oauth_create_authorization_request(
            %L,
            'https://chat.openai.com/aip/g-rate-test/oauth/callback',
            'code',
            'rate-state-after-claim',
            'roadmap.write',
            null,
            null
        )
        $sql$,
        (select value from pg_temp.oauth_broker_fixtures where name = 'rate_client_id')
    ),
    'anonymous queue churn remains available after a request is claimed'
);

select ok(
    exists (
        select 1
          from public.oauth_action_authorizations as auth_request
         where auth_request.authorization_id = (
             select value::uuid from pg_temp.oauth_broker_fixtures
              where name = 'replacement_authorization_id'
         )
           and auth_request.user_id = 'b9111111-1111-4111-8111-111111111111'
    )
    and (
        select count(*) = 101
          from public.oauth_action_authorizations as auth_request
         where auth_request.client_id = (
             select value from pg_temp.oauth_broker_fixtures where name = 'rate_client_id'
         )
    ),
    'the bounded queue never evicts a request already claimed by a user'
);

-- Keep subsequent tests independent from this dedicated flood fixture.
delete from public.oauth_action_authorizations as auth_request
where auth_request.client_id = (
    select value from pg_temp.oauth_broker_fixtures where name = 'rate_client_id'
);

-- Signed-in claim quotas are keyed to the authenticated database identity,
-- not to caller-supplied or proxy network headers. Page refreshes of the same
-- claimed request remain idempotent.
with claimed_requests as (
    insert into public.oauth_action_authorizations(
        client_id,
        redirect_uri,
        state,
        scope,
        user_id
    )
    select
        (select value from pg_temp.oauth_broker_fixtures where name = 'rate_client_id'),
        'https://chat.openai.com/aip/g-rate-test/oauth/callback',
        'user-rate-history-' || attempt::text,
        'roadmap.write',
        'b9222222-2222-4222-8222-222222222222'::uuid
    from generate_series(1, 10) as attempt
    returning authorization_id
)
select count(*) from claimed_requests;

insert into pg_temp.oauth_broker_fixtures(name, value)
select
    'user_rate_unclaimed_id',
    public.api_oauth_create_authorization_request(
        (select value from pg_temp.oauth_broker_fixtures where name = 'rate_client_id'),
        'https://chat.openai.com/aip/g-rate-test/oauth/callback',
        'code',
        'user-rate-unclaimed',
        'roadmap.write',
        null,
        null
    ) ->> 'authorization_id';

insert into pg_temp.oauth_broker_fixtures(name, value)
select 'user_rate_claimed_id', authorization_id::text
  from public.oauth_action_authorizations
 where client_id = (
     select value from pg_temp.oauth_broker_fixtures where name = 'rate_client_id'
 )
   and user_id = 'b9222222-2222-4222-8222-222222222222'::uuid
 limit 1;

select set_config('request.jwt.claim.sub', 'b9222222-2222-4222-8222-222222222222', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
    'request.jwt.claims',
    '{"sub":"b9222222-2222-4222-8222-222222222222","role":"authenticated","app_metadata":{"provider":"google","providers":["google"]}}',
    true
);
set local role authenticated;

select throws_ok(
    format(
        'select public.api_oauth_authorization_details(%L::uuid)',
        (select value from pg_temp.oauth_broker_fixtures where name = 'user_rate_unclaimed_id')
    ),
    'P0001',
    'MOLIP_OAUTH_AUTHORIZATION_RATE_LIMIT: Too many authorization requests',
    'the eleventh first claim for one signed-in user and client is rate-limited'
);

select lives_ok(
    format(
        'select public.api_oauth_authorization_details(%L::uuid)',
        (select value from pg_temp.oauth_broker_fixtures where name = 'user_rate_claimed_id')
    ),
    'refreshing an already claimed request does not consume another allowance'
);

select throws_ok(
    format(
        'select public.api_oauth_approve_authorization(%L::uuid)',
        (select value from pg_temp.oauth_broker_fixtures where name = 'user_rate_unclaimed_id')
    ),
    'P0001',
    'MOLIP_OAUTH_AUTHORIZATION_RATE_LIMIT: Too many authorization requests',
    'direct approval cannot bypass the first-claim quota'
);

select throws_ok(
    format(
        'select public.api_oauth_deny_authorization(%L::uuid)',
        (select value from pg_temp.oauth_broker_fixtures where name = 'user_rate_unclaimed_id')
    ),
    'P0001',
    'MOLIP_OAUTH_AUTHORIZATION_RATE_LIMIT: Too many authorization requests',
    'direct denial cannot bypass the first-claim quota'
);

-- The broker tables are RPC-only: `authenticated` holds no SELECT grant, so the
-- state check below reads them outside that role, as the other blocks do.
reset role;

select ok(
    exists (
        select 1
          from public.oauth_action_authorizations as auth_request
         where auth_request.authorization_id = (
             select value::uuid from pg_temp.oauth_broker_fixtures
              where name = 'user_rate_unclaimed_id'
         )
           and auth_request.user_id is null
           and auth_request.status = 'pending'
    ),
    'a rate-limited direct decision leaves the request unclaimed and pending'
);

-- PKCE is supported when ChatGPT sends it, but the confidential-client flow
-- remains compatible with builders that authenticate only with the client
-- secret and omit PKCE.
insert into pg_temp.oauth_broker_fixtures(name, value)
select
    'no_pkce_authorization_id',
    public.api_oauth_create_authorization_request(
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_id'),
        'https://chat.openai.com/aip/g-broker-test/oauth/callback',
        'code',
        'no-pkce-state-0123456789',
        'roadmap.write',
        null,
        null
    ) ->> 'authorization_id';

select set_config('request.jwt.claim.sub', 'b9111111-1111-4111-8111-111111111111', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
    'request.jwt.claims',
    '{"sub":"b9111111-1111-4111-8111-111111111111","role":"authenticated","app_metadata":{"provider":"google","providers":["google"]}}',
    true
);
set local role authenticated;

insert into pg_temp.oauth_broker_fixtures(name, value)
select 'no_pkce_code', approval.body ->> 'code'
from (
    select public.api_oauth_approve_authorization(
        (select value::uuid from pg_temp.oauth_broker_fixtures where name = 'no_pkce_authorization_id')
    ) as body
) as approval;

reset role;

select is(
    public.api_oauth_exchange_authorization_code(
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_id'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_secret'),
        (select value from pg_temp.oauth_broker_fixtures where name = 'no_pkce_code'),
        'https://chat.openai.com/aip/g-broker-test/oauth/callback',
        null
    ) ->> 'scope',
    'roadmap.write',
    'a confidential client can exchange a valid code when PKCE was omitted'
);

with expired_grant as (
    insert into public.oauth_action_grants(
        user_id,
        client_id,
        expires_at
    ) values (
        'b9222222-2222-4222-8222-222222222222',
        (select value from pg_temp.oauth_broker_fixtures where name = 'client_id'),
        clock_timestamp() - interval '1 minute'
    ) returning grant_id
), access_token as (
    insert into public.oauth_action_access_tokens(
        token_hash,
        grant_id,
        expires_at
    )
    select
        public._molip_oauth_hash('molip_at_expired_retention_fixture'),
        expired_grant.grant_id,
        clock_timestamp() - interval '1 minute'
    from expired_grant
), refresh_token as (
    insert into public.oauth_action_refresh_tokens(
        token_hash,
        grant_id,
        expires_at,
        consumed_at
    )
    select
        public._molip_oauth_hash('molip_rt_consumed_retention_fixture'),
        expired_grant.grant_id,
        clock_timestamp() - interval '1 minute',
        clock_timestamp() - interval '1 minute'
    from expired_grant
)
select is(
    (select count(*)::integer from expired_grant),
    1,
    'an expired grant and its token-hash fixtures are created for retention testing'
);

insert into public.oauth_action_authorizations(
    client_id,
    redirect_uri,
    state,
    scope,
    expires_at
) values (
    (select value from pg_temp.oauth_broker_fixtures where name = 'client_id'),
    'https://chat.openai.com/aip/g-broker-test/oauth/callback',
    'expired-retention-state',
    'roadmap.write',
    clock_timestamp() - interval '1 minute'
);

insert into public.oauth_action_token_attempts(client_id_hash, attempted_at)
values (
    public._molip_oauth_hash('expired-retention-attempt'),
    clock_timestamp() - interval '2 hours'
);

select ok(
    (
        with purge as (
            select public._molip_purge_expired_oauth_data() as body
        )
        select
            (body ->> 'access_tokens')::integer >= 1
            and (body ->> 'refresh_tokens')::integer >= 1
            and (body ->> 'grants')::integer >= 1
            and (body ->> 'authorizations')::integer >= 1
            and (body ->> 'token_attempts')::integer >= 1
        from purge
    ),
    'the retention job purges expired and revoked broker state in bounded batches'
);

select ok(
    not exists (
        select 1 from public.oauth_action_grants as grant_row
         where grant_row.expires_at <= clock_timestamp()
            or grant_row.revoked_at is not null
    )
    and not exists (
        select 1 from public.oauth_action_access_tokens as access_row
         where access_row.expires_at <= clock_timestamp()
    )
    and not exists (
        select 1 from public.oauth_action_refresh_tokens as refresh_row
         where refresh_row.expires_at <= clock_timestamp()
    )
    and exists (
        select 1 from public.oauth_action_refresh_tokens as refresh_row
         where refresh_row.token_hash = public._molip_oauth_hash(
             'molip_rt_active_consumed_replay_marker'
         )
           and refresh_row.consumed_at is not null
    )
    and not exists (
        select 1 from public.oauth_action_authorizations as authorization_row
         where authorization_row.expires_at <= clock_timestamp()
    )
    and not exists (
        select 1 from public.oauth_action_token_attempts as attempt
         where attempt.attempted_at <= clock_timestamp() - interval '1 hour'
    ),
    'expired records are purged while active-family consumed hashes remain for replay detection'
);

select * from finish();
rollback;
