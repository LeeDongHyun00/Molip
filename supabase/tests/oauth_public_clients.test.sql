-- Public OAuth clients for the MCP endpoint (#53 M1): client ID metadata
-- document clients, several clients per MCP endpoint, PKCE-only token
-- functions, per-credential token buckets, the five-grant cap per user and
-- public client, and the save-time Google-only account check.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

insert into auth.users(id, email, raw_app_meta_data)
values
    (
        'ba111111-1111-4111-8111-111111111111',
        'oauth-public-flow@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
    ),
    (
        'ba222222-2222-4222-8222-222222222222',
        'oauth-public-cap@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
    ),
    (
        'ba333333-3333-4333-8333-333333333333',
        'oauth-public-confidential@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
    ),
    (
        'ba444444-4444-4444-8444-444444444444',
        'oauth-public-account@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
    ),
    (
        'ba555555-5555-4555-8555-555555555555',
        'oauth-public-legal@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
    );

-- Consent to the 2026-08-02 documents. Once the held-back legal migration
-- lands, its helper names the current version; consent to that one as well,
-- so the legal-helper steps at the end become no-ops instead of failures.
do $consents$
declare
    v_versions text[] := array['2026-08-02'];
begin
    if pg_catalog.to_regprocedure('public._molip_current_legal_version()') is not null then
        execute 'select array[''2026-08-02'', public._molip_current_legal_version()]'
           into v_versions;
    end if;
    insert into public.account_consents(
        user_id,
        terms_version,
        privacy_version,
        locale,
        age_confirmed_14_plus,
        terms_accepted,
        privacy_acknowledged
    )
    select users.id, versions.version, versions.version, 'en', true, true, true
      from auth.users as users
     cross join (select distinct pg_catalog.unnest(v_versions) as version) as versions
     where users.id in (
         'ba111111-1111-4111-8111-111111111111',
         'ba222222-2222-4222-8222-222222222222',
         'ba333333-3333-4333-8333-333333333333',
         'ba444444-4444-4444-8444-444444444444',
         'ba555555-5555-4555-8555-555555555555'
     );
end
$consents$;

create temporary table public_client_fixtures (
    name text primary key,
    value text not null
) on commit drop;
grant select, insert, update on pg_temp.public_client_fixtures to authenticated;

create function pg_temp.fixture(fixture_name text)
returns text
language sql
stable
as $$
    select fixture.value
      from pg_temp.public_client_fixtures as fixture
     where fixture.name = fixture_name
$$;

create function pg_temp.remember(fixture_name text, fixture_value text)
returns text
language sql
as $$
    insert into pg_temp.public_client_fixtures(name, value)
    values (fixture_name, fixture_value)
    on conflict (name) do update set value = excluded.value
    returning value
$$;

-- S256 challenge of the verifier every flow below uses.
create function pg_temp.challenge(verifier text)
returns text
language sql
immutable
as $$
    select translate(
        rtrim(encode(public._molip_oauth_hash(verifier), 'base64'), '='),
        '+/',
        '-_'
    )
$$;

create function pg_temp.open_request(client_id text, redirect_uri text, state text)
returns uuid
language sql
as $$
    select (
        public.api_oauth_create_authorization_request(
            open_request.client_id,
            open_request.redirect_uri,
            'code',
            open_request.state,
            'roadmap.write',
            pg_temp.challenge('molip-public-pkce-verifier-0123456789012345678901234567890123'),
            'S256'
        ) ->> 'authorization_id'
    )::uuid
$$;

-- Reviews and approves a request with the web claims the other OAuth tests
-- use, under the authenticated role.
create function pg_temp.approve(approver uuid, authorization_id uuid)
returns jsonb
language plpgsql
as $$
declare
    v_body jsonb;
begin
    perform set_config('request.jwt.claim.sub', approver::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'sub', approver,
            'role', 'authenticated',
            'app_metadata', jsonb_build_object(
                'provider', 'google',
                'providers', jsonb_build_array('google')
            )
        )::text,
        true
    );
    perform set_config('role', 'authenticated', true);
    perform public.api_oauth_authorization_details(approve.authorization_id);
    v_body := public.api_oauth_approve_authorization(approve.authorization_id);
    perform set_config('role', 'none', true);
    return v_body;
end;
$$;

-- Request, approval and public code exchange for one connection.
create function pg_temp.connect(owner uuid, client_id text, redirect_uri text)
returns jsonb
language plpgsql
as $$
declare
    v_code text;
begin
    v_code := pg_temp.approve(
        connect.owner,
        pg_temp.open_request(connect.client_id, connect.redirect_uri, 'connect-state')
    ) ->> 'code';
    return public.api_oauth_exchange_public_authorization_code(
        connect.client_id,
        v_code,
        connect.redirect_uri,
        'molip-public-pkce-verifier-0123456789012345678901234567890123'
    );
end;
$$;

-- Request, approval and secret-based exchange for the confidential MCP client.
create function pg_temp.connect_confidential(owner uuid, state text)
returns jsonb
language plpgsql
as $$
declare
    v_code text;
begin
    v_code := pg_temp.approve(
        connect_confidential.owner,
        pg_temp.open_request(
            pg_temp.fixture('confidential_client_id'),
            'https://chatgpt.com/connector_platform_oauth_redirect',
            connect_confidential.state
        )
    ) ->> 'code';
    return public.api_oauth_exchange_authorization_code(
        pg_temp.fixture('confidential_client_id'),
        pg_temp.fixture('confidential_client_secret'),
        v_code,
        'https://chatgpt.com/connector_platform_oauth_redirect',
        'molip-public-pkce-verifier-0123456789012345678901234567890123'
    );
end;
$$;

create function pg_temp.roadmap(project_name text)
returns jsonb
language sql
immutable
as $$
    select jsonb_build_object(
        'project', jsonb_build_object('name', project_name),
        'stages', jsonb_build_array(
            jsonb_build_object(
                'title', 'Plan',
                'tasks', jsonb_build_array(jsonb_build_object('title', 'First step'))
            )
        )
    )
$$;

-- The client named by the claim the last MCP save built.
create function pg_temp.claim_client()
returns text
language sql
stable
as $$
    select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'client_id'
$$;

create function pg_temp.grant_of(access_token text)
returns uuid
language sql
stable
as $$
    select access_row.grant_id
      from public.oauth_action_access_tokens as access_row
     where access_row.token_hash = public._molip_oauth_hash(access_token)
$$;

create function pg_temp.bucket_size(bucket text)
returns integer
language sql
stable
as $$
    select count(*)::integer
      from public.oauth_action_token_attempts as attempt
     where attempt.client_id_hash = public._molip_oauth_hash(bucket)
$$;

create function pg_temp.outcome(statement text)
returns text
language plpgsql
as $$
begin
    execute statement;
    return 'ok';
exception when others then
    return sqlstate || ' ' || sqlerrm;
end;
$$;

create function pg_temp.upsert_outcome(
    client_id text,
    vendor text,
    redirect_uris text[],
    max_age_seconds integer
)
returns text
language plpgsql
as $$
begin
    perform public.api_oauth_upsert_metadata_client(
        upsert_outcome.client_id,
        upsert_outcome.vendor,
        upsert_outcome.redirect_uris,
        upsert_outcome.max_age_seconds
    );
    return 'ok';
exception when others then
    return sqlstate || ' ' || sqlerrm;
end;
$$;

create function pg_temp.attempt_outcome(client_id text, grant_type text, credential text)
returns text
language plpgsql
as $$
begin
    perform public.api_oauth_record_public_token_attempt(
        attempt_outcome.client_id,
        attempt_outcome.grant_type,
        attempt_outcome.credential
    );
    return 'ok';
exception when others then
    return sqlstate || ' ' || sqlerrm;
end;
$$;

-- Applies one raw_app_meta_data shape to the stored account and to the web
-- session claims, and reports what each account rule decides.
create function pg_temp.account_rules(metadata jsonb)
returns text
language plpgsql
as $$
declare
    v_web boolean;
begin
    update auth.users
       set raw_app_meta_data = metadata
     where id = 'ba444444-4444-4444-8444-444444444444';
    perform set_config('request.jwt.claim.sub', 'ba444444-4444-4444-8444-444444444444', true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform set_config(
        'request.jwt.claims',
        jsonb_build_object(
            'sub', 'ba444444-4444-4444-8444-444444444444',
            'role', 'authenticated',
            'app_metadata', metadata
        )::text,
        true
    );
    begin
        perform public._molip_require_google_web_user();
        v_web := true;
    exception when insufficient_privilege then
        v_web := false;
    end;
    return format(
        'web=%s stored=%s',
        v_web,
        public._molip_oauth_account_allowed('ba444444-4444-4444-8444-444444444444')
    );
end;
$$;

-- ---------------------------------------------------------------------------
-- Dark deploy and schema
-- ---------------------------------------------------------------------------

select is(
    (select count(*)::integer from public.oauth_action_client_redirect_uris),
    0,
    'the migration ships no redirect rows'
);

select is(
    (
        select count(*)::integer
          from public.oauth_action_clients as client
         where client.registration <> 'manual'
            or client.client_type <> 'confidential'
            or client.vendor is not null
            or client.metadata_expires_at is not null
    ),
    0,
    'the migration ships no metadata clients and leaves existing clients manual and confidential'
);

select is(
    (
        select array_agg(
            format(
                '%s.%s %s %s',
                columns.table_name,
                columns.column_name,
                columns.is_nullable,
                coalesce(columns.column_default::text, '-')
            )
            order by columns.table_name, columns.column_name
        )
          from information_schema.columns as columns
         where columns.table_schema = 'public'
           and (
               (
                   columns.table_name = 'oauth_action_clients'
                   and columns.column_name in (
                       'client_secret_hash',
                       'redirect_uri',
                       'client_type',
                       'registration',
                       'vendor',
                       'metadata_expires_at'
                   )
               )
               or columns.table_name = 'oauth_action_client_redirect_uris'
               or (
                   columns.table_name = 'oauth_action_endpoint_clients'
                   and columns.column_name = 'endpoint'
               )
               or (
                   columns.table_name = 'oauth_action_grants'
                   and columns.column_name = 'slot'
               )
           )
    ),
    array[
        'oauth_action_client_redirect_uris.client_id NO -',
        'oauth_action_client_redirect_uris.created_at NO clock_timestamp()',
        'oauth_action_client_redirect_uris.redirect_uri NO -',
        'oauth_action_clients.client_secret_hash YES -',
        'oauth_action_clients.client_type NO ''confidential''::text',
        'oauth_action_clients.metadata_expires_at YES -',
        'oauth_action_clients.redirect_uri YES -',
        'oauth_action_clients.registration NO ''manual''::text',
        'oauth_action_clients.vendor YES -',
        'oauth_action_endpoint_clients.endpoint NO -',
        'oauth_action_grants.slot NO 0'
    ]::text[],
    'new client columns default to a manual confidential client and grants default to slot 0'
);

do $register$
declare
    v_body jsonb;
begin
    v_body := public.api_oauth_register_action_client(
        'Molip MCP pgTAP confidential client',
        'https://chatgpt.com/connector_platform_oauth_redirect',
        'https://www.molip.app',
        null
    );
    perform pg_temp.remember('confidential_client_id', v_body ->> 'client_id');
    perform pg_temp.remember('confidential_client_secret', v_body ->> 'client_secret');
end
$register$;

insert into public.oauth_action_endpoint_clients(endpoint, client_id)
values ('mcp.roadmaps.create', pg_temp.fixture('confidential_client_id'));

select ok(
    (
        select client.client_type = 'confidential'
           and client.registration = 'manual'
           and client.vendor is null
           and client.metadata_expires_at is null
           and octet_length(client.client_secret_hash) = 32
           and client.redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect'
          from public.oauth_action_clients as client
         where client.client_id = pg_temp.fixture('confidential_client_id')
    ),
    'a client registered the existing way is a manual confidential client'
);

select throws_ok(
    $$
    insert into public.oauth_action_clients(client_id, client_name, redirect_uri)
    values ('molip-shape-without-secret', 'Shape test', 'https://example.com/oauth/callback')
    $$,
    '23514',
    'new row for relation "oauth_action_clients" violates check constraint "oauth_action_clients_registration_shape"',
    'a manual client needs a secret hash'
);

select throws_ok(
    $$
    insert into public.oauth_action_clients(
        client_id, client_secret_hash, client_name, redirect_uri, vendor
    ) values (
        'molip-shape-manual-vendor',
        public._molip_oauth_hash('molip-shape-manual-vendor-secret'),
        'Shape test',
        'https://example.com/oauth/callback',
        'claude'
    )
    $$,
    '23514',
    'new row for relation "oauth_action_clients" violates check constraint "oauth_action_clients_registration_shape"',
    'a manual client has no vendor'
);

select throws_ok(
    $$
    insert into public.oauth_action_clients(
        client_id, client_secret_hash, client_name, client_type, registration, vendor,
        metadata_expires_at
    ) values (
        'https://claude.ai/oauth/shape-with-secret',
        public._molip_oauth_hash('molip-shape-metadata-secret'),
        'Claude',
        'public',
        'metadata_document',
        'claude',
        clock_timestamp() + interval '1 hour'
    )
    $$,
    '23514',
    'new row for relation "oauth_action_clients" violates check constraint "oauth_action_clients_registration_shape"',
    'a metadata-document client has no secret hash'
);

select throws_ok(
    $$
    insert into public.oauth_action_clients(
        client_id, client_name, client_type, registration, vendor, metadata_expires_at
    ) values (
        'https://claude.ai/oauth/shape-confidential',
        'Claude',
        'confidential',
        'metadata_document',
        'claude',
        clock_timestamp() + interval '1 hour'
    )
    $$,
    '23514',
    'new row for relation "oauth_action_clients" violates check constraint "oauth_action_clients_registration_shape"',
    'a metadata-document client is public'
);

select throws_ok(
    $$
    insert into public.oauth_action_clients(
        client_id, client_name, client_type, registration, metadata_expires_at
    ) values (
        'https://claude.ai/oauth/shape-without-vendor',
        'Claude',
        'public',
        'metadata_document',
        clock_timestamp() + interval '1 hour'
    )
    $$,
    '23514',
    'new row for relation "oauth_action_clients" violates check constraint "oauth_action_clients_registration_shape"',
    'a metadata-document client names its vendor'
);

select throws_ok(
    $$
    insert into public.oauth_action_clients(
        client_id, client_name, client_type, registration, vendor, metadata_expires_at
    ) values (
        'molip-shape-metadata-id',
        'Claude',
        'public',
        'metadata_document',
        'claude',
        clock_timestamp() + interval '1 hour'
    )
    $$,
    '23514',
    'new row for relation "oauth_action_clients" violates check constraint "oauth_action_clients_registration_shape"',
    'a metadata-document client ID is an https URL'
);

select is(
    (
        select coalesce(array_agg(cases.label order by cases.label), '{}'::text[])
          from (
              values
                  ('chatgpt: attacker origin', 'https://evil.example/oauth/client.json', 'chatgpt'),
                  ('chatgpt: look-alike host', 'https://chatgpt.com.evil.example/oauth/client.json', 'chatgpt'),
                  ('chatgpt: outside /oauth/', 'https://chatgpt.com/client.json', 'chatgpt'),
                  ('chatgpt: claude.ai ID', 'https://claude.ai/oauth/test-client.json', 'chatgpt'),
                  ('claude: chatgpt.com ID', 'https://chatgpt.com/oauth/test/client.json', 'claude'),
                  ('claude: the Claude Code ID', 'https://claude.ai/oauth/claude-code-client-metadata', 'claude'),
                  ('claude_code: another claude.ai ID', 'https://claude.ai/oauth/test-client.json', 'claude_code')
          ) as cases(label, client_id, vendor)
         where pg_temp.outcome(
             format(
                 'insert into public.oauth_action_clients(client_id, client_name, client_type, registration, vendor, metadata_expires_at) values (%L, %L, %L, %L, %L, clock_timestamp() + interval %L)',
                 cases.client_id,
                 'Vendor origin test',
                 'public',
                 'metadata_document',
                 cases.vendor,
                 '1 hour'
             )
         ) is distinct from
             '23514 new row for relation "oauth_action_clients" violates check constraint "oauth_action_clients_vendor_origin"'
    ),
    '{}'::text[],
    'the table refuses a metadata client outside its vendor''s origin'
);

select is(
    (
        select coalesce(array_agg(cases.label order by cases.label), '{}'::text[])
          from (
              values
                  ('http outside loopback', 'http://claude.ai/oauth/callback'),
                  ('loopback with a query', 'http://localhost/callback?x=1'),
                  ('loopback with userinfo', 'http://user@localhost/callback'),
                  ('loopback without a path', 'http://localhost:5000'),
                  ('https with a fragment', 'https://claude.ai/oauth/callback#x'),
                  ('https with non-ASCII', 'https://claude.ai/oauth/callbäck'),
                  ('loopback with non-ASCII', 'http://localhost/callbäck'),
                  ('shorter than 12 characters', 'https://a.b'),
                  ('not a URL', 'javascript:alert(1)')
          ) as cases(label, redirect_uri)
         where pg_temp.outcome(
             format(
                 'insert into public.oauth_action_client_redirect_uris(client_id, redirect_uri) values (%L, %L)',
                 pg_temp.fixture('confidential_client_id'),
                 cases.redirect_uri
             )
         ) is distinct from
             '23514 new row for relation "oauth_action_client_redirect_uris" violates check constraint "oauth_action_client_redirect_uris_redirect_uri"'
    ),
    '{}'::text[],
    'a redirect row is a visible-ASCII https URI or loopback http URI without query or userinfo'
);

select ok(
    (
        select relation.relrowsecurity
          from pg_catalog.pg_class as relation
         where relation.oid = 'public.oauth_action_client_redirect_uris'::regclass
    )
    and not exists (
        select 1
          from pg_catalog.pg_policy as policy
         where policy.polrelid = 'public.oauth_action_client_redirect_uris'::regclass
    )
    and not has_table_privilege(
        'public',
        'public.oauth_action_client_redirect_uris',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    )
    and not has_table_privilege(
        'anon',
        'public.oauth_action_client_redirect_uris',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    )
    and not has_table_privilege(
        'authenticated',
        'public.oauth_action_client_redirect_uris',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    )
    and has_table_privilege('service_role', 'public.oauth_action_client_redirect_uris', 'SELECT')
    and has_table_privilege('service_role', 'public.oauth_action_client_redirect_uris', 'INSERT')
    and has_table_privilege('service_role', 'public.oauth_action_client_redirect_uris', 'UPDATE')
    and has_table_privilege('service_role', 'public.oauth_action_client_redirect_uris', 'DELETE'),
    'redirect rows are RLS-protected without policies and reachable only by the service role'
);

select is(
    (
        select pg_catalog.pg_get_constraintdef(constraint_row.oid)
          from pg_catalog.pg_constraint as constraint_row
         where constraint_row.conrelid = 'public.oauth_action_endpoint_clients'::regclass
           and constraint_row.contype = 'p'
    ),
    'PRIMARY KEY (client_id)',
    'endpoint bindings are keyed by client'
);

select is(
    (
        select count(*)::integer
          from pg_catalog.pg_constraint as constraint_row
         where constraint_row.conrelid = 'public.oauth_action_endpoint_clients'::regclass
           and constraint_row.contype = 'u'
    ),
    0,
    'the old unique client constraint is replaced by the primary key'
);

select is(
    pg_catalog.pg_get_indexdef('public.oauth_action_endpoint_clients_one_gpt_idx'::regclass),
    'CREATE UNIQUE INDEX oauth_action_endpoint_clients_one_gpt_idx ON public.oauth_action_endpoint_clients USING btree (endpoint) WHERE (endpoint = ''gpt.roadmaps.create''::text)',
    'a partial unique index keeps one GPT Action client'
);

insert into public.oauth_action_clients(client_id, client_secret_hash, client_name, redirect_uri)
values
    (
        'molip-public-test-gpt-one',
        public._molip_oauth_hash('molip-public-test-gpt-one-secret'),
        'GPT one',
        'https://chat.openai.com/aip/g-public-one/oauth/callback'
    ),
    (
        'molip-public-test-gpt-two',
        public._molip_oauth_hash('molip-public-test-gpt-two-secret'),
        'GPT two',
        'https://chat.openai.com/aip/g-public-two/oauth/callback'
    );
insert into public.oauth_action_endpoint_clients(endpoint, client_id)
values ('gpt.roadmaps.create', 'molip-public-test-gpt-one');

select throws_ok(
    $$
    insert into public.oauth_action_endpoint_clients(endpoint, client_id)
    values ('gpt.roadmaps.create', 'molip-public-test-gpt-two')
    $$,
    '23505',
    'duplicate key value violates unique constraint "oauth_action_endpoint_clients_one_gpt_idx"',
    'a second GPT Action binding is refused'
);

select lives_ok(
    $$
    insert into public.oauth_action_endpoint_clients(endpoint, client_id)
    values ('mcp.roadmaps.create', 'molip-public-test-gpt-two')
    $$,
    'a second client can serve the MCP endpoint'
);

select throws_ok(
    $$
    insert into public.oauth_action_endpoint_clients(endpoint, client_id)
    values ('mcp.roadmaps.create', 'molip-public-test-gpt-one')
    $$,
    '23505',
    'duplicate key value violates unique constraint "oauth_action_endpoint_clients_pkey"',
    'a client still serves one endpoint'
);

delete from public.oauth_action_endpoint_clients
 where client_id in ('molip-public-test-gpt-one', 'molip-public-test-gpt-two');
delete from public.oauth_action_clients
 where client_id in ('molip-public-test-gpt-one', 'molip-public-test-gpt-two');

select ok(
    pg_catalog.to_regclass('public.oauth_action_grants_one_active_user_client_idx') is null,
    'the single active grant index per user and client is gone'
);

select is(
    pg_catalog.pg_get_indexdef('public.oauth_action_grants_one_active_slot_idx'::regclass),
    'CREATE UNIQUE INDEX oauth_action_grants_one_active_slot_idx ON public.oauth_action_grants USING btree (user_id, client_id, slot) WHERE (revoked_at IS NULL)',
    'one active grant per user, client and slot'
);

select is(
    array[
        pg_catalog.pg_get_indexdef('public.oauth_action_authorizations_user_idx'::regclass),
        pg_catalog.pg_get_indexdef('public.oauth_action_grants_client_idx'::regclass),
        pg_catalog.pg_get_indexdef('public.oauth_action_access_tokens_grant_idx'::regclass)
    ],
    array[
        'CREATE INDEX oauth_action_authorizations_user_idx ON public.oauth_action_authorizations USING btree (user_id)',
        'CREATE INDEX oauth_action_grants_client_idx ON public.oauth_action_grants USING btree (client_id)',
        'CREATE INDEX oauth_action_access_tokens_grant_idx ON public.oauth_action_access_tokens USING btree (grant_id)'
    ],
    'the three missing foreign-key indexes exist'
);

select is(
    (
        select coalesce(
            array_agg(
                constraint_row.conrelid::regclass::text || '.' || constraint_row.conname
                order by constraint_row.conname
            ),
            '{}'::text[]
        )
          from pg_catalog.pg_constraint as constraint_row
          join pg_catalog.pg_class as relation on relation.oid = constraint_row.conrelid
          join pg_catalog.pg_namespace as namespace on namespace.oid = relation.relnamespace
         where constraint_row.contype = 'f'
           and namespace.nspname = 'public'
           and relation.relname like 'oauth\_action\_%'
           and not exists (
               select 1
                 from pg_catalog.pg_index as index_row
                where index_row.indrelid = constraint_row.conrelid
                  and index_row.indpred is null
                  and index_row.indkey[0] = constraint_row.conkey[1]
           )
    ),
    '{}'::text[],
    'every foreign key on the OAuth tables has a full index led by its column'
);

select cmp_ok(
    (
        select count(*)::integer
          from pg_catalog.pg_constraint as constraint_row
          join pg_catalog.pg_class as relation on relation.oid = constraint_row.conrelid
          join pg_catalog.pg_namespace as namespace on namespace.oid = relation.relnamespace
         where constraint_row.contype = 'f'
           and namespace.nspname = 'public'
           and relation.relname like 'oauth\_action\_%'
    ),
    '>=',
    8,
    'the foreign-key index check covers every OAuth foreign key'
);

select set_eq(
    $$
    select
        procedure.oid::regprocedure::text as function_name,
        procedure.prosecdef,
        procedure.proconfig
      from pg_catalog.pg_proc as procedure
     where procedure.oid in (
         'public._molip_oauth_redirect_allowed(text,text)'::regprocedure,
         'public._molip_oauth_account_allowed(uuid)'::regprocedure,
         'public._molip_mcp_grant(text)'::regprocedure,
         'public._molip_mcp_user(text)'::regprocedure,
         'public.api_oauth_upsert_metadata_client(text,text,text[],integer)'::regprocedure,
         'public.api_oauth_record_public_token_attempt(text,text,text)'::regprocedure,
         'public.api_oauth_exchange_public_authorization_code(text,text,text,text)'::regprocedure,
         'public.api_oauth_refresh_public_access_token(text,text,text)'::regprocedure,
         'public.api_oauth_create_authorization_request(text,text,text,text,text,text,text)'::regprocedure,
         'public.api_import_mcp_roadmap_oauth(text,jsonb,text)'::regprocedure,
         'public._molip_purge_expired_oauth_data()'::regprocedure
     )
    $$,
    $$
    values
        ('_molip_oauth_redirect_allowed(text,text)', true, array['search_path=pg_catalog, public']),
        ('_molip_oauth_account_allowed(uuid)', true, array['search_path=pg_catalog, public']),
        ('_molip_mcp_grant(text)', true, array['search_path=pg_catalog, public']),
        ('_molip_mcp_user(text)', true, array['search_path=pg_catalog, public']),
        ('api_oauth_upsert_metadata_client(text,text,text[],integer)', true, array['search_path=pg_catalog, public']),
        ('api_oauth_record_public_token_attempt(text,text,text)', true, array['search_path=pg_catalog, public']),
        ('api_oauth_exchange_public_authorization_code(text,text,text,text)', true, array['search_path=pg_catalog, public, extensions']),
        ('api_oauth_refresh_public_access_token(text,text,text)', true, array['search_path=pg_catalog, public']),
        ('api_oauth_create_authorization_request(text,text,text,text,text,text,text)', true, array['search_path=pg_catalog, public']),
        ('api_import_mcp_roadmap_oauth(text,jsonb,text)', true, array['search_path=pg_catalog, public']),
        ('_molip_purge_expired_oauth_data()', true, array['search_path=pg_catalog, public'])
    $$,
    'every new or redefined OAuth function is security definer with a fixed search_path'
);

select set_eq(
    $$
    select
        procedure.oid::regprocedure::text as function_name,
        has_function_privilege('public', procedure.oid, 'EXECUTE') as public_execute,
        has_function_privilege('anon', procedure.oid, 'EXECUTE') as anon_execute,
        has_function_privilege('authenticated', procedure.oid, 'EXECUTE') as authenticated_execute,
        has_function_privilege('service_role', procedure.oid, 'EXECUTE') as service_role_execute
      from pg_catalog.pg_proc as procedure
     where procedure.oid in (
         'public._molip_oauth_redirect_allowed(text,text)'::regprocedure,
         'public._molip_oauth_account_allowed(uuid)'::regprocedure,
         'public._molip_mcp_grant(text)'::regprocedure,
         'public._molip_mcp_user(text)'::regprocedure,
         'public.api_oauth_upsert_metadata_client(text,text,text[],integer)'::regprocedure,
         'public.api_oauth_record_public_token_attempt(text,text,text)'::regprocedure,
         'public.api_oauth_exchange_public_authorization_code(text,text,text,text)'::regprocedure,
         'public.api_oauth_refresh_public_access_token(text,text,text)'::regprocedure,
         'public.api_oauth_create_authorization_request(text,text,text,text,text,text,text)'::regprocedure,
         'public.api_import_mcp_roadmap_oauth(text,jsonb,text)'::regprocedure,
         'public._molip_purge_expired_oauth_data()'::regprocedure
     )
    $$,
    $$
    values
        ('_molip_oauth_redirect_allowed(text,text)', false, false, false, false),
        ('_molip_oauth_account_allowed(uuid)', false, false, false, false),
        ('_molip_mcp_grant(text)', false, false, false, false),
        ('_molip_mcp_user(text)', false, false, false, true),
        ('api_oauth_upsert_metadata_client(text,text,text[],integer)', false, false, false, true),
        ('api_oauth_record_public_token_attempt(text,text,text)', false, false, false, true),
        ('api_oauth_exchange_public_authorization_code(text,text,text,text)', false, false, false, true),
        ('api_oauth_refresh_public_access_token(text,text,text)', false, false, false, true),
        ('api_oauth_create_authorization_request(text,text,text,text,text,text,text)', false, false, false, true),
        ('api_import_mcp_roadmap_oauth(text,jsonb,text)', false, false, false, true),
        ('_molip_purge_expired_oauth_data()', false, false, false, false)
    $$,
    'new OAuth functions are private or service-role only and redefined ones keep their grants'
);

-- ---------------------------------------------------------------------------
-- Metadata client registration
-- ---------------------------------------------------------------------------

do $upsert$
begin
    perform pg_temp.remember(
        'first_upsert',
        public.api_oauth_upsert_metadata_client(
            'https://claude.ai/oauth/mcp-oauth-client-metadata',
            'claude',
            array[
                'https://claude.ai/api/mcp/auth_callback',
                'https://claude.ai/api/mcp/other_callback'
            ],
            3600
        )::text
    );
end
$upsert$;

select ok(
    (
        select (body ->> 'client_id') = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
           and (body ->> 'enabled')::boolean
           and (body ->> 'metadata_expires_at')::timestamptz = client.metadata_expires_at
           and (select count(*) from jsonb_object_keys(body)) = 3
          from (select pg_temp.fixture('first_upsert')::jsonb as body) as result
          join public.oauth_action_clients as client
            on client.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
    ),
    'registration returns the client ID, its enabled flag and the cache expiry'
);

select ok(
    (
        select client.client_type = 'public'
           and client.registration = 'metadata_document'
           and client.vendor = 'claude'
           and client.client_secret_hash is null
           and client.redirect_uri is null
           and client.client_name = 'Claude'
           and client.client_uri = 'https://claude.ai'
           and client.logo_uri is null
           and client.scope = 'roadmap.write'
           and client.enabled
           and client.metadata_expires_at
               between clock_timestamp() + interval '3500 seconds'
                   and clock_timestamp() + interval '3600 seconds'
          from public.oauth_action_clients as client
         where client.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
    ),
    'a metadata client is public, secret-free, named after its vendor and shown with its origin'
);

select is(
    (
        select array_agg(allowed.redirect_uri order by allowed.redirect_uri)
          from public.oauth_action_client_redirect_uris as allowed
         where allowed.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
    ),
    array[
        'https://claude.ai/api/mcp/auth_callback',
        'https://claude.ai/api/mcp/other_callback'
    ]::text[],
    'registration stores the exact redirect set'
);

select is(
    (
        select array_agg(binding.endpoint)
          from public.oauth_action_endpoint_clients as binding
         where binding.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
    ),
    array['mcp.roadmaps.create']::text[],
    'registration binds the client to the MCP endpoint'
);

do $vendors$
begin
    perform public.api_oauth_upsert_metadata_client(
        'https://chatgpt.com/oauth/mcp-client-metadata.json',
        'chatgpt',
        array['https://chatgpt.com/connector_platform_oauth_redirect?connector=molip'],
        3600
    );
    perform public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/claude-code-client-metadata',
        'claude_code',
        array[
            'http://localhost/callback',
            'http://127.0.0.1:3000/oauth/callback'
        ],
        3600
    );
end
$vendors$;

select is(
    (
        select array_agg(client.client_name || ' ' || client.client_uri order by client.client_id)
          from public.oauth_action_clients as client
         where client.client_id in (
             'https://chatgpt.com/oauth/mcp-client-metadata.json',
             'https://claude.ai/oauth/claude-code-client-metadata',
             'https://claude.ai/oauth/mcp-oauth-client-metadata'
         )
    ),
    array[
        'ChatGPT https://chatgpt.com',
        'Claude Code https://claude.ai',
        'Claude https://claude.ai'
    ]::text[],
    'the display name comes from the vendor and the origin from the client ID'
);

update public.oauth_action_clients as client
   set enabled = false,
       client_name = 'Spoofed name',
       client_uri = 'https://evil.example.com'
 where client.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata';

select is(
    public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'claude',
        array['https://claude.ai/api/mcp/auth_callback'],
        600
    ) ->> 'enabled',
    'false',
    'refreshing a document never turns a disabled client back on'
);

select ok(
    (
        select not client.enabled
           and client.client_name = 'Claude'
           and client.client_uri = 'https://claude.ai'
           and client.metadata_expires_at
               between clock_timestamp() + interval '500 seconds'
                   and clock_timestamp() + interval '600 seconds'
          from public.oauth_action_clients as client
         where client.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
    )
    and (
        select count(*) = 1
          from public.oauth_action_endpoint_clients as binding
         where binding.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
    ),
    'a refresh rewrites the derived name, origin and expiry and keeps one binding'
);

select is(
    (
        select array_agg(allowed.redirect_uri order by allowed.redirect_uri)
          from public.oauth_action_client_redirect_uris as allowed
         where allowed.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
    ),
    array['https://claude.ai/api/mcp/auth_callback']::text[],
    'a refresh replaces the redirect set'
);

update public.oauth_action_clients as client
   set enabled = true
 where client.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata';

select lives_ok(
    $$
    select public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'claude',
        array['https://claude.ai/api/mcp/auth_callback'],
        3600
    )
    $$,
    'an enabled client refreshes its cache'
);

select throws_ok(
    $$
    select public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'chatgpt',
        array['https://chatgpt.com/connector_platform_oauth_redirect'],
        3600
    )
    $$,
    '22023',
    'MOLIP_VALIDATION: OAuth client metadata is invalid',
    'a document cannot change the vendor of a registered client'
);

select throws_ok(
    $$
    update public.oauth_action_clients as client
       set vendor = 'claude_code'
     where client.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
    $$,
    '23514',
    'new row for relation "oauth_action_clients" violates check constraint "oauth_action_clients_vendor_origin"',
    'the table keeps a registered client from moving to another vendor'
);

insert into public.oauth_action_clients(client_id, client_secret_hash, client_name, redirect_uri)
values (
    'https://claude.ai/oauth/manual-client',
    public._molip_oauth_hash('molip-public-test-manual-secret'),
    'Manual client',
    'https://claude.ai/oauth/manual-callback'
);

select throws_ok(
    $$
    select public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/manual-client',
        'claude',
        array['https://claude.ai/api/mcp/auth_callback'],
        3600
    )
    $$,
    '42501',
    'MOLIP_OAUTH_INVALID_CLIENT: Client metadata conflicts with a registered client',
    'a document cannot take over a manual client ID'
);

select ok(
    (
        select client.registration = 'manual'
           and client.client_type = 'confidential'
           and client.client_secret_hash is not null
          from public.oauth_action_clients as client
         where client.client_id = 'https://claude.ai/oauth/manual-client'
    )
    and not exists (
        select 1
          from public.oauth_action_client_redirect_uris as allowed
         where allowed.client_id = 'https://claude.ai/oauth/manual-client'
    ),
    'a refused takeover leaves the manual client untouched'
);

do $gpt_bound$
begin
    perform public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/gpt-bound-client',
        'claude',
        array['https://claude.ai/api/mcp/auth_callback'],
        3600
    );
end
$gpt_bound$;

update public.oauth_action_endpoint_clients as binding
   set endpoint = 'gpt.roadmaps.create'
 where binding.client_id = 'https://claude.ai/oauth/gpt-bound-client';

select throws_ok(
    $$
    select public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/gpt-bound-client',
        'claude',
        array['https://claude.ai/api/mcp/auth_callback'],
        3600
    )
    $$,
    '42501',
    'MOLIP_OAUTH_INVALID_CLIENT: Client metadata conflicts with a registered client',
    'a document cannot refresh a client bound to another endpoint'
);

delete from public.oauth_action_endpoint_clients
 where client_id = 'https://claude.ai/oauth/gpt-bound-client';
delete from public.oauth_action_clients
 where client_id = 'https://claude.ai/oauth/gpt-bound-client';

select is(
    (
        select coalesce(array_agg(cases.label order by cases.label), '{}'::text[])
          from (
              values
                  ('client id missing', null::text, 'claude'::text, array['https://claude.ai/api/mcp/auth_callback']::text[], 3600),
                  ('client id longer than 512', 'https://claude.ai/' || repeat('a', 495), 'claude', array['https://claude.ai/api/mcp/auth_callback'], 3600),
                  ('client id over http', 'http://claude.ai/oauth/client', 'claude', array['https://claude.ai/api/mcp/auth_callback'], 3600),
                  ('client id with a query', 'https://claude.ai/oauth/client?x=1', 'claude', array['https://claude.ai/api/mcp/auth_callback'], 3600),
                  ('client id with a fragment', 'https://claude.ai/oauth/client#x', 'claude', array['https://claude.ai/api/mcp/auth_callback'], 3600),
                  ('client id with userinfo', 'https://user@claude.ai/oauth/client', 'claude', array['https://claude.ai/api/mcp/auth_callback'], 3600),
                  ('client id with whitespace', 'https://claude.ai/oauth/cli ent', 'claude', array['https://claude.ai/api/mcp/auth_callback'], 3600),
                  ('client id with non-ASCII', 'https://claude.ai/oauth/cliént', 'claude', array['https://claude.ai/api/mcp/auth_callback'], 3600),
                  ('client id without a path', 'https://claude.ai', 'claude', array['https://claude.ai/api/mcp/auth_callback'], 3600),
                  ('client origin shorter than 12', 'https://a.b/client', 'claude', array['https://claude.ai/api/mcp/auth_callback'], 3600),
                  ('vendor missing', 'https://claude.ai/oauth/new-client', null, array['https://claude.ai/api/mcp/auth_callback'], 3600),
                  ('vendor unknown', 'https://claude.ai/oauth/new-client', 'openai', array['https://claude.ai/api/mcp/auth_callback'], 3600),
                  ('redirects missing', 'https://claude.ai/oauth/new-client', 'claude', null, 3600),
                  ('redirects empty', 'https://claude.ai/oauth/new-client', 'claude', '{}'::text[], 3600),
                  ('eleven redirects', 'https://claude.ai/oauth/new-client', 'claude', (select array_agg('https://claude.ai/api/mcp/callback_' || n) from generate_series(1, 11) as n), 3600),
                  ('redirect null element', 'https://claude.ai/oauth/new-client', 'claude', array['https://claude.ai/api/mcp/auth_callback', null], 3600),
                  ('redirect duplicate', 'https://claude.ai/oauth/new-client', 'claude', array['https://claude.ai/api/mcp/auth_callback', 'https://claude.ai/api/mcp/auth_callback'], 3600),
                  ('redirects two-dimensional', 'https://claude.ai/oauth/new-client', 'claude', '{{https://claude.ai/api/mcp/one},{https://claude.ai/api/mcp/two}}'::text[], 3600),
                  ('redirect over http', 'https://claude.ai/oauth/new-client', 'claude', array['http://claude.ai/api/mcp/auth_callback'], 3600),
                  ('redirect with a fragment', 'https://claude.ai/oauth/new-client', 'claude', array['https://claude.ai/api/mcp/auth_callback#x'], 3600),
                  ('redirect shorter than 12', 'https://claude.ai/oauth/new-client', 'claude', array['https://a.b'], 3600),
                  ('redirect not a URL', 'https://claude.ai/oauth/new-client', 'claude', array['javascript:alert(1)'], 3600),
                  ('loopback for claude', 'https://claude.ai/oauth/new-client', 'claude', array['http://localhost/callback'], 3600),
                  ('loopback for chatgpt', 'https://chatgpt.com/oauth/new-client', 'chatgpt', array['http://127.0.0.1/callback'], 3600),
                  ('loopback with a query', 'https://claude.ai/oauth/claude-code-client-metadata', 'claude_code', array['http://localhost/callback?x=1'], 3600),
                  ('loopback with userinfo', 'https://claude.ai/oauth/claude-code-client-metadata', 'claude_code', array['http://user@localhost/callback'], 3600),
                  ('max age missing', 'https://claude.ai/oauth/new-client', 'claude', array['https://claude.ai/api/mcp/auth_callback'], null),
                  ('max age below 300', 'https://claude.ai/oauth/new-client', 'claude', array['https://claude.ai/api/mcp/auth_callback'], 299),
                  ('max age above 86400', 'https://claude.ai/oauth/new-client', 'claude', array['https://claude.ai/api/mcp/auth_callback'], 86401),
                  ('opaque manual client id', pg_temp.fixture('confidential_client_id'), 'claude', array['https://claude.ai/api/mcp/auth_callback'], 3600)
          ) as cases(label, client_id, vendor, redirect_uris, max_age_seconds)
         where pg_temp.upsert_outcome(
             cases.client_id,
             cases.vendor,
             cases.redirect_uris,
             cases.max_age_seconds
         ) is distinct from '22023 MOLIP_VALIDATION: OAuth client metadata is invalid'
    ),
    '{}'::text[],
    'invalid client metadata is refused with one validation error'
);

select is(
    (
        select coalesce(array_agg(cases.label order by cases.label), '{}'::text[])
          from (
              values
                  ('chatgpt: attacker origin', 'https://evil.example/oauth/client.json', 'chatgpt', array['https://chatgpt.com/connector_platform_oauth_redirect']),
                  ('chatgpt: look-alike host', 'https://chatgpt.com.evil.example/oauth/client.json', 'chatgpt', array['https://chatgpt.com/connector_platform_oauth_redirect']),
                  ('chatgpt: explicit port', 'https://chatgpt.com:443/oauth/client.json', 'chatgpt', array['https://chatgpt.com/connector_platform_oauth_redirect']),
                  ('chatgpt: outside /oauth/', 'https://chatgpt.com/client.json', 'chatgpt', array['https://chatgpt.com/connector_platform_oauth_redirect']),
                  ('chatgpt: claude.ai ID', 'https://claude.ai/oauth/test-client.json', 'chatgpt', array['https://chatgpt.com/connector_platform_oauth_redirect']),
                  ('claude: attacker origin', 'https://evil.example/oauth/client.json', 'claude', array['https://claude.ai/api/mcp/auth_callback']),
                  ('claude: look-alike host', 'https://claude.ai.evil.example/oauth/client.json', 'claude', array['https://claude.ai/api/mcp/auth_callback']),
                  ('claude: chatgpt.com ID', 'https://chatgpt.com/oauth/test/client.json', 'claude', array['https://claude.ai/api/mcp/auth_callback']),
                  ('claude: the Claude Code ID', 'https://claude.ai/oauth/claude-code-client-metadata', 'claude', array['https://claude.ai/api/mcp/auth_callback']),
                  ('claude_code: another claude.ai ID', 'https://claude.ai/oauth/test-client.json', 'claude_code', array['http://localhost/callback']),
                  ('claude_code: longer than its ID', 'https://claude.ai/oauth/claude-code-client-metadata/extra', 'claude_code', array['http://localhost/callback']),
                  ('claude_code: upper-case host', 'https://CLAUDE.ai/oauth/claude-code-client-metadata', 'claude_code', array['http://localhost/callback'])
          ) as cases(label, client_id, vendor, redirect_uris)
         where pg_temp.upsert_outcome(cases.client_id, cases.vendor, cases.redirect_uris, 3600)
               is distinct from '22023 MOLIP_VALIDATION: OAuth client metadata is invalid'
    ),
    '{}'::text[],
    'a client ID outside its vendor''s origin is refused'
);

select is(
    (
        select coalesce(array_agg(cases.label order by cases.label), '{}'::text[])
          from (
              values
                  ('chatgpt: claude.ai redirect', 'https://chatgpt.com/oauth/test/client.json', 'chatgpt', array['https://claude.ai/api/mcp/auth_callback']),
                  ('chatgpt: look-alike redirect host', 'https://chatgpt.com/oauth/test/client.json', 'chatgpt', array['https://chatgpt.com.evil.example/connector_platform_oauth_redirect']),
                  ('chatgpt: redirect with an explicit port', 'https://chatgpt.com/oauth/test/client.json', 'chatgpt', array['https://chatgpt.com:443/connector_platform_oauth_redirect']),
                  ('chatgpt: one foreign redirect', 'https://chatgpt.com/oauth/test/client.json', 'chatgpt', array['https://chatgpt.com/connector_platform_oauth_redirect', 'https://evil.example/callback']),
                  ('claude: chatgpt.com redirect', 'https://claude.ai/oauth/test-client.json', 'claude', array['https://chatgpt.com/connector_platform_oauth_redirect']),
                  ('claude: look-alike redirect host', 'https://claude.ai/oauth/test-client.json', 'claude', array['https://claude.ai.evil.example/api/mcp/auth_callback']),
                  ('claude: userinfo before another host', 'https://claude.ai/oauth/test-client.json', 'claude', array['https://claude.ai@evil.example/api/mcp/auth_callback']),
                  ('claude_code: https redirect', 'https://claude.ai/oauth/claude-code-client-metadata', 'claude_code', array['https://claude.ai/code/callback']),
                  ('claude_code: https next to loopback', 'https://claude.ai/oauth/claude-code-client-metadata', 'claude_code', array['http://localhost/callback', 'https://claude.ai/code/callback']),
                  ('claude: non-ASCII redirect', 'https://claude.ai/oauth/test-client.json', 'claude', array['https://claude.ai/api/mcp/callbäck']),
                  ('claude_code: non-ASCII loopback', 'https://claude.ai/oauth/claude-code-client-metadata', 'claude_code', array['http://localhost/callbäck'])
          ) as cases(label, client_id, vendor, redirect_uris)
         where pg_temp.upsert_outcome(cases.client_id, cases.vendor, cases.redirect_uris, 3600)
               is distinct from '22023 MOLIP_VALIDATION: OAuth client metadata is invalid'
    ),
    '{}'::text[],
    'each vendor''s redirects stay on its host, Claude Code''s on loopback, all in visible ASCII'
);

select ok(
    not exists (
        select 1
          from public.oauth_action_clients as client
         where client.client_id in (
             'https://claude.ai/oauth/new-client',
             'https://chatgpt.com/oauth/new-client',
             'https://evil.example/oauth/client.json',
             'https://chatgpt.com.evil.example/oauth/client.json',
             'https://chatgpt.com:443/oauth/client.json',
             'https://chatgpt.com/client.json',
             'https://claude.ai/oauth/test-client.json',
             'https://claude.ai.evil.example/oauth/client.json',
             'https://chatgpt.com/oauth/test/client.json',
             'https://claude.ai/oauth/claude-code-client-metadata/extra',
             'https://CLAUDE.ai/oauth/claude-code-client-metadata'
         )
    )
    and (
        select array_agg(allowed.redirect_uri order by allowed.redirect_uri)
          from public.oauth_action_client_redirect_uris as allowed
         where allowed.client_id = 'https://claude.ai/oauth/claude-code-client-metadata'
    ) = array['http://127.0.0.1:3000/oauth/callback', 'http://localhost/callback']::text[],
    'refused metadata leaves no client row and keeps a registered redirect set'
);

select is(
    array[
        pg_temp.upsert_outcome(
            'https://claude.ai/oauth/' || repeat('b', 488),
            'claude',
            array['https://claude.ai/api/mcp/auth_callback'],
            3600
        ),
        pg_temp.upsert_outcome(
            'https://claude.ai/oauth/boundary-client',
            'claude',
            (select array_agg('https://claude.ai/api/mcp/callback_' || n) from generate_series(1, 10) as n),
            300
        ),
        pg_temp.upsert_outcome(
            'https://claude.ai/oauth/boundary-client',
            'claude',
            array['https://claude.ai/api/mcp/auth_callback'],
            86400
        )
    ],
    array['ok', 'ok', 'ok'],
    'a 512-character client ID, ten redirects and max ages of 300 and 86400 seconds are accepted'
);

-- The limit counts enabled metadata clients per vendor. The Claude Code
-- client is removed first so that its registration below is a first one; it
-- is registered again with the same redirect set.
delete from public.oauth_action_endpoint_clients
 where client_id = 'https://claude.ai/oauth/claude-code-client-metadata';
delete from public.oauth_action_clients
 where client_id = 'https://claude.ai/oauth/claude-code-client-metadata';

do $limit$
declare
    v_existing integer;
begin
    select count(*)::integer
      into v_existing
      from public.oauth_action_clients as client
     where client.registration = 'metadata_document'
       and client.vendor = 'chatgpt'
       and client.enabled;
    for v_number in 1..(200 - v_existing) loop
        perform public.api_oauth_upsert_metadata_client(
            'https://chatgpt.com/oauth/limit-client-' || v_number || '/client.json',
            'chatgpt',
            array['https://chatgpt.com/connector_platform_oauth_redirect'],
            3600
        );
    end loop;
end
$limit$;

select is(
    (
        select count(*)::integer
          from public.oauth_action_clients as client
         where client.registration = 'metadata_document'
           and client.vendor = 'chatgpt'
           and client.enabled
    ),
    200,
    'two hundred enabled metadata clients of one vendor can be registered'
);

select throws_ok(
    $$
    select public.api_oauth_upsert_metadata_client(
        'https://chatgpt.com/oauth/one-client-too-many/client.json',
        'chatgpt',
        array['https://chatgpt.com/connector_platform_oauth_redirect'],
        3600
    )
    $$,
    'P0001',
    'MOLIP_OAUTH_CLIENT_LIMIT: Too many OAuth metadata clients',
    'the 201st enabled metadata client of one vendor is refused'
);

select ok(
    not exists (
        select 1 from public.oauth_action_clients as client
         where client.client_id = 'https://chatgpt.com/oauth/one-client-too-many/client.json'
    )
    and not exists (
        select 1 from public.oauth_action_client_redirect_uris as allowed
         where allowed.client_id = 'https://chatgpt.com/oauth/one-client-too-many/client.json'
    )
    and not exists (
        select 1 from public.oauth_action_endpoint_clients as binding
         where binding.client_id = 'https://chatgpt.com/oauth/one-client-too-many/client.json'
    ),
    'a refused registration writes no client, redirect or binding row'
);

select is(
    pg_temp.upsert_outcome(
        'https://claude.ai/oauth/claude-code-client-metadata',
        'claude_code',
        array[
            'http://localhost/callback',
            'http://127.0.0.1:3000/oauth/callback'
        ],
        3600
    ),
    'ok',
    'a vendor at the limit does not block another vendor''s first registration'
);

select ok(
    (
        select client.enabled and client.client_name = 'Claude Code'
          from public.oauth_action_clients as client
         where client.client_id = 'https://claude.ai/oauth/claude-code-client-metadata'
    )
    and (
        select count(*) = 2
          from public.oauth_action_client_redirect_uris as allowed
         where allowed.client_id = 'https://claude.ai/oauth/claude-code-client-metadata'
    )
    and (
        select count(*) = 1
          from public.oauth_action_endpoint_clients as binding
         where binding.client_id = 'https://claude.ai/oauth/claude-code-client-metadata'
    ),
    'the first Claude Code registration writes its client, redirects and binding'
);

update public.oauth_action_clients as client
   set enabled = false
 where client.client_id = 'https://chatgpt.com/oauth/limit-client-1/client.json';

select is(
    array[
        pg_temp.upsert_outcome(
            'https://chatgpt.com/oauth/after-disable/client.json',
            'chatgpt',
            array['https://chatgpt.com/connector_platform_oauth_redirect'],
            3600
        ),
        pg_temp.upsert_outcome(
            'https://chatgpt.com/oauth/one-client-too-many/client.json',
            'chatgpt',
            array['https://chatgpt.com/connector_platform_oauth_redirect'],
            3600
        )
    ],
    array['ok', 'P0001 MOLIP_OAUTH_CLIENT_LIMIT: Too many OAuth metadata clients'],
    'a disabled client does not count, and the next enabled client over the limit is refused'
);

select lives_ok(
    $$
    select public.api_oauth_upsert_metadata_client(
        'https://chatgpt.com/oauth/mcp-client-metadata.json',
        'chatgpt',
        array['https://chatgpt.com/connector_platform_oauth_redirect?connector=molip'],
        3600
    )
    $$,
    'a registered metadata client still refreshes at the limit'
);

delete from public.oauth_action_endpoint_clients
 where client_id like 'https://chatgpt.com/oauth/limit-client-%'
    or client_id = 'https://chatgpt.com/oauth/after-disable/client.json';
delete from public.oauth_action_clients
 where client_id like 'https://chatgpt.com/oauth/limit-client-%'
    or client_id = 'https://chatgpt.com/oauth/after-disable/client.json';

-- ---------------------------------------------------------------------------
-- Redirect rules
-- ---------------------------------------------------------------------------

insert into public.oauth_action_client_redirect_uris(client_id, redirect_uri)
values
    (pg_temp.fixture('confidential_client_id'), 'https://chatgpt.com/connector/oauth/extra'),
    (pg_temp.fixture('confidential_client_id'), 'http://localhost/callback'),
    ('https://claude.ai/oauth/mcp-oauth-client-metadata', 'http://localhost/callback');

select is(
    (
        select coalesce(array_agg(cases.label order by cases.label), '{}'::text[])
          from (
              values
                  ('manual: registered redirect', pg_temp.fixture('confidential_client_id'), 'https://chatgpt.com/connector_platform_oauth_redirect'),
                  ('manual: extra https row', pg_temp.fixture('confidential_client_id'), 'https://chatgpt.com/connector/oauth/extra'),
                  ('claude: https row', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'https://claude.ai/api/mcp/auth_callback'),
                  ('chatgpt: https row with its query', 'https://chatgpt.com/oauth/mcp-client-metadata.json', 'https://chatgpt.com/connector_platform_oauth_redirect?connector=molip'),
                  ('claude_code: loopback without port', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost/callback'),
                  ('claude_code: loopback with run-time port', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost:54321/callback'),
                  ('claude_code: loopback port 1', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost:1/callback'),
                  ('claude_code: loopback port 65535', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://127.0.0.1:65535/oauth/callback'),
                  ('claude_code: stored port is ignored', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://127.0.0.1/oauth/callback'),
                  ('claude_code: other port than the stored one', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://127.0.0.1:8080/oauth/callback')
          ) as cases(label, client_id, redirect_uri)
         where public._molip_oauth_redirect_allowed(cases.client_id, cases.redirect_uri)
               is distinct from true
    ),
    '{}'::text[],
    'registered https redirects match exactly and Claude Code loopback rows match on any port'
);

select is(
    (
        select coalesce(array_agg(cases.label order by cases.label), '{}'::text[])
          from (
              values
                  ('missing client', null::text, 'https://claude.ai/api/mcp/auth_callback'::text),
                  ('missing redirect', 'https://claude.ai/oauth/mcp-oauth-client-metadata', null),
                  ('unknown client', 'https://claude.ai/oauth/unknown-client', 'https://claude.ai/api/mcp/auth_callback'),
                  ('another client redirect', 'https://chatgpt.com/oauth/mcp-client-metadata.json', 'https://claude.ai/api/mcp/auth_callback'),
                  ('https trailing slash', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'https://claude.ai/api/mcp/auth_callback/'),
                  ('https host case', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'https://CLAUDE.ai/api/mcp/auth_callback'),
                  ('https added query', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'https://claude.ai/api/mcp/auth_callback?x=1'),
                  ('https added fragment', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'https://claude.ai/api/mcp/auth_callback#x'),
                  ('https explicit port', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'https://claude.ai:443/api/mcp/auth_callback'),
                  ('https removed query', 'https://chatgpt.com/oauth/mcp-client-metadata.json', 'https://chatgpt.com/connector_platform_oauth_redirect'),
                  ('https other query', 'https://chatgpt.com/oauth/mcp-client-metadata.json', 'https://chatgpt.com/connector_platform_oauth_redirect?connector=other'),
                  ('http form of an https row', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'http://claude.ai/api/mcp/auth_callback'),
                  ('manual: loopback row', pg_temp.fixture('confidential_client_id'), 'http://localhost/callback'),
                  ('manual: loopback with port', pg_temp.fixture('confidential_client_id'), 'http://localhost:5000/callback'),
                  ('claude: loopback row', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'http://localhost/callback'),
                  ('claude: loopback with port', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'http://localhost:5000/callback'),
                  ('chatgpt: loopback', 'https://chatgpt.com/oauth/mcp-client-metadata.json', 'http://localhost/callback'),
                  ('claude_code: userinfo', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://user@localhost/callback'),
                  ('claude_code: userinfo with port', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://user:secret@localhost:5000/callback'),
                  ('claude_code: query', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost:5000/callback?code=x'),
                  ('claude_code: fragment', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost:5000/callback#x'),
                  ('claude_code: 127.0.0.1 suffix host', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://127.0.0.1.evil.example/oauth/callback'),
                  ('claude_code: localhost suffix host', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost.evil.example/callback'),
                  ('claude_code: other loopback address', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://127.0.0.2/oauth/callback'),
                  ('claude_code: IPv6 loopback', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://[::1]:5000/callback'),
                  ('claude_code: upper-case host', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://LOCALHOST/callback'),
                  ('claude_code: other host of the rows', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://127.0.0.1:5000/callback'),
                  ('claude_code: other path', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost:5000/other'),
                  ('claude_code: trailing slash', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost:5000/callback/'),
                  ('claude_code: port 0', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost:0/callback'),
                  ('claude_code: port 65536', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost:65536/callback'),
                  ('claude_code: port 99999', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://127.0.0.1:99999/oauth/callback'),
                  ('claude_code: six-digit port', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost:123456/callback'),
                  ('claude_code: empty port', 'https://claude.ai/oauth/claude-code-client-metadata', 'http://localhost:/callback'),
                  ('claude_code: https loopback', 'https://claude.ai/oauth/claude-code-client-metadata', 'https://localhost/callback')
          ) as cases(label, client_id, redirect_uri)
         where public._molip_oauth_redirect_allowed(cases.client_id, cases.redirect_uri)
               is distinct from false
    ),
    '{}'::text[],
    'every other redirect is refused, including userinfo, query, fragment, look-alike hosts and invalid ports'
);

select lives_ok(
    $$
    select pg_temp.open_request(
        'https://claude.ai/oauth/claude-code-client-metadata',
        'http://localhost:54321/callback',
        'loopback-port-state'
    )
    $$,
    'the authorization endpoint accepts a Claude Code loopback redirect on a run-time port'
);

select throws_ok(
    $$
    select pg_temp.open_request(
        'https://claude.ai/oauth/claude-code-client-metadata',
        'http://127.0.0.1.evil.example/oauth/callback',
        'loopback-evil-state'
    )
    $$,
    '42501',
    'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed',
    'the authorization endpoint refuses a look-alike loopback host'
);

-- A loopback row of the full 2048 characters: a request on a port is longer
-- than the row, and longer than an authorization request may store.
insert into public.oauth_action_client_redirect_uris(client_id, redirect_uri)
values (
    'https://claude.ai/oauth/claude-code-client-metadata',
    'http://localhost/' || repeat('p', 2031)
);

select is(
    array[
        public._molip_oauth_redirect_allowed(
            'https://claude.ai/oauth/claude-code-client-metadata',
            'http://localhost/' || repeat('p', 2031)
        ),
        public._molip_oauth_redirect_allowed(
            'https://claude.ai/oauth/claude-code-client-metadata',
            'http://localhost:5000/' || repeat('p', 2031)
        )
    ],
    array[true, false],
    'a loopback request of 2048 characters matches and a longer one on a port is refused'
);

select throws_ok(
    $$
    select pg_temp.open_request(
        'https://claude.ai/oauth/claude-code-client-metadata',
        'http://localhost:5000/' || repeat('p', 2031),
        'loopback-long-state'
    )
    $$,
    '42501',
    'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed',
    'the authorization endpoint refuses a loopback redirect over 2048 characters as an invalid client'
);

delete from public.oauth_action_client_redirect_uris as allowed
 where allowed.client_id = 'https://claude.ai/oauth/claude-code-client-metadata'
   and char_length(allowed.redirect_uri) = 2048;

select lives_ok(
    format(
        $sql$
        select pg_temp.open_request(%L, 'https://chatgpt.com/connector/oauth/extra', 'manual-extra-state')
        $sql$,
        pg_temp.fixture('confidential_client_id')
    ),
    'a manual client may use an extra registered https redirect'
);

select throws_ok(
    format(
        $sql$
        select pg_temp.open_request(%L, 'http://localhost:5000/callback', 'manual-loopback-state')
        $sql$,
        pg_temp.fixture('confidential_client_id')
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed',
    'a manual client never gets a loopback redirect'
);

-- ---------------------------------------------------------------------------
-- Authorization requests
-- ---------------------------------------------------------------------------

select throws_ok(
    $$
    select public.api_oauth_create_authorization_request(
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'https://claude.ai/api/mcp/auth_callback',
        'code',
        'no-pkce-state',
        'roadmap.write',
        null,
        null
    )
    $$,
    '22023',
    'MOLIP_VALIDATION: OAuth authorization request is invalid',
    'a public client must send PKCE'
);

select throws_ok(
    $$
    select public.api_oauth_create_authorization_request(
        'https://claude.ai/oauth/unknown-client',
        'https://claude.ai/api/mcp/auth_callback',
        'code',
        'no-pkce-state',
        'roadmap.write',
        null,
        null
    )
    $$,
    '42501',
    'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed',
    'the client check runs before the public PKCE rule'
);

update public.oauth_action_clients as client
   set enabled = false
 where client.client_id = 'https://chatgpt.com/oauth/mcp-client-metadata.json';

select throws_ok(
    format(
        $sql$
        select public.api_oauth_create_authorization_request(
            'https://chatgpt.com/oauth/mcp-client-metadata.json',
            'https://chatgpt.com/connector_platform_oauth_redirect?connector=molip',
            'code',
            'disabled-state',
            'roadmap.write',
            %L,
            'S256'
        )
        $sql$,
        pg_temp.challenge('molip-public-pkce-verifier-0123456789012345678901234567890123')
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed',
    'a disabled metadata client cannot start an authorization'
);

update public.oauth_action_clients as client
   set enabled = true
 where client.client_id = 'https://chatgpt.com/oauth/mcp-client-metadata.json';

do $queue_client$
begin
    perform public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/queue-client',
        'claude',
        array['https://claude.ai/api/mcp/queue_callback'],
        3600
    );
end
$queue_client$;

select lives_ok(
    $queue$
    do $block$
    begin
        for attempt in 1..500 loop
            perform pg_temp.open_request(
                'https://claude.ai/oauth/queue-client',
                'https://claude.ai/api/mcp/queue_callback',
                'queue-state-' || attempt::text
            );
        end loop;
    end
    $block$
    $queue$,
    'five hundred unclaimed requests fit in a metadata client queue'
);

select is(
    (
        select count(*)::integer
          from public.oauth_action_authorizations as auth_request
         where auth_request.client_id = 'https://claude.ai/oauth/queue-client'
           and auth_request.status = 'pending'
           and auth_request.user_id is null
    ),
    500,
    'a metadata client queue holds 500 requests instead of the manual 100'
);

do $queue_replacement$
begin
    perform pg_temp.remember(
        'queue_replacement_id',
        pg_temp.open_request(
            'https://claude.ai/oauth/queue-client',
            'https://claude.ai/api/mcp/queue_callback',
            'queue-state-replacement'
        )::text
    );
end
$queue_replacement$;

select ok(
    (
        select count(*) = 500
          from public.oauth_action_authorizations as auth_request
         where auth_request.client_id = 'https://claude.ai/oauth/queue-client'
    )
    and exists (
        select 1
          from public.oauth_action_authorizations as auth_request
         where auth_request.authorization_id = pg_temp.fixture('queue_replacement_id')::uuid
    )
    and not exists (
        select 1
          from public.oauth_action_authorizations as auth_request
         where auth_request.client_id = 'https://claude.ai/oauth/queue-client'
           and auth_request.state = 'queue-state-1'
    )
    and exists (
        select 1
          from public.oauth_action_authorizations as auth_request
         where auth_request.client_id = 'https://claude.ai/oauth/queue-client'
           and auth_request.state = 'queue-state-2'
    ),
    'the 501st request replaces the oldest unclaimed request of a metadata client'
);

delete from public.oauth_action_authorizations
 where client_id = 'https://claude.ai/oauth/queue-client';

update public.oauth_action_clients as client
   set metadata_expires_at = clock_timestamp() - interval '23 hours'
 where client.client_id = 'https://claude.ai/oauth/queue-client';

select lives_ok(
    $$
    select pg_temp.open_request(
        'https://claude.ai/oauth/queue-client',
        'https://claude.ai/api/mcp/queue_callback',
        'grace-state'
    )
    $$,
    'a metadata client stays usable for a day after its cache expired'
);

update public.oauth_action_clients as client
   set metadata_expires_at = clock_timestamp() - interval '25 hours'
 where client.client_id = 'https://claude.ai/oauth/queue-client';

select throws_ok(
    $$
    select pg_temp.open_request(
        'https://claude.ai/oauth/queue-client',
        'https://claude.ai/api/mcp/queue_callback',
        'stale-state'
    )
    $$,
    '42501',
    'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed',
    'a metadata client more than a day past its cache expiry is refused'
);

-- ---------------------------------------------------------------------------
-- Public client flow: approval, token attempts, exchange, refresh
-- ---------------------------------------------------------------------------

do $flow_request$
begin
    perform pg_temp.remember(
        'flow_authorization_id',
        pg_temp.open_request(
            'https://claude.ai/oauth/mcp-oauth-client-metadata',
            'https://claude.ai/api/mcp/auth_callback',
            'public-flow-state'
        )::text
    );
end
$flow_request$;

select set_config('request.jwt.claim.sub', 'ba111111-1111-4111-8111-111111111111', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
    'request.jwt.claims',
    '{"sub":"ba111111-1111-4111-8111-111111111111","role":"authenticated","app_metadata":{"provider":"google","providers":["google"]}}',
    true
);
set local role authenticated;

select is(
    public.api_oauth_authorization_details(
        (select value::uuid from pg_temp.public_client_fixtures where name = 'flow_authorization_id')
    ) -> 'client',
    jsonb_build_object(
        'id', 'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'name', 'Claude',
        'uri', 'https://claude.ai',
        'logo_uri', null
    ),
    'the consent screen shows the vendor name and the client origin'
);

insert into pg_temp.public_client_fixtures(name, value)
select 'flow_approval', approval.body::text
  from (
      select public.api_oauth_approve_authorization(
          (select value::uuid from pg_temp.public_client_fixtures where name = 'flow_authorization_id')
      ) as body
  ) as approval;

reset role;

select is(
    pg_temp.fixture('flow_approval')::jsonb ->> 'redirect_uri',
    'https://claude.ai/api/mcp/auth_callback',
    'approval returns to the registered redirect URI'
);

do $flow_code$
begin
    perform pg_temp.remember('flow_code', pg_temp.fixture('flow_approval')::jsonb ->> 'code');
end
$flow_code$;

-- Codes outside 16 to 512 characters are never looked up, even when a stored
-- hash would match one, so they land in the invalid bucket below.
insert into public.oauth_action_authorizations(
    client_id, redirect_uri, state, scope, code_challenge, code_challenge_method,
    user_id, status, authorization_code_hash, decided_at, code_expires_at
)
select
    'https://claude.ai/oauth/mcp-oauth-client-metadata',
    'https://claude.ai/api/mcp/auth_callback',
    'odd-length-code-state',
    'roadmap.write',
    pg_temp.challenge('molip-public-pkce-verifier-0123456789012345678901234567890123'),
    'S256',
    'ba111111-1111-4111-8111-111111111111',
    'approved',
    public._molip_oauth_hash(codes.code),
    clock_timestamp(),
    clock_timestamp() + interval '5 minutes'
  from (values ('short-code'), (repeat('x', 513))) as codes(code);

select is(
    (
        select coalesce(array_agg(cases.label order by cases.label), '{}'::text[])
          from (
              values
                  ('unknown code', 'https://claude.ai/oauth/mcp-oauth-client-metadata'::text, 'authorization_code'::text, 'molip_code_unknown_public_code_000000000000'::text),
                  ('code sent as a refresh token', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'refresh_token', pg_temp.fixture('flow_code')),
                  ('unknown grant type', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'client_credentials', pg_temp.fixture('flow_code')),
                  ('code of another public client', 'https://chatgpt.com/oauth/mcp-client-metadata.json', 'authorization_code', pg_temp.fixture('flow_code')),
                  ('confidential client', pg_temp.fixture('confidential_client_id'), 'authorization_code', pg_temp.fixture('flow_code')),
                  ('credential shorter than 16', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'authorization_code', 'short-code'),
                  ('credential longer than 512', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'authorization_code', repeat('x', 513)),
                  ('credential missing', 'https://claude.ai/oauth/mcp-oauth-client-metadata', 'authorization_code', null),
                  ('client missing', null, 'authorization_code', pg_temp.fixture('flow_code'))
          ) as cases(label, client_id, grant_type, credential)
         where pg_temp.attempt_outcome(cases.client_id, cases.grant_type, cases.credential)
               is distinct from 'ok'
    ),
    '{}'::text[],
    'token attempts without a real credential of the named public client are recorded'
);

update public.oauth_action_clients as client
   set enabled = false
 where client.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata';

select is(
    pg_temp.attempt_outcome(
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'authorization_code',
        pg_temp.fixture('flow_code')
    ),
    'ok',
    'a code attempt for a disabled client is recorded'
);

update public.oauth_action_clients as client
   set enabled = true
 where client.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata';

select is(
    array[
        pg_temp.bucket_size('invalid'),
        (select count(*)::integer from public.oauth_action_token_attempts)
    ],
    array[10, 10],
    'all ten attempts without a real credential land in the shared invalid bucket'
);

select lives_ok(
    $fill$
    do $block$
    begin
        for attempt in 1..50 loop
            perform public.api_oauth_record_public_token_attempt(
                'https://claude.ai/oauth/mcp-oauth-client-metadata',
                'authorization_code',
                'molip_code_unknown_public_code_' || lpad(attempt::text, 12, '0')
            );
        end loop;
    end
    $block$
    $fill$,
    'sixty attempts without a real credential fit in the invalid bucket'
);

select throws_ok(
    $$
    select public.api_oauth_record_public_token_attempt(
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'authorization_code',
        'molip_code_unknown_public_code_one_more'
    )
    $$,
    'P0001',
    'MOLIP_OAUTH_RATE_LIMIT: Too many token requests',
    'the sixty-first attempt without a real credential is rate-limited'
);

select lives_ok(
    format(
        $fill$
        do $block$
        begin
            for attempt in 1..10 loop
                perform public.api_oauth_record_public_token_attempt(
                    'https://claude.ai/oauth/mcp-oauth-client-metadata',
                    'authorization_code',
                    %L
                );
            end loop;
        end
        $block$
        $fill$,
        pg_temp.fixture('flow_code')
    ),
    'a real code keeps ten attempts of its own while the public client ID floods the invalid bucket'
);

select throws_ok(
    format(
        'select public.api_oauth_record_public_token_attempt(%L, %L, %L)',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'authorization_code',
        pg_temp.fixture('flow_code')
    ),
    'P0001',
    'MOLIP_OAUTH_RATE_LIMIT: Too many token requests',
    'the eleventh attempt with one real code is rate-limited'
);

select is(
    pg_temp.bucket_size(
        'public:https://claude.ai/oauth/mcp-oauth-client-metadata:'
        || encode(public._molip_oauth_hash(pg_temp.fixture('flow_code')), 'hex')
    ),
    10,
    'a real credential bucket is keyed by the client and the credential hash'
);

select ok(
    not exists (
        select 1
          from public.oauth_action_token_attempts as attempt
         where attempt.client_id_hash = public._molip_oauth_hash(pg_temp.fixture('flow_code'))
    ),
    'attempt rows never hold the credential hash itself'
);

select throws_ok(
    format(
        'select public.api_oauth_record_token_attempt(%L, %L)',
        pg_temp.fixture('confidential_client_id'),
        'molip_secret_wrong_012345678901234567890123'
    ),
    'P0001',
    'MOLIP_OAUTH_RATE_LIMIT: Too many token requests',
    'failed confidential attempts share the same bounded invalid bucket'
);

select lives_ok(
    format(
        'select public.api_oauth_record_token_attempt(%L, %L)',
        pg_temp.fixture('confidential_client_id'),
        pg_temp.fixture('confidential_client_secret')
    ),
    'a confidential client with its secret keeps its own bucket'
);

select throws_ok(
    format(
        'select public.api_oauth_exchange_authorization_code(%L, %L, %L, %L, %L)',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'molip_secret_guess_012345678901234567890123',
        pg_temp.fixture('flow_code'),
        'https://claude.ai/api/mcp/auth_callback',
        'molip-public-pkce-verifier-0123456789012345678901234567890123'
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed',
    'a public client cannot use the secret-based code exchange'
);

select throws_ok(
    format(
        'select public.api_oauth_exchange_public_authorization_code(%L, %L, %L, %L)',
        pg_temp.fixture('confidential_client_id'),
        pg_temp.fixture('flow_code'),
        'https://claude.ai/api/mcp/auth_callback',
        'molip-public-pkce-verifier-0123456789012345678901234567890123'
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed',
    'a confidential client cannot use the secret-free code exchange'
);

select throws_ok(
    format(
        'select public.api_oauth_exchange_public_authorization_code(%L, %L, %L, null)',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        pg_temp.fixture('flow_code'),
        'https://claude.ai/api/mcp/auth_callback'
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'a public code exchange without a verifier fails'
);

select throws_ok(
    format(
        'select public.api_oauth_exchange_public_authorization_code(%L, %L, %L, %L)',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        pg_temp.fixture('flow_code'),
        'https://claude.ai/api/mcp/auth_callback',
        'molip-wrong-pkce-verifier-0123456789012345678901234567890123'
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'a public code exchange with a wrong verifier fails'
);

select throws_ok(
    format(
        'select public.api_oauth_exchange_public_authorization_code(%L, %L, %L, %L)',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        pg_temp.fixture('flow_code'),
        'https://claude.ai/api/mcp/auth_callback',
        'short-verifier'
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'a public code exchange with a malformed verifier fails'
);

select throws_ok(
    format(
        'select public.api_oauth_exchange_public_authorization_code(%L, %L, %L, %L)',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        pg_temp.fixture('flow_code'),
        'https://claude.ai/api/mcp/other_callback',
        'molip-public-pkce-verifier-0123456789012345678901234567890123'
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'a public code exchange needs the redirect URI of the request'
);

select throws_ok(
    format(
        'select public.api_oauth_exchange_public_authorization_code(%L, %L, %L, %L)',
        'https://chatgpt.com/oauth/mcp-client-metadata.json',
        pg_temp.fixture('flow_code'),
        'https://claude.ai/api/mcp/auth_callback',
        'molip-public-pkce-verifier-0123456789012345678901234567890123'
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'another public client cannot redeem the code'
);

do $flow_exchange$
begin
    perform pg_temp.remember(
        'flow_tokens',
        public.api_oauth_exchange_public_authorization_code(
            'https://claude.ai/oauth/mcp-oauth-client-metadata',
            pg_temp.fixture('flow_code'),
            'https://claude.ai/api/mcp/auth_callback',
            'molip-public-pkce-verifier-0123456789012345678901234567890123'
        )::text
    );
end
$flow_exchange$;

select ok(
    (
        select (body ->> 'access_token') ~ '^molip_at_[A-Za-z0-9_-]+$'
           and (body ->> 'refresh_token') ~ '^molip_rt_[A-Za-z0-9_-]+$'
           and body ->> 'token_type' = 'Bearer'
           and (body ->> 'expires_in')::integer = 3600
           and body ->> 'scope' = 'roadmap.write'
           and (select count(*) from jsonb_object_keys(body)) = 5
          from (select pg_temp.fixture('flow_tokens')::jsonb as body) as response
    ),
    'the public exchange returns the same token response shape as the confidential one'
);

select throws_ok(
    format(
        'select public.api_oauth_exchange_public_authorization_code(%L, %L, %L, %L)',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        pg_temp.fixture('flow_code'),
        'https://claude.ai/api/mcp/auth_callback',
        'molip-public-pkce-verifier-0123456789012345678901234567890123'
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'a public authorization code cannot be exchanged twice'
);

select ok(
    (
        select auth_request.status = 'consumed' and auth_request.consumed_at is not null
          from public.oauth_action_authorizations as auth_request
         where auth_request.authorization_id = pg_temp.fixture('flow_authorization_id')::uuid
    )
    and (
        select count(*) = 1 and min(grant_row.slot) = 0
          from public.oauth_action_grants as grant_row
         where grant_row.user_id = 'ba111111-1111-4111-8111-111111111111'
           and grant_row.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
           and grant_row.revoked_at is null
    ),
    'the exchange consumes the code and opens one grant in the first slot'
);

select ok(
    not exists (
        select 1 from public.oauth_action_clients as client
         where strpos(row_to_json(client)::text, pg_temp.fixture('flow_tokens')::jsonb ->> 'access_token') > 0
    )
    and not exists (
        select 1 from public.oauth_action_authorizations as auth_request
         where strpos(row_to_json(auth_request)::text, pg_temp.fixture('flow_code')) > 0
    )
    and not exists (
        select 1 from public.oauth_action_access_tokens as access_row
         where strpos(row_to_json(access_row)::text, pg_temp.fixture('flow_tokens')::jsonb ->> 'access_token') > 0
    )
    and not exists (
        select 1 from public.oauth_action_refresh_tokens as refresh_row
         where strpos(row_to_json(refresh_row)::text, pg_temp.fixture('flow_tokens')::jsonb ->> 'refresh_token') > 0
    )
    and exists (
        select 1 from public.oauth_action_access_tokens as access_row
         where access_row.token_hash =
               public._molip_oauth_hash(pg_temp.fixture('flow_tokens')::jsonb ->> 'access_token')
    ),
    'public codes and tokens are stored only as hashes'
);

select is(
    public._molip_mcp_user(pg_temp.fixture('flow_tokens')::jsonb ->> 'access_token'),
    'ba111111-1111-4111-8111-111111111111'::uuid,
    'a public access token resolves to the approving user'
);

select throws_ok(
    format(
        'select public.api_oauth_refresh_access_token(%L, %L, %L, null)',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'molip_secret_guess_012345678901234567890123',
        pg_temp.fixture('flow_tokens')::jsonb ->> 'refresh_token'
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed',
    'a public client cannot use the secret-based refresh'
);

select throws_ok(
    format(
        'select public.api_oauth_refresh_public_access_token(%L, %L, null)',
        pg_temp.fixture('confidential_client_id'),
        pg_temp.fixture('flow_tokens')::jsonb ->> 'refresh_token'
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed',
    'a confidential client cannot use the secret-free refresh'
);

select throws_ok(
    format(
        'select public.api_oauth_refresh_public_access_token(%L, %L, null)',
        'https://chatgpt.com/oauth/mcp-client-metadata.json',
        pg_temp.fixture('flow_tokens')::jsonb ->> 'refresh_token'
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'a refresh token works only for the public client it was issued to'
);

select throws_ok(
    format(
        'select public.api_oauth_refresh_public_access_token(%L, %L, %L)',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        pg_temp.fixture('flow_tokens')::jsonb ->> 'refresh_token',
        'email'
    ),
    '22023',
    'MOLIP_OAUTH_INVALID_SCOPE: Requested scope is invalid',
    'a public refresh cannot widen the scope'
);

select throws_ok(
    $$
    select public.api_oauth_refresh_public_access_token(
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'molip_rt_unknown_public_refresh_0123456789',
        null
    )
    $$,
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'an unknown refresh token fails'
);

do $flow_rotation$
begin
    perform pg_temp.remember(
        'rotated_tokens',
        public.api_oauth_refresh_public_access_token(
            'https://claude.ai/oauth/mcp-oauth-client-metadata',
            pg_temp.fixture('flow_tokens')::jsonb ->> 'refresh_token',
            'roadmap.write'
        )::text
    );
end
$flow_rotation$;

select ok(
    (
        select (rotated ->> 'access_token') ~ '^molip_at_'
           and (rotated ->> 'refresh_token') ~ '^molip_rt_'
           and rotated ->> 'access_token' <> original ->> 'access_token'
           and rotated ->> 'refresh_token' <> original ->> 'refresh_token'
           and rotated ->> 'token_type' = 'Bearer'
           and (rotated ->> 'expires_in')::integer = 3600
          from (
              select
                  pg_temp.fixture('rotated_tokens')::jsonb as rotated,
                  pg_temp.fixture('flow_tokens')::jsonb as original
          ) as tokens
    )
    and not exists (
        select 1 from public.oauth_action_access_tokens as access_row
         where access_row.token_hash =
               public._molip_oauth_hash(pg_temp.fixture('flow_tokens')::jsonb ->> 'access_token')
    )
    and exists (
        select 1 from public.oauth_action_refresh_tokens as refresh_row
         where refresh_row.token_hash =
               public._molip_oauth_hash(pg_temp.fixture('flow_tokens')::jsonb ->> 'refresh_token')
           and refresh_row.consumed_at is not null
    )
    and exists (
        select 1 from public.oauth_action_refresh_tokens as refresh_row
         where refresh_row.token_hash =
               public._molip_oauth_hash(pg_temp.fixture('rotated_tokens')::jsonb ->> 'refresh_token')
           and refresh_row.consumed_at is null
    )
    and pg_temp.grant_of(pg_temp.fixture('rotated_tokens')::jsonb ->> 'access_token')
        = (
            select refresh_row.grant_id from public.oauth_action_refresh_tokens as refresh_row
             where refresh_row.token_hash =
                   public._molip_oauth_hash(pg_temp.fixture('flow_tokens')::jsonb ->> 'refresh_token')
        ),
    'a public refresh rotates both tokens within the same grant'
);

select is(
    pg_temp.attempt_outcome(
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'refresh_token',
        pg_temp.fixture('flow_tokens')::jsonb ->> 'refresh_token'
    ),
    'ok',
    'a consumed refresh token still counts as a real credential, so its replay reaches reuse detection'
);

select is(
    pg_temp.bucket_size(
        'public:https://claude.ai/oauth/mcp-oauth-client-metadata:'
        || encode(public._molip_oauth_hash(pg_temp.fixture('flow_tokens')::jsonb ->> 'refresh_token'), 'hex')
    ),
    1,
    'a refresh token attempt is counted in its own bucket'
);

select is(
    public.api_import_mcp_roadmap_oauth(
        pg_temp.fixture('rotated_tokens')::jsonb ->> 'access_token',
        pg_temp.roadmap('Public client roadmap'),
        'oauth-public-save-0001'
    ) -> 'created',
    '{"stages":1,"tasks":1}'::jsonb,
    'a public client token saves a roadmap'
);

select is(
    pg_temp.claim_client(),
    'https://claude.ai/oauth/mcp-oauth-client-metadata',
    'a public save names the client the token was issued to'
);

select is(
    public.api_oauth_refresh_public_access_token(
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        pg_temp.fixture('flow_tokens')::jsonb ->> 'refresh_token',
        null
    ),
    '{"error":"invalid_grant"}'::jsonb,
    'replaying a consumed public refresh token returns the committed invalid_grant marker'
);

select ok(
    (
        select grant_row.revoked_at is not null
          from public.oauth_action_grants as grant_row
         where grant_row.grant_id =
               (select refresh_grant.grant_id from public.oauth_action_grants as refresh_grant
                 where refresh_grant.user_id = 'ba111111-1111-4111-8111-111111111111'
                   and refresh_grant.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
                 order by refresh_grant.created_at
                 limit 1)
    )
    and not exists (
        select 1
          from public.oauth_action_access_tokens as access_row
          join public.oauth_action_grants as grant_row on grant_row.grant_id = access_row.grant_id
         where grant_row.user_id = 'ba111111-1111-4111-8111-111111111111'
           and grant_row.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
    )
    and not exists (
        select 1
          from public.oauth_action_refresh_tokens as refresh_row
          join public.oauth_action_grants as grant_row on grant_row.grant_id = refresh_row.grant_id
         where grant_row.user_id = 'ba111111-1111-4111-8111-111111111111'
           and grant_row.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
    ),
    'refresh replay revokes the grant and leaves no access or refresh token of the family'
);

select throws_ok(
    format(
        'select public._molip_mcp_user(%L)',
        pg_temp.fixture('rotated_tokens')::jsonb ->> 'access_token'
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_TOKEN: Invalid MCP token',
    'the access token of a replayed family stops working'
);

select throws_ok(
    format(
        'select public.api_oauth_refresh_public_access_token(%L, %L, null)',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        pg_temp.fixture('rotated_tokens')::jsonb ->> 'refresh_token'
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'the refresh token of a replayed family stops working'
);

-- Claude Code over a loopback redirect, with its run-time port.
do $loopback_flow$
begin
    perform pg_temp.remember(
        'loopback_approval',
        pg_temp.approve(
            'ba111111-1111-4111-8111-111111111111',
            pg_temp.open_request(
                'https://claude.ai/oauth/claude-code-client-metadata',
                'http://127.0.0.1:61234/oauth/callback',
                'loopback-flow-state'
            )
        )::text
    );
end
$loopback_flow$;

select is(
    pg_temp.fixture('loopback_approval')::jsonb ->> 'redirect_uri',
    'http://127.0.0.1:61234/oauth/callback',
    'approval returns to the loopback port the client asked for'
);

select is(
    pg_temp.attempt_outcome(
        'https://claude.ai/oauth/claude-code-client-metadata',
        'authorization_code',
        pg_temp.fixture('loopback_approval')::jsonb ->> 'code'
    ),
    'ok',
    'another real code has its own bucket while the invalid bucket is full'
);

select throws_ok(
    format(
        'select public.api_oauth_exchange_public_authorization_code(%L, %L, %L, %L)',
        'https://claude.ai/oauth/claude-code-client-metadata',
        pg_temp.fixture('loopback_approval')::jsonb ->> 'code',
        'http://127.0.0.1:61235/oauth/callback',
        'molip-public-pkce-verifier-0123456789012345678901234567890123'
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'the code exchange needs the loopback port of the authorization request'
);

select is(
    public.api_oauth_exchange_public_authorization_code(
        'https://claude.ai/oauth/claude-code-client-metadata',
        pg_temp.fixture('loopback_approval')::jsonb ->> 'code',
        'http://127.0.0.1:61234/oauth/callback',
        'molip-public-pkce-verifier-0123456789012345678901234567890123'
    ) ->> 'token_type',
    'Bearer',
    'a Claude Code client exchanges its code over the loopback redirect'
);

select is(
    pg_temp.attempt_outcome(
        'https://claude.ai/oauth/claude-code-client-metadata',
        'authorization_code',
        pg_temp.fixture('loopback_approval')::jsonb ->> 'code'
    ),
    'ok',
    'a consumed code attempt is still recorded while the invalid bucket is full'
);

select is(
    pg_temp.bucket_size(
        'public:https://claude.ai/oauth/claude-code-client-metadata:'
        || encode(public._molip_oauth_hash(pg_temp.fixture('loopback_approval')::jsonb ->> 'code'), 'hex')
    ),
    2,
    'a consumed code still counts as a real credential in its own bucket'
);

-- A code without a challenge never redeems on the public path. The PKCE
-- trigger blocks such rows for MCP-bound clients, so this one is unbound.
do $no_challenge$
begin
    perform public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/no-challenge-client',
        'claude',
        array['https://claude.ai/api/mcp/auth_callback'],
        3600
    );
    delete from public.oauth_action_endpoint_clients
     where client_id = 'https://claude.ai/oauth/no-challenge-client';
    insert into public.oauth_action_authorizations(
        client_id, redirect_uri, state, scope, user_id, status,
        authorization_code_hash, decided_at, code_expires_at
    ) values (
        'https://claude.ai/oauth/no-challenge-client',
        'https://claude.ai/api/mcp/auth_callback',
        'no-challenge-state',
        'roadmap.write',
        'ba111111-1111-4111-8111-111111111111',
        'approved',
        public._molip_oauth_hash('molip_code_no_challenge_0123456789012345678901'),
        clock_timestamp(),
        clock_timestamp() + interval '5 minutes'
    );
end
$no_challenge$;

select throws_ok(
    $$
    select public.api_oauth_exchange_public_authorization_code(
        'https://claude.ai/oauth/no-challenge-client',
        'molip_code_no_challenge_0123456789012345678901',
        'https://claude.ai/api/mcp/auth_callback',
        'molip-public-pkce-verifier-0123456789012345678901234567890123'
    )
    $$,
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'a public client code issued without a PKCE challenge never redeems'
);

delete from public.oauth_action_clients
 where client_id = 'https://claude.ai/oauth/no-challenge-client';

-- ---------------------------------------------------------------------------
-- A confidential and a public client on the MCP endpoint
-- ---------------------------------------------------------------------------

do $two_clients$
begin
    perform pg_temp.remember(
        'confidential_tokens',
        pg_temp.connect_confidential('ba333333-3333-4333-8333-333333333333', 'confidential-flow-state')::text
    );
    perform pg_temp.remember(
        'public_tokens',
        pg_temp.connect(
            'ba111111-1111-4111-8111-111111111111',
            'https://claude.ai/oauth/mcp-oauth-client-metadata',
            'https://claude.ai/api/mcp/auth_callback'
        )::text
    );
end
$two_clients$;

select ok(
    exists (
        select 1 from public.oauth_action_endpoint_clients as binding
         where binding.endpoint = 'mcp.roadmaps.create'
           and binding.client_id = pg_temp.fixture('confidential_client_id')
    )
    and exists (
        select 1 from public.oauth_action_endpoint_clients as binding
         where binding.endpoint = 'mcp.roadmaps.create'
           and binding.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
    ),
    'a confidential and a public client serve the MCP endpoint together'
);

select ok(
    pg_catalog.pg_get_functiondef('public.api_import_mcp_roadmap_oauth(text,jsonb,text)'::regprocedure)
        !~* 'into\s+strict',
    'the MCP save no longer requires exactly one MCP client'
);

select is(
    public.api_import_mcp_roadmap_oauth(
        pg_temp.fixture('confidential_tokens')::jsonb ->> 'access_token',
        pg_temp.roadmap('Confidential client roadmap'),
        'oauth-confidential-save-0001'
    ) -> 'created',
    '{"stages":1,"tasks":1}'::jsonb,
    'a confidential MCP token saves while a public client shares the endpoint'
);

select is(
    pg_temp.claim_client(),
    pg_temp.fixture('confidential_client_id'),
    'a confidential save names the confidential client'
);

select is(
    public.api_import_mcp_roadmap_oauth(
        pg_temp.fixture('public_tokens')::jsonb ->> 'access_token',
        pg_temp.roadmap('Second public roadmap'),
        'oauth-public-save-0002'
    ) -> 'created',
    '{"stages":1,"tasks":1}'::jsonb,
    'a public MCP token saves while a confidential client shares the endpoint'
);

select is(
    pg_temp.claim_client(),
    'https://claude.ai/oauth/mcp-oauth-client-metadata',
    'a public save names the public client'
);

update public.oauth_action_clients as client
   set enabled = false
 where client.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata';

select throws_ok(
    format(
        $sql$
        select public.api_import_mcp_roadmap_oauth(%L, %L::jsonb, 'oauth-public-save-disabled')
        $sql$,
        pg_temp.fixture('public_tokens')::jsonb ->> 'access_token',
        pg_temp.roadmap('Disabled public roadmap')
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_TOKEN: Invalid MCP token',
    'disabling the public client stops its tokens'
);

select is(
    public.api_import_mcp_roadmap_oauth(
        pg_temp.fixture('confidential_tokens')::jsonb ->> 'access_token',
        pg_temp.roadmap('Confidential roadmap two'),
        'oauth-confidential-save-0002'
    ) -> 'created',
    '{"stages":1,"tasks":1}'::jsonb,
    'disabling the public client leaves confidential tokens working'
);

update public.oauth_action_clients as client
   set enabled = true
 where client.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
update public.oauth_action_clients as client
   set enabled = false
 where client.client_id = pg_temp.fixture('confidential_client_id');

select throws_ok(
    format(
        $sql$
        select public.api_import_mcp_roadmap_oauth(%L, %L::jsonb, 'oauth-confidential-save-disabled')
        $sql$,
        pg_temp.fixture('confidential_tokens')::jsonb ->> 'access_token',
        pg_temp.roadmap('Disabled confidential roadmap')
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_TOKEN: Invalid MCP token',
    'disabling the confidential client stops its tokens'
);

select is(
    public.api_import_mcp_roadmap_oauth(
        pg_temp.fixture('public_tokens')::jsonb ->> 'access_token',
        pg_temp.roadmap('Public roadmap three'),
        'oauth-public-save-0003'
    ) -> 'created',
    '{"stages":1,"tasks":1}'::jsonb,
    'disabling the confidential client leaves public tokens working'
);

update public.oauth_action_clients as client
   set enabled = true
 where client.client_id = pg_temp.fixture('confidential_client_id');

select throws_ok(
    format(
        'select public.api_oauth_refresh_public_access_token(%L, %L, null)',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        pg_temp.fixture('confidential_tokens')::jsonb ->> 'refresh_token'
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'a confidential refresh token never refreshes on the public path'
);

-- ---------------------------------------------------------------------------
-- Active grant cap
-- ---------------------------------------------------------------------------

do $cap$
declare
    v_tokens jsonb;
begin
    for v_round in 1..6 loop
        v_tokens := pg_temp.connect(
            'ba222222-2222-4222-8222-222222222222',
            'https://claude.ai/oauth/mcp-oauth-client-metadata',
            'https://claude.ai/api/mcp/auth_callback'
        );
        perform pg_temp.remember('cap_access_' || v_round, v_tokens ->> 'access_token');
        perform pg_temp.remember('cap_refresh_' || v_round, v_tokens ->> 'refresh_token');
        perform pg_temp.remember(
            'cap_grant_' || v_round,
            pg_temp.grant_of(v_tokens ->> 'access_token')::text
        );
    end loop;
end
$cap$;

select is(
    (
        select array_agg(grant_row.slot order by grant_row.slot)
          from public.oauth_action_grants as grant_row
         where grant_row.user_id = 'ba222222-2222-4222-8222-222222222222'
           and grant_row.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
           and grant_row.revoked_at is null
    ),
    array[0, 1, 2, 3, 4]::smallint[],
    'a sixth connection keeps five active grants in distinct slots'
);

select ok(
    (
        select grant_row.revoked_at is not null
          from public.oauth_action_grants as grant_row
         where grant_row.grant_id = pg_temp.fixture('cap_grant_1')::uuid
    )
    and (
        select grant_row.revoked_at is null
          from public.oauth_action_grants as grant_row
         where grant_row.grant_id = pg_temp.fixture('cap_grant_2')::uuid
    )
    and (
        select grant_row.slot = 0 and grant_row.revoked_at is null
          from public.oauth_action_grants as grant_row
         where grant_row.grant_id = pg_temp.fixture('cap_grant_6')::uuid
    ),
    'the oldest grant is revoked and the newest takes its slot'
);

select throws_ok(
    format('select public._molip_mcp_user(%L)', pg_temp.fixture('cap_access_1')),
    '42501',
    'MOLIP_OAUTH_INVALID_TOKEN: Invalid MCP token',
    'the token of the revoked oldest grant stops working'
);

select throws_ok(
    format(
        'select public.api_oauth_refresh_public_access_token(%L, %L, null)',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        pg_temp.fixture('cap_refresh_1')
    ),
    'P0001',
    'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired',
    'the refresh token of the revoked oldest grant stops working'
);

select is(
    array[
        public._molip_mcp_user(pg_temp.fixture('cap_access_2')),
        public._molip_mcp_user(pg_temp.fixture('cap_access_6'))
    ],
    array[
        'ba222222-2222-4222-8222-222222222222'::uuid,
        'ba222222-2222-4222-8222-222222222222'::uuid
    ],
    'the remaining five connections keep working'
);

-- Expire a grant in the middle: revoking the oldest instead would also leave
-- five active grants, so only the slot and the oldest grant tell them apart.
update public.oauth_action_grants as grant_row
   set expires_at = clock_timestamp() - interval '1 second'
 where grant_row.grant_id = pg_temp.fixture('cap_grant_4')::uuid;

do $cap_expired$
declare
    v_tokens jsonb;
begin
    v_tokens := pg_temp.connect(
        'ba222222-2222-4222-8222-222222222222',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        'https://claude.ai/api/mcp/auth_callback'
    );
    perform pg_temp.remember('cap_grant_7', pg_temp.grant_of(v_tokens ->> 'access_token')::text);
end
$cap_expired$;

select ok(
    (
        select grant_row.revoked_at is not null
          from public.oauth_action_grants as grant_row
         where grant_row.grant_id = pg_temp.fixture('cap_grant_4')::uuid
    )
    and (
        select grant_row.revoked_at is null
          from public.oauth_action_grants as grant_row
         where grant_row.grant_id = pg_temp.fixture('cap_grant_2')::uuid
    )
    and (
        select new_grant.slot = expired_grant.slot
          from public.oauth_action_grants as new_grant,
               public.oauth_action_grants as expired_grant
         where new_grant.grant_id = pg_temp.fixture('cap_grant_7')::uuid
           and expired_grant.grant_id = pg_temp.fixture('cap_grant_4')::uuid
    )
    and (
        select count(*) = 5
          from public.oauth_action_grants as grant_row
         where grant_row.user_id = 'ba222222-2222-4222-8222-222222222222'
           and grant_row.client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
           and grant_row.revoked_at is null
    ),
    'an expired grant gives up its slot before the oldest active grant is revoked'
);

select throws_ok(
    $$
    insert into public.oauth_action_grants(user_id, client_id, slot)
    values (
        'ba222222-2222-4222-8222-222222222222',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        0
    )
    $$,
    '23505',
    'duplicate key value violates unique constraint "oauth_action_grants_one_active_slot_idx"',
    'the slot index refuses a second active grant in one slot'
);

select throws_ok(
    $$
    insert into public.oauth_action_grants(user_id, client_id, slot)
    values (
        'ba222222-2222-4222-8222-222222222222',
        'https://claude.ai/oauth/mcp-oauth-client-metadata',
        5
    )
    $$,
    '23514',
    'new row for relation "oauth_action_grants" violates check constraint "oauth_action_grants_slot"',
    'there is no sixth slot'
);

do $confidential_second$
begin
    perform pg_temp.remember(
        'confidential_tokens_2',
        pg_temp.connect_confidential('ba333333-3333-4333-8333-333333333333', 'confidential-second-state')::text
    );
end
$confidential_second$;

select ok(
    (
        select count(*) = 1 and min(grant_row.slot) = 0
          from public.oauth_action_grants as grant_row
         where grant_row.user_id = 'ba333333-3333-4333-8333-333333333333'
           and grant_row.client_id = pg_temp.fixture('confidential_client_id')
           and grant_row.revoked_at is null
    )
    and (
        select grant_row.revoked_at is not null
          from public.oauth_action_grants as grant_row
         where grant_row.grant_id =
               pg_temp.grant_of(pg_temp.fixture('confidential_tokens')::jsonb ->> 'access_token')
    ),
    'a confidential client keeps exactly one active grant per user'
);

select throws_ok(
    format(
        'insert into public.oauth_action_grants(user_id, client_id) values (%L, %L)',
        'ba333333-3333-4333-8333-333333333333',
        pg_temp.fixture('confidential_client_id')
    ),
    '23505',
    'duplicate key value violates unique constraint "oauth_action_grants_one_active_slot_idx"',
    'the database refuses a second active confidential grant'
);

select throws_ok(
    format(
        'select public._molip_mcp_user(%L)',
        pg_temp.fixture('confidential_tokens')::jsonb ->> 'access_token'
    ),
    '42501',
    'MOLIP_OAUTH_INVALID_TOKEN: Invalid MCP token',
    'the replaced confidential grant token stops working'
);

-- ---------------------------------------------------------------------------
-- Save-time account check
-- ---------------------------------------------------------------------------

do $account_connect$
begin
    perform pg_temp.remember(
        'account_tokens',
        pg_temp.connect(
            'ba444444-4444-4444-8444-444444444444',
            'https://claude.ai/oauth/mcp-oauth-client-metadata',
            'https://claude.ai/api/mcp/auth_callback'
        )::text
    );
end
$account_connect$;

select is(
    public.api_import_mcp_roadmap_oauth(
        pg_temp.fixture('account_tokens')::jsonb ->> 'access_token',
        pg_temp.roadmap('Account check roadmap'),
        'oauth-account-save-0001'
    ) -> 'created',
    '{"stages":1,"tasks":1}'::jsonb,
    'a Google-only account saves through a public client'
);

update auth.users
   set raw_app_meta_data = '{"provider":"google","providers":["google","email"]}'::jsonb
 where id = 'ba444444-4444-4444-8444-444444444444';

select throws_ok(
    format(
        $sql$
        select public.api_import_mcp_roadmap_oauth(%L, %L::jsonb, 'oauth-account-save-0002')
        $sql$,
        pg_temp.fixture('account_tokens')::jsonb ->> 'access_token',
        pg_temp.roadmap('Denied account roadmap')
    ),
    '42501',
    'MOLIP_FORBIDDEN: A Google-only Molip account is required',
    'an account that gained another sign-in method cannot save through MCP'
);

select ok(
    not exists (
        select 1 from public.projects as project
         where project.user_id = 'ba444444-4444-4444-8444-444444444444'
           and project.name = 'Denied account roadmap'
    )
    and not exists (
        select 1 from public.idempotency_keys as item
         where item.user_id = 'ba444444-4444-4444-8444-444444444444'
           and item.key = 'oauth-account-save-0002'
    ),
    'a refused save writes no project and no idempotency row'
);

select throws_ok(
    format(
        $sql$
        select public.api_import_mcp_roadmap_oauth(%L, %L::jsonb, 'oauth-account-save-0001')
        $sql$,
        pg_temp.fixture('account_tokens')::jsonb ->> 'access_token',
        pg_temp.roadmap('Account check roadmap')
    ),
    '42501',
    'MOLIP_FORBIDDEN: A Google-only Molip account is required',
    'the account check runs before a stored idempotent response is replayed'
);

select is(
    (
        select coalesce(array_agg(cases.label order by cases.label), '{}'::text[])
          from (
              values
                  ('google only', '{"provider":"google","providers":["google"]}'::jsonb, true),
                  ('google plus email', '{"provider":"google","providers":["google","email"]}', false),
                  ('email plus google', '{"provider":"google","providers":["email","google"]}', false),
                  ('email only', '{"provider":"email","providers":["email"]}', false),
                  ('providers as a string', '{"provider":"google","providers":"google"}', false),
                  ('provider only', '{"provider":"google"}', false),
                  ('providers only', '{"providers":["google"]}', false),
                  ('empty metadata', '{}', false),
                  ('no metadata', null, false)
          ) as cases(label, metadata, expected)
         where pg_temp.account_rules(cases.metadata)
               is distinct from format('web=%s stored=%s', cases.expected, cases.expected)
    ),
    '{}'::text[],
    'the stored account check decides exactly like the Google-only web session rule'
);

select ok(
    not public._molip_oauth_account_allowed('ba999999-9999-4999-8999-999999999999'),
    'a missing account is never allowed'
);

-- ---------------------------------------------------------------------------
-- Purge of unused metadata clients
-- ---------------------------------------------------------------------------

do $purge_fixtures$
begin
    perform public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/purge-unused', 'claude',
        array['https://claude.ai/api/mcp/auth_callback'], 3600
    );
    perform public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/purge-revoked-grant', 'claude',
        array['https://claude.ai/api/mcp/auth_callback'], 3600
    );
    perform public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/purge-recent', 'claude',
        array['https://claude.ai/api/mcp/auth_callback'], 3600
    );
    perform public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/purge-disabled', 'claude',
        array['https://claude.ai/api/mcp/auth_callback'], 3600
    );
    perform public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/purge-authorization', 'claude',
        array['https://claude.ai/api/mcp/auth_callback'], 3600
    );
    perform public.api_oauth_upsert_metadata_client(
        'https://claude.ai/oauth/purge-grant', 'claude',
        array['https://claude.ai/api/mcp/auth_callback'], 3600
    );
    perform pg_temp.open_request(
        'https://claude.ai/oauth/purge-authorization',
        'https://claude.ai/api/mcp/auth_callback',
        'purge-authorization-state'
    );
    insert into public.oauth_action_grants(user_id, client_id)
    values ('ba222222-2222-4222-8222-222222222222', 'https://claude.ai/oauth/purge-grant');
    insert into public.oauth_action_grants(user_id, client_id, revoked_at)
    values (
        'ba222222-2222-4222-8222-222222222222',
        'https://claude.ai/oauth/purge-revoked-grant',
        clock_timestamp()
    );
    update public.oauth_action_clients as client
       set metadata_expires_at = clock_timestamp() - interval '31 days'
     where client.client_id in (
         'https://claude.ai/oauth/purge-unused',
         'https://claude.ai/oauth/purge-revoked-grant',
         'https://claude.ai/oauth/purge-disabled',
         'https://claude.ai/oauth/purge-authorization',
         'https://claude.ai/oauth/purge-grant'
     );
    update public.oauth_action_clients as client
       set metadata_expires_at = clock_timestamp() - interval '29 days'
     where client.client_id = 'https://claude.ai/oauth/purge-recent';
    update public.oauth_action_clients as client
       set enabled = false
     where client.client_id = 'https://claude.ai/oauth/purge-disabled';
    perform pg_temp.remember('purge_result', public._molip_purge_expired_oauth_data()::text);
end
$purge_fixtures$;

select is(
    (
        select array_agg(keys.key order by keys.key)
          from jsonb_object_keys(pg_temp.fixture('purge_result')::jsonb) as keys(key)
    ),
    array[
        'access_tokens',
        'authorizations',
        'grants',
        'metadata_clients',
        'refresh_tokens',
        'token_attempts'
    ]::text[],
    'the purge keeps its five counters and adds metadata_clients'
);

select is(
    (pg_temp.fixture('purge_result')::jsonb ->> 'metadata_clients')::integer,
    2,
    'the purge removes the two unused metadata clients expired for over 30 days'
);

select is(
    (
        select array_agg(client.client_id order by client.client_id)
          from public.oauth_action_clients as client
         where client.client_id like 'https://claude.ai/oauth/purge-%'
    ),
    array[
        'https://claude.ai/oauth/purge-authorization',
        'https://claude.ai/oauth/purge-disabled',
        'https://claude.ai/oauth/purge-grant',
        'https://claude.ai/oauth/purge-recent'
    ]::text[],
    'disabled, still used and recently expired metadata clients stay'
);

select ok(
    not exists (
        select 1 from public.oauth_action_endpoint_clients as binding
         where binding.client_id in (
             'https://claude.ai/oauth/purge-unused',
             'https://claude.ai/oauth/purge-revoked-grant'
         )
    )
    and not exists (
        select 1 from public.oauth_action_client_redirect_uris as allowed
         where allowed.client_id in (
             'https://claude.ai/oauth/purge-unused',
             'https://claude.ai/oauth/purge-revoked-grant'
         )
    )
    and exists (
        select 1 from public.oauth_action_clients as client
         where client.client_id = 'https://claude.ai/oauth/manual-client'
    )
    and exists (
        select 1 from public.oauth_action_clients as client
         where client.client_id = pg_temp.fixture('confidential_client_id')
    ),
    'purged clients lose their binding and redirect rows while manual clients stay'
);

-- ---------------------------------------------------------------------------
-- Legal version helper (criterion 15)
-- ---------------------------------------------------------------------------
-- The held-back legal migration re-creates five functions with the version
-- literal replaced by public._molip_current_legal_version(). Reproduce that
-- state here and check that the OAuth paths of this migration still work.
-- Once the legal migration lands, the helper exists and no body contains the
-- literal, so these steps change nothing.

do $legal_helper$
declare
    v_function regprocedure;
    v_definition text;
begin
    if pg_catalog.to_regprocedure('public._molip_current_legal_version()') is null then
        create function public._molip_current_legal_version()
        returns text
        language sql
        immutable
        set search_path = pg_catalog
        as $helper$
            select '2026-08-02'::text
        $helper$;
    end if;

    foreach v_function in array array[
        'public.api_current_consent_status()',
        'public.api_record_current_consent(text,text,boolean,boolean,boolean)',
        'public.api_require_current_consent()',
        'public.api_oauth_approve_authorization(uuid)',
        'public.api_import_gpt_roadmap(jsonb,text)'
    ]::regprocedure[]
    loop
        v_definition := pg_catalog.pg_get_functiondef(v_function);
        if strpos(v_definition, '''2026-08-02''') > 0 then
            execute replace(
                v_definition,
                '''2026-08-02''',
                'public._molip_current_legal_version()'
            );
        end if;
    end loop;
end
$legal_helper$;

select ok(
    pg_catalog.pg_get_functiondef('public.api_oauth_approve_authorization(uuid)'::regprocedure)
        like '%public._molip_current_legal_version()%'
    and pg_catalog.pg_get_functiondef('public.api_import_gpt_roadmap(jsonb,text)'::regprocedure)
        like '%public._molip_current_legal_version()%'
    and not exists (
        select 1
          from pg_catalog.pg_proc as procedure
         where procedure.oid in (
             'public.api_current_consent_status()'::regprocedure,
             'public.api_record_current_consent(text,text,boolean,boolean,boolean)'::regprocedure,
             'public.api_require_current_consent()'::regprocedure,
             'public.api_oauth_approve_authorization(uuid)'::regprocedure,
             'public.api_import_gpt_roadmap(jsonb,text)'::regprocedure
         )
           and strpos(procedure.prosrc, '''2026-08-02''') > 0
    )
    and has_function_privilege('authenticated', 'public.api_oauth_approve_authorization(uuid)', 'EXECUTE'),
    'the approval and import bodies read the legal version helper as the legal migration defines them'
);

do $legal_flows$
begin
    perform pg_temp.remember(
        'legal_public_tokens',
        pg_temp.connect(
            'ba555555-5555-4555-8555-555555555555',
            'https://claude.ai/oauth/mcp-oauth-client-metadata',
            'https://claude.ai/api/mcp/auth_callback'
        )::text
    );
    perform pg_temp.remember(
        'legal_confidential_tokens',
        pg_temp.connect_confidential('ba555555-5555-4555-8555-555555555555', 'legal-confidential-state')::text
    );
end
$legal_flows$;

select is(
    public.api_import_mcp_roadmap_oauth(
        pg_temp.fixture('legal_public_tokens')::jsonb ->> 'access_token',
        pg_temp.roadmap('Legal helper public roadmap'),
        'oauth-legal-save-0001'
    ) -> 'created',
    '{"stages":1,"tasks":1}'::jsonb,
    'with the legal helper, a public approval, exchange and save still pass'
);

select is(
    public.api_import_mcp_roadmap_oauth(
        pg_temp.fixture('legal_confidential_tokens')::jsonb ->> 'access_token',
        pg_temp.roadmap('Legal helper confidential roadmap'),
        'oauth-legal-save-0002'
    ) -> 'created',
    '{"stages":1,"tasks":1}'::jsonb,
    'with the legal helper, a confidential MCP save still passes'
);

select * from finish();
rollback;
