-- Let the MCP endpoint accept several OAuth clients, including public clients
-- identified by a client ID metadata document, without changing anything the
-- deployed Edge Function relies on.
--
-- Dark deploy: this migration inserts no clients, redirect URIs or endpoint
-- bindings. Until the Edge Function calls api_oauth_upsert_metadata_client,
-- every client is a manual confidential client without extra redirect rows,
-- and every redefined function behaves for those clients exactly as before.
-- The secret-based exchange and refresh RPCs are not redefined at all: they
-- already reject a client whose secret hash is NULL, so public clients get
-- their own functions and the confidential paths stay byte-for-byte the same.
--
--   * oauth_action_clients gains client_type, registration, vendor and
--     metadata_expires_at. A metadata-document client is public, has no
--     secret hash, and keeps its redirect URIs in a separate table.
--   * oauth_action_client_redirect_uris holds exact redirect URIs per client.
--   * oauth_action_endpoint_clients is keyed by client_id, so several clients
--     can serve the MCP endpoint while the GPT endpoint keeps one client.
--   * The active-grant cap moves from a unique index on (user, client) to one
--     on (user, client, slot). The confidential exchange never sets a slot,
--     so a confidential client still has exactly one active grant; the public
--     exchange fills slots 0-4, so a public client has at most five.
--   * Every foreign key on the OAuth tables gets an index on its column.

begin;

-- Take every table lock up front, so no lock is upgraded halfway through and
-- a deploy blocked by a long-running request gives up after five seconds
-- instead of queueing every OAuth request behind it. No single table order
-- matches every request path: authorize goes clients, the PKCE trigger's
-- binding lookup, authorizations; a token lookup goes access tokens, grants,
-- clients; the purge and revoke-all paths differ again. A deploy can
-- therefore still end in a deadlock or the lock timeout. Either way the whole
-- migration rolls back atomically and is simply re-run. The tables are small:
-- no statement below rewrites one.
set local lock_timeout = '5s';
lock table public.oauth_action_clients in access exclusive mode;
lock table public.oauth_action_endpoint_clients in access exclusive mode;
lock table public.oauth_action_authorizations in share mode;
lock table public.oauth_action_grants in access exclusive mode;
lock table public.oauth_action_access_tokens in share mode;

-- The existing checks on client_secret_hash and redirect_uri pass on NULL, so
-- only the shape constraint decides which columns a kind of client must have.
alter table public.oauth_action_clients
    alter column client_secret_hash drop not null,
    alter column redirect_uri drop not null,
    add column client_type text not null default 'confidential',
    add column registration text not null default 'manual',
    add column vendor text,
    add column metadata_expires_at timestamptz,
    add constraint oauth_action_clients_client_type
        check (client_type in ('confidential', 'public')),
    add constraint oauth_action_clients_registration
        check (registration in ('manual', 'metadata_document')),
    add constraint oauth_action_clients_vendor
        check (vendor in ('chatgpt', 'claude', 'claude_code')),
    add constraint oauth_action_clients_registration_shape check (
        (
            registration = 'manual'
            and client_type = 'confidential'
            and client_secret_hash is not null
            and redirect_uri is not null
            and vendor is null
            and metadata_expires_at is null
        )
        or (
            registration = 'metadata_document'
            and client_type = 'public'
            and client_secret_hash is null
            and redirect_uri is null
            and vendor is not null
            and metadata_expires_at is not null
            and client_id ~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?/[^?#[:space:]]*$'
        )
    ),
    -- The consent screen name and the loopback permission derive from the
    -- vendor, so the database does not take the caller's word for it: each
    -- vendor's client IDs live under that vendor's own origin. Like the
    -- vendor names (a closed list), these URLs change only by migration,
    -- shipped together with the Edge Function's allow-list change.
    add constraint oauth_action_clients_vendor_origin check (
        vendor is null
        or (
            vendor = 'chatgpt'
            and client_id like 'https://chatgpt.com/oauth/%'
        )
        or (
            vendor = 'claude'
            and client_id like 'https://claude.ai/%'
            and client_id <> 'https://claude.ai/oauth/claude-code-client-metadata'
        )
        or (
            vendor = 'claude_code'
            and client_id = 'https://claude.ai/oauth/claude-code-client-metadata'
        )
    );

-- Redirect URIs are visible ASCII (anything else must be percent-encoded),
-- which also keeps every primary-key entry within the btree size limit.
create table public.oauth_action_client_redirect_uris (
    client_id text not null
        references public.oauth_action_clients(client_id) on delete cascade,
    redirect_uri text not null,
    created_at timestamptz not null default clock_timestamp(),
    primary key (client_id, redirect_uri),
    constraint oauth_action_client_redirect_uris_redirect_uri check (
        char_length(redirect_uri) between 12 and 2048
        and redirect_uri ~ '^[!-~]+$'
        and (
            redirect_uri ~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[^#[:space:]]*)?(\?[^#[:space:]]*)?$'
            or redirect_uri ~ '^http://(localhost|127\.0\.0\.1)(:[0-9]{1,5})?/[^?#@[:space:]]*$'
        )
    )
);

alter table public.oauth_action_client_redirect_uris enable row level security;
revoke all on table public.oauth_action_client_redirect_uris
    from public, anon, authenticated;
grant select, insert, update, delete on table public.oauth_action_client_redirect_uris
    to service_role;

-- A client still serves at most one endpoint (the Edge Function reads a
-- binding by client_id), but an endpoint may now have several clients. The
-- GPT Action keeps exactly one through a partial unique index.
alter table public.oauth_action_endpoint_clients
    drop constraint oauth_action_endpoint_clients_pkey,
    drop constraint oauth_action_endpoint_clients_client_id_key,
    alter column endpoint set not null,
    add constraint oauth_action_endpoint_clients_pkey primary key (client_id);
create unique index oauth_action_endpoint_clients_one_gpt_idx
    on public.oauth_action_endpoint_clients(endpoint)
    where endpoint = 'gpt.roadmaps.create';

create index oauth_action_authorizations_user_idx
    on public.oauth_action_authorizations(user_id);

-- A constant default adds the column without rewriting the table; every
-- existing grant is in slot 0, which the old index kept unique per user and
-- client, so the new index builds on current data.
alter table public.oauth_action_grants
    add column slot smallint not null default 0,
    add constraint oauth_action_grants_slot check (slot between 0 and 4);
create unique index oauth_action_grants_one_active_slot_idx
    on public.oauth_action_grants(user_id, client_id, slot)
    where revoked_at is null;
drop index public.oauth_action_grants_one_active_user_client_idx;
create index oauth_action_grants_client_idx
    on public.oauth_action_grants(client_id);

create index oauth_action_access_tokens_grant_idx
    on public.oauth_action_access_tokens(grant_id);

-- Redirect check shared by the authorization endpoint. The caller checks that
-- the client is enabled. https redirects must equal a registered value byte
-- for byte. A loopback redirect is accepted only for Claude Code, whose
-- native client listens on a port chosen at run time (RFC 8252 section 7.3):
-- the request and a registered loopback row must be equal apart from the
-- port, and the request may not carry userinfo, a query or a fragment. Its
-- port can make it longer than the row, so it is also held to the 2048
-- characters an authorization request may store; a longer one is refused
-- here instead of failing the insert with a check violation.
create or replace function public._molip_oauth_redirect_allowed(
    client_id text,
    redirect_uri text
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce(
        (
            select case
                when _molip_oauth_redirect_allowed.redirect_uri like 'https://%' then
                    client.redirect_uri = _molip_oauth_redirect_allowed.redirect_uri
                    or exists (
                        select 1
                          from public.oauth_action_client_redirect_uris as allowed
                         where allowed.client_id = client.client_id
                           and allowed.redirect_uri = _molip_oauth_redirect_allowed.redirect_uri
                    )
                when client.vendor = 'claude_code'
                 and char_length(_molip_oauth_redirect_allowed.redirect_uri) <= 2048
                 and _molip_oauth_redirect_allowed.redirect_uri
                     ~ '^http://(localhost|127\.0\.0\.1)(:[0-9]{1,5})?/[^?#@[:space:]]*$'
                 and coalesce(
                     substring(
                         _molip_oauth_redirect_allowed.redirect_uri
                         from '^http://(?:localhost|127\.0\.0\.1):([0-9]{1,5})/'
                     )::integer between 1 and 65535,
                     true
                 )
                then exists (
                    select 1
                      from public.oauth_action_client_redirect_uris as allowed
                     where allowed.client_id = client.client_id
                       and allowed.redirect_uri
                           ~ '^http://(localhost|127\.0\.0\.1)(:[0-9]{1,5})?/[^?#@[:space:]]*$'
                       and regexp_replace(
                               allowed.redirect_uri,
                               '^(http://(localhost|127\.0\.0\.1))(:[0-9]{1,5})?/',
                               '\1/'
                           )
                           = regexp_replace(
                               _molip_oauth_redirect_allowed.redirect_uri,
                               '^(http://(localhost|127\.0\.0\.1))(:[0-9]{1,5})?/',
                               '\1/'
                           )
                )
                else false
            end
              from public.oauth_action_clients as client
             where client.client_id = _molip_oauth_redirect_allowed.client_id
        ),
        false
    );
$$;

-- The account rule of _molip_require_google_web_user(), applied to the stored
-- account instead of the caller's session: the MCP save runs on an opaque
-- token, long after the web session that approved the connection.
create or replace function public._molip_oauth_account_allowed(user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    select coalesce(
        (
            select users.raw_app_meta_data ->> 'provider' = 'google'
                   and users.raw_app_meta_data -> 'providers' = '["google"]'::jsonb
              from auth.users as users
             where users.id = _molip_oauth_account_allowed.user_id
        ),
        false
    );
$$;

-- The body of the previous _molip_mcp_user(text), returning the grant's
-- client as well: several clients can now serve the MCP endpoint, and the
-- save must name the client that the token was actually issued to.
create or replace function public._molip_mcp_grant(
    access_token text,
    out grant_user_id uuid,
    out grant_client_id text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if access_token is null or char_length(access_token) not between 32 and 512
     or access_token !~ '^[!-~]+$' then
    raise exception using errcode = '42501', message = 'MOLIP_OAUTH_INVALID_TOKEN: Invalid MCP token';
  end if;
  select g.user_id, g.client_id into grant_user_id, grant_client_id
    from public.oauth_action_access_tokens a
    join public.oauth_action_grants g on g.grant_id = a.grant_id
    join public.oauth_action_clients c on c.client_id = g.client_id and c.enabled
    join public.oauth_action_endpoint_clients e on e.client_id = c.client_id
      and e.endpoint = 'mcp.roadmaps.create'
    where a.token_hash = public._molip_oauth_hash(access_token)
      and a.expires_at > clock_timestamp() and g.expires_at > clock_timestamp()
      and g.revoked_at is null and g.scope = 'roadmap.write'
    for update of a, g;
  if not found then
    raise exception using errcode = '42501', message = 'MOLIP_OAUTH_INVALID_TOKEN: Invalid MCP token';
  end if;
  update public.oauth_action_access_tokens set last_used_at = clock_timestamp()
    where token_hash = public._molip_oauth_hash(access_token);
  update public.oauth_action_grants set last_used_at = clock_timestamp()
    where grant_id = (select a.grant_id from public.oauth_action_access_tokens a
      where a.token_hash = public._molip_oauth_hash(access_token));
end;
$$;

-- Unchanged contract for the Edge Function: resolve an MCP token to its user.
create or replace function public._molip_mcp_user(access_token text)
returns uuid language plpgsql security definer
set search_path = pg_catalog, public as $$
declare v_user uuid;
begin
  -- Called once: the lookup locks the token and grant rows and records use.
  select g.grant_user_id into v_user from public._molip_mcp_grant(access_token) as g;
  return v_user;
end;
$$;

create or replace function public.api_import_mcp_roadmap_oauth(access_token text, payload jsonb, key text)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public as $$
declare v_grant record;
begin
  select g.grant_user_id, g.grant_client_id into v_grant
    from public._molip_mcp_grant(access_token) as g;
  -- The synthetic claim below vouches for a Google-only account, so check the
  -- stored account first: its providers may have changed since it connected.
  -- Like every other check, this runs before the idempotency lookup.
  if not public._molip_oauth_account_allowed(v_grant.grant_user_id) then
    raise exception using errcode = '42501', message = 'MOLIP_FORBIDDEN: A Google-only Molip account is required';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_grant.grant_user_id, 'role', 'authenticated', 'client_id', v_grant.grant_client_id,
    'app_metadata', jsonb_build_object('provider', 'google', 'providers', jsonb_build_array('google'))
  )::text, true);
  perform set_config('request.jwt.claim.sub', v_grant.grant_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  return public.api_import_gpt_roadmap(payload, key);
end;
$$;

-- Records a client ID metadata document that the Edge Function fetched and
-- validated against its vendor allow list. The consent screen shows a name
-- and origin derived here, never text from the document. Because that name
-- and the loopback permission follow from the vendor, the vendor is checked
-- again here against the client ID's origin and every redirect's host.
create or replace function public.api_oauth_upsert_metadata_client(
    client_id text,
    vendor text,
    redirect_uris text[],
    max_age_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    c_metadata_client_limit constant integer := 200;
    v_client_name text;
    v_client_uri text;
    v_existing record;
    v_result record;
begin
    v_client_name := case api_oauth_upsert_metadata_client.vendor
        when 'chatgpt' then 'ChatGPT'
        when 'claude' then 'Claude'
        when 'claude_code' then 'Claude Code'
    end;
    v_client_uri := substring(
        api_oauth_upsert_metadata_client.client_id
        from '^(https://[A-Za-z0-9.-]+(?::[0-9]+)?)/'
    );

    if api_oauth_upsert_metadata_client.client_id is null
       or char_length(api_oauth_upsert_metadata_client.client_id) not between 8 and 512
       or api_oauth_upsert_metadata_client.client_id !~ '^[!-~]+$'
       or api_oauth_upsert_metadata_client.client_id
          !~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?/[^?#[:space:]]*$'
       or v_client_uri is null
       or char_length(v_client_uri) not between 12 and 2048
       or v_client_name is null
       -- The vendor origins of oauth_action_clients_vendor_origin, which
       -- backs this check up.
       or not coalesce(
           (
               api_oauth_upsert_metadata_client.vendor = 'chatgpt'
               and api_oauth_upsert_metadata_client.client_id
                   like 'https://chatgpt.com/oauth/%'
           )
           or (
               api_oauth_upsert_metadata_client.vendor = 'claude'
               and api_oauth_upsert_metadata_client.client_id
                   like 'https://claude.ai/%'
               and api_oauth_upsert_metadata_client.client_id
                   <> 'https://claude.ai/oauth/claude-code-client-metadata'
           )
           or (
               api_oauth_upsert_metadata_client.vendor = 'claude_code'
               and api_oauth_upsert_metadata_client.client_id
                   = 'https://claude.ai/oauth/claude-code-client-metadata'
           ),
           false
       )
       or api_oauth_upsert_metadata_client.redirect_uris is null
       or pg_catalog.array_ndims(api_oauth_upsert_metadata_client.redirect_uris)
          is distinct from 1
       or pg_catalog.cardinality(api_oauth_upsert_metadata_client.redirect_uris)
          not between 1 and 10
       or pg_catalog.array_position(
              api_oauth_upsert_metadata_client.redirect_uris,
              null
          ) is not null
       or (
           select count(distinct candidate.uri)
             from pg_catalog.unnest(api_oauth_upsert_metadata_client.redirect_uris)
                  as candidate(uri)
       ) <> pg_catalog.cardinality(api_oauth_upsert_metadata_client.redirect_uris)
       or exists (
           select 1
             from pg_catalog.unnest(api_oauth_upsert_metadata_client.redirect_uris)
                  as candidate(uri)
            where not (
                char_length(candidate.uri) between 12 and 2048
                and candidate.uri ~ '^[!-~]+$'
                -- Web vendors return to https on their own host; only Claude
                -- Code's native client returns to a loopback port.
                and case api_oauth_upsert_metadata_client.vendor
                    when 'chatgpt' then
                        candidate.uri like 'https://chatgpt.com/%'
                        and candidate.uri
                            ~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[^#[:space:]]*)?(\?[^#[:space:]]*)?$'
                    when 'claude' then
                        candidate.uri like 'https://claude.ai/%'
                        and candidate.uri
                            ~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[^#[:space:]]*)?(\?[^#[:space:]]*)?$'
                    when 'claude_code' then
                        candidate.uri
                            ~ '^http://(localhost|127\.0\.0\.1)(:[0-9]{1,5})?/[^?#@[:space:]]*$'
                    else false
                end
            )
       )
       or api_oauth_upsert_metadata_client.max_age_seconds is null
       or api_oauth_upsert_metadata_client.max_age_seconds not between 300 and 86400
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: OAuth client metadata is invalid';
    end if;

    -- Two first fetches of one document would otherwise both find no row and
    -- race on the primary key (23505). This per-client queue lock makes the
    -- second wait and take the refresh path; across clients, the vendor lock
    -- below serializes the count. It does not make the authorization
    -- endpoint see a replaced redirect set atomically: MVCC does that, and
    -- the endpoint checks the redirect before it takes this lock, which is
    -- harmless because approval and the code exchange use the redirect
    -- stored with the request. Nothing takes the vendor lock before a queue
    -- lock, and the token paths take neither, so the order cannot form a
    -- cycle.
    perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext(api_oauth_upsert_metadata_client.client_id),
        2
    );

    -- FOR NO KEY UPDATE still lets foreign-key checks of new authorization
    -- requests read the row.
    select client.registration, client.vendor
      into v_existing
      from public.oauth_action_clients as client
     where client.client_id = api_oauth_upsert_metadata_client.client_id
     for no key update;

    if found then
        if v_existing.registration <> 'metadata_document'
           or v_existing.vendor is distinct from api_oauth_upsert_metadata_client.vendor
           or exists (
               select 1
                 from public.oauth_action_endpoint_clients as binding
                where binding.client_id = api_oauth_upsert_metadata_client.client_id
                  and binding.endpoint <> 'mcp.roadmaps.create'
           )
        then
            raise exception using
                errcode = '42501',
                message = 'MOLIP_OAUTH_INVALID_CLIENT: Client metadata conflicts with a registered client';
        end if;

        -- enabled is the operator's kill switch: a refreshed document never
        -- turns a disabled client back on.
        update public.oauth_action_clients as client
           set client_name = v_client_name,
               client_uri = v_client_uri,
               metadata_expires_at = clock_timestamp()
                   + api_oauth_upsert_metadata_client.max_age_seconds * interval '1 second'
         where client.client_id = api_oauth_upsert_metadata_client.client_id;
    else
        -- Anyone can publish a metadata document, so bound the number of rows
        -- an allowed vendor's documents can create. The bound is per vendor:
        -- one vendor's growth (ChatGPT, for example, publishes an ID per
        -- connector) must not block another vendor's first registration.
        -- Only enabled rows count, so an operator-disabled row acts as a deny
        -- entry without using capacity; only operators disable clients, so
        -- storage stays bounded. The vendor lock makes the count and insert
        -- one step across that vendor's clients.
        perform pg_catalog.pg_advisory_xact_lock(
            1297042505,
            pg_catalog.hashtext(
                'oauth_metadata_clients:' || api_oauth_upsert_metadata_client.vendor
            )
        );
        if (
            select count(*)
              from public.oauth_action_clients as client
             where client.registration = 'metadata_document'
               and client.vendor = api_oauth_upsert_metadata_client.vendor
               and client.enabled
        ) >= c_metadata_client_limit then
            raise exception using
                errcode = 'P0001',
                message = 'MOLIP_OAUTH_CLIENT_LIMIT: Too many OAuth metadata clients';
        end if;

        insert into public.oauth_action_clients(
            client_id,
            client_secret_hash,
            client_name,
            redirect_uri,
            client_uri,
            client_type,
            registration,
            vendor,
            metadata_expires_at
        ) values (
            api_oauth_upsert_metadata_client.client_id,
            null,
            v_client_name,
            null,
            v_client_uri,
            'public',
            'metadata_document',
            api_oauth_upsert_metadata_client.vendor,
            clock_timestamp()
                + api_oauth_upsert_metadata_client.max_age_seconds * interval '1 second'
        );
    end if;

    delete from public.oauth_action_client_redirect_uris as allowed
     where allowed.client_id = api_oauth_upsert_metadata_client.client_id
       and allowed.redirect_uri <> all(api_oauth_upsert_metadata_client.redirect_uris);
    insert into public.oauth_action_client_redirect_uris(client_id, redirect_uri)
    select api_oauth_upsert_metadata_client.client_id, candidate.uri
      from pg_catalog.unnest(api_oauth_upsert_metadata_client.redirect_uris)
           as candidate(uri)
    on conflict on constraint oauth_action_client_redirect_uris_pkey do nothing;

    -- The MCP binding is what makes the PKCE trigger and the MCP token lookup
    -- apply to this client.
    insert into public.oauth_action_endpoint_clients(endpoint, client_id)
    values ('mcp.roadmaps.create', api_oauth_upsert_metadata_client.client_id)
    on conflict on constraint oauth_action_endpoint_clients_pkey do nothing;

    select client.client_id, client.enabled, client.metadata_expires_at
      into v_result
      from public.oauth_action_clients as client
     where client.client_id = api_oauth_upsert_metadata_client.client_id;

    return jsonb_build_object(
        'client_id', v_result.client_id,
        'enabled', v_result.enabled,
        'metadata_expires_at', v_result.metadata_expires_at
    );
end;
$$;

create or replace function public.api_oauth_record_public_token_attempt(
    client_id text,
    grant_type text,
    credential text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_valid_credential boolean := false;
    v_credential_hash bytea;
    v_bucket text;
    v_bucket_hash bytea;
    v_bucket_limit integer;
    v_bucket_lock integer;
begin
    -- A public client ID is published, so it cannot key the allowance the way
    -- a secret-checked client ID does. A real code or refresh token of this
    -- client gets its own bucket; anything else shares the bounded invalid
    -- bucket with failed confidential attempts. Knowing the client ID alone
    -- therefore cannot exhaust a real user's allowance. A credential that was
    -- already used still counts as real, so its replay reaches the exchange
    -- or refresh instead of stopping at a rate limit. There a replayed
    -- refresh token revokes its whole family, while a replayed authorization
    -- code is only refused (invalid_grant): the grant it issued stays active,
    -- as on the confidential path. Revoking that grant needs a link from the
    -- code to its grant and a committed marker, and is left to the decision
    -- for the Edge release that turns public clients on.
    if api_oauth_record_public_token_attempt.credential is not null
       and char_length(api_oauth_record_public_token_attempt.credential) between 16 and 512
       and exists (
           select 1
             from public.oauth_action_clients as client
            where client.client_id = api_oauth_record_public_token_attempt.client_id
              and client.enabled
              and client.client_type = 'public'
       )
    then
        v_credential_hash := public._molip_oauth_hash(
            api_oauth_record_public_token_attempt.credential
        );
        if api_oauth_record_public_token_attempt.grant_type = 'authorization_code' then
            select exists (
                select 1
                  from public.oauth_action_authorizations as auth_request
                 where auth_request.client_id = api_oauth_record_public_token_attempt.client_id
                   and auth_request.authorization_code_hash = v_credential_hash
            ) into v_valid_credential;
        elsif api_oauth_record_public_token_attempt.grant_type = 'refresh_token' then
            select exists (
                select 1
                  from public.oauth_action_refresh_tokens as refresh_row
                  join public.oauth_action_grants as grant_row
                    on grant_row.grant_id = refresh_row.grant_id
                 where refresh_row.token_hash = v_credential_hash
                   and grant_row.client_id = api_oauth_record_public_token_attempt.client_id
            ) into v_valid_credential;
        end if;
    end if;

    if v_valid_credential then
        v_bucket := 'public:'
            || api_oauth_record_public_token_attempt.client_id
            || ':'
            || encode(v_credential_hash, 'hex');
        v_bucket_hash := public._molip_oauth_hash(v_bucket);
        v_bucket_limit := 10;
        v_bucket_lock := pg_catalog.hashtext(v_bucket);
    else
        v_bucket_hash := public._molip_oauth_hash('invalid');
        v_bucket_limit := 60;
        v_bucket_lock := 0;
    end if;

    perform pg_catalog.pg_advisory_xact_lock(1297042505, v_bucket_lock);

    with expired as (
        select attempt.ctid
          from public.oauth_action_token_attempts as attempt
         where attempt.attempted_at <= clock_timestamp() - interval '1 hour'
         order by attempt.attempted_at
         limit 500
    )
    delete from public.oauth_action_token_attempts as attempt
     where attempt.ctid in (select expired.ctid from expired);

    if (
        select count(*)
         from public.oauth_action_token_attempts as attempt
         where attempt.client_id_hash = v_bucket_hash
           and attempt.attempted_at > clock_timestamp() - interval '1 minute'
    ) >= v_bucket_limit
    then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_OAUTH_RATE_LIMIT: Too many token requests';
    end if;

    insert into public.oauth_action_token_attempts(client_id_hash)
    values (v_bucket_hash);
end;
$$;

-- The confidential exchange with the secret replaced by mandatory PKCE and
-- the single active grant replaced by at most five. Lock order is the same:
-- client row (shared), then the user/client lock that disconnect also takes,
-- then the authorization row, then grants. Counting, revoking and choosing a
-- slot therefore happen one exchange at a time per user and client, and the
-- slot index turns any path that skips the lock into a unique violation.
create or replace function public.api_oauth_exchange_public_authorization_code(
    client_id text,
    code text,
    redirect_uri text,
    code_verifier text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
    c_active_grant_limit constant integer := 5;
    v_authorization record;
    v_active_count integer;
    v_slot smallint;
    v_grant_id uuid;
    v_grant_expires_at timestamptz;
    v_access_token text := public._molip_oauth_random_token('molip_at_');
    v_refresh_token text := public._molip_oauth_random_token('molip_rt_');
    v_verifier_challenge text;
begin
    perform 1
      from public.oauth_action_clients as client
     where client.client_id = api_oauth_exchange_public_authorization_code.client_id
       and client.enabled
       and client.client_type = 'public'
     for share;
    if not found then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed';
    end if;

    select auth_request.user_id
      into v_authorization
      from public.oauth_action_authorizations as auth_request
     where auth_request.client_id = api_oauth_exchange_public_authorization_code.client_id
       and auth_request.redirect_uri = api_oauth_exchange_public_authorization_code.redirect_uri
       and auth_request.authorization_code_hash =
           public._molip_oauth_hash(api_oauth_exchange_public_authorization_code.code)
       and auth_request.status = 'approved'
       and auth_request.expires_at > clock_timestamp()
       and auth_request.code_expires_at > clock_timestamp();
    if not found or v_authorization.user_id is null then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired';
    end if;

    perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext(api_oauth_exchange_public_authorization_code.client_id),
        pg_catalog.hashtext(v_authorization.user_id::text)
    );

    select
        auth_request.authorization_id,
        auth_request.user_id,
        auth_request.scope,
        auth_request.code_challenge,
        auth_request.code_challenge_method
      into v_authorization
      from public.oauth_action_authorizations as auth_request
     where auth_request.client_id = api_oauth_exchange_public_authorization_code.client_id
       and auth_request.redirect_uri = api_oauth_exchange_public_authorization_code.redirect_uri
       and auth_request.authorization_code_hash =
           public._molip_oauth_hash(api_oauth_exchange_public_authorization_code.code)
       and auth_request.status = 'approved'
       and auth_request.expires_at > clock_timestamp()
       and auth_request.code_expires_at > clock_timestamp()
     for update of auth_request;
    if not found then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired';
    end if;

    -- Without a secret, the verifier is the only proof that the caller
    -- started this authorization, so a code without a challenge never
    -- redeems here.
    if v_authorization.code_challenge is null
       or v_authorization.code_challenge_method is distinct from 'S256'
       or api_oauth_exchange_public_authorization_code.code_verifier is null
       or char_length(api_oauth_exchange_public_authorization_code.code_verifier)
          not between 43 and 128
       or api_oauth_exchange_public_authorization_code.code_verifier
          !~ '^[A-Za-z0-9._~-]+$'
    then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired';
    end if;
    v_verifier_challenge := translate(
        rtrim(
            encode(
                extensions.digest(
                    convert_to(
                        api_oauth_exchange_public_authorization_code.code_verifier,
                        'UTF8'
                    ),
                    'sha256'
                ),
                'base64'
            ),
            '='
        ),
        '+/',
        '-_'
    );
    if v_verifier_challenge is distinct from v_authorization.code_challenge then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired';
    end if;

    update public.oauth_action_authorizations as auth_request
       set status = 'consumed',
           consumed_at = clock_timestamp()
     where auth_request.authorization_id = v_authorization.authorization_id;

    -- An expired grant that was never revoked still holds its slot.
    update public.oauth_action_grants as grant_row
       set revoked_at = clock_timestamp()
     where grant_row.user_id = v_authorization.user_id
       and grant_row.client_id = api_oauth_exchange_public_authorization_code.client_id
       and grant_row.revoked_at is null
       and grant_row.expires_at <= clock_timestamp();

    select count(*)::integer
      into v_active_count
      from public.oauth_action_grants as grant_row
     where grant_row.user_id = v_authorization.user_id
       and grant_row.client_id = api_oauth_exchange_public_authorization_code.client_id
       and grant_row.revoked_at is null;

    if v_active_count >= c_active_grant_limit then
        -- The same person may connect one public app from several places;
        -- the newest connection wins and the oldest stops working.
        update public.oauth_action_grants as grant_row
           set revoked_at = clock_timestamp()
         where grant_row.grant_id in (
             select oldest.grant_id
               from public.oauth_action_grants as oldest
              where oldest.user_id = v_authorization.user_id
                and oldest.client_id = api_oauth_exchange_public_authorization_code.client_id
                and oldest.revoked_at is null
              order by oldest.created_at, oldest.grant_id
              limit v_active_count - (c_active_grant_limit - 1)
         );
    end if;

    select candidate.slot::smallint
      into v_slot
      from pg_catalog.generate_series(0, c_active_grant_limit - 1) as candidate(slot)
     where not exists (
         select 1
           from public.oauth_action_grants as grant_row
          where grant_row.user_id = v_authorization.user_id
            and grant_row.client_id = api_oauth_exchange_public_authorization_code.client_id
            and grant_row.revoked_at is null
            and grant_row.slot = candidate.slot
     )
     order by candidate.slot
     limit 1;

    insert into public.oauth_action_grants(user_id, client_id, scope, slot)
    values (
        v_authorization.user_id,
        api_oauth_exchange_public_authorization_code.client_id,
        v_authorization.scope,
        v_slot
    )
    returning grant_id, expires_at into v_grant_id, v_grant_expires_at;

    insert into public.oauth_action_access_tokens(
        token_hash,
        grant_id,
        expires_at
    ) values (
        public._molip_oauth_hash(v_access_token),
        v_grant_id,
        clock_timestamp() + interval '1 hour'
    );
    insert into public.oauth_action_refresh_tokens(
        token_hash,
        grant_id,
        expires_at
    ) values (
        public._molip_oauth_hash(v_refresh_token),
        v_grant_id,
        v_grant_expires_at
    );

    return jsonb_build_object(
        'access_token', v_access_token,
        'refresh_token', v_refresh_token,
        'token_type', 'Bearer',
        'expires_in', 3600,
        'scope', v_authorization.scope
    );
end;
$$;

-- The confidential refresh with client authentication reduced to "an
-- enabled public client"; the refresh token itself is the credential, and
-- rotation and reuse handling are unchanged.
create or replace function public.api_oauth_refresh_public_access_token(
    client_id text,
    refresh_token text,
    scope text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_refresh record;
    v_access_token text := public._molip_oauth_random_token('molip_at_');
    v_refresh_token text := public._molip_oauth_random_token('molip_rt_');
begin
    perform 1
      from public.oauth_action_clients as client
     where client.client_id = api_oauth_refresh_public_access_token.client_id
       and client.enabled
       and client.client_type = 'public'
     for share;
    if not found then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed';
    end if;
    if api_oauth_refresh_public_access_token.scope is not null
       and api_oauth_refresh_public_access_token.scope is distinct from 'roadmap.write'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_OAUTH_INVALID_SCOPE: Requested scope is invalid';
    end if;

    select
        refresh_row.token_hash,
        refresh_row.grant_id,
        refresh_row.expires_at as refresh_expires_at,
        refresh_row.consumed_at,
        grant_row.scope,
        grant_row.expires_at as grant_expires_at,
        grant_row.revoked_at
      into v_refresh
      from public.oauth_action_refresh_tokens as refresh_row
      join public.oauth_action_grants as grant_row
        on grant_row.grant_id = refresh_row.grant_id
       and grant_row.client_id = api_oauth_refresh_public_access_token.client_id
     where refresh_row.token_hash =
           public._molip_oauth_hash(api_oauth_refresh_public_access_token.refresh_token)
     for update of refresh_row, grant_row;
    if not found then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired';
    end if;

    if v_refresh.consumed_at is not null then
        -- A consumed token appearing again proves that this rotation family is
        -- no longer held by one party. Return a committed marker instead of
        -- raising: an exception would roll back the family revocation that must
        -- survive the HTTP invalid_grant response.
        update public.oauth_action_grants as grant_row
           set revoked_at = coalesce(grant_row.revoked_at, clock_timestamp())
         where grant_row.grant_id = v_refresh.grant_id;
        delete from public.oauth_action_access_tokens as access_row
         where access_row.grant_id = v_refresh.grant_id;
        delete from public.oauth_action_refresh_tokens as refresh_row
         where refresh_row.grant_id = v_refresh.grant_id;
        return jsonb_build_object('error', 'invalid_grant');
    end if;

    if v_refresh.revoked_at is not null
       or v_refresh.refresh_expires_at <= clock_timestamp()
       or v_refresh.grant_expires_at <= clock_timestamp()
    then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired';
    end if;

    update public.oauth_action_refresh_tokens as refresh_row
       set consumed_at = clock_timestamp()
     where refresh_row.token_hash = v_refresh.token_hash;
    delete from public.oauth_action_access_tokens as access_row
     where access_row.grant_id = v_refresh.grant_id;

    insert into public.oauth_action_access_tokens(
        token_hash,
        grant_id,
        expires_at
    ) values (
        public._molip_oauth_hash(v_access_token),
        v_refresh.grant_id,
        clock_timestamp() + interval '1 hour'
    );
    insert into public.oauth_action_refresh_tokens(
        token_hash,
        grant_id,
        expires_at
    ) values (
        public._molip_oauth_hash(v_refresh_token),
        v_refresh.grant_id,
        v_refresh.grant_expires_at
    );
    update public.oauth_action_grants as grant_row
       set last_used_at = clock_timestamp()
     where grant_row.grant_id = v_refresh.grant_id;

    return jsonb_build_object(
        'access_token', v_access_token,
        'refresh_token', v_refresh_token,
        'token_type', 'Bearer',
        'expires_in', 3600,
        'scope', v_refresh.scope
    );
end;
$$;

-- Same validation order, errors, queue lock and queue handling as
-- 20260812020000. Changes: the redirect check also accepts the client's
-- registered redirect rows, a metadata-document client whose cache is more
-- than a day past its expiry is refused, a public client must send PKCE, and
-- a metadata-document client's unclaimed queue holds 500 requests: several
-- people share one published client ID, so its queue must absorb more
-- anonymous traffic before the oldest unclaimed request is replaced.
create or replace function public.api_oauth_create_authorization_request(
    client_id text,
    redirect_uri text,
    response_type text,
    state text,
    scope text,
    code_challenge text,
    code_challenge_method text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    c_unclaimed_client_limit constant integer := 100;
    c_unclaimed_metadata_client_limit constant integer := 500;
    v_client record;
    v_unclaimed_limit integer;
    v_authorization_id uuid;
    v_unclaimed_count integer;
begin
    if response_type is distinct from 'code' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_OAUTH_INVALID_GRANT: response_type must be code';
    end if;
    if scope is distinct from 'roadmap.write' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_OAUTH_INVALID_SCOPE: Requested scope is invalid';
    end if;
    if state is null
       or char_length(state) not between 1 and 512
       or state !~ '^[!-~]+$'
       or (
           (code_challenge is null) <> (code_challenge_method is null)
       )
       or (
           code_challenge is not null
           and (
               code_challenge !~ '^[A-Za-z0-9_-]{43}$'
               or code_challenge_method is distinct from 'S256'
           )
       )
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: OAuth authorization request is invalid';
    end if;
    select client.client_type, client.registration
      into v_client
      from public.oauth_action_clients as client
     where client.client_id = api_oauth_create_authorization_request.client_id
       and client.scope = api_oauth_create_authorization_request.scope
       and client.enabled
       and (
           client.registration = 'manual'
           or client.metadata_expires_at > clock_timestamp() - interval '24 hours'
       )
       and public._molip_oauth_redirect_allowed(
           client.client_id,
           api_oauth_create_authorization_request.redirect_uri
       );
    if not found then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed';
    end if;
    if v_client.client_type = 'public' and code_challenge is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: OAuth authorization request is invalid';
    end if;
    v_unclaimed_limit := case
        when v_client.registration = 'metadata_document'
        then c_unclaimed_metadata_client_limit
        else c_unclaimed_client_limit
    end;

    -- Serialize the per-client prune/count/insert boundary. A hash collision
    -- can only make unrelated clients wait; it cannot weaken the bound.
    perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext(client_id),
        2
    );

    with expired as (
        select auth_request.authorization_id
          from public.oauth_action_authorizations as auth_request
         where auth_request.expires_at <= clock_timestamp()
         order by auth_request.expires_at
         limit 100
         for update skip locked
    )
    delete from public.oauth_action_authorizations as auth_request
     where auth_request.authorization_id in (
         select expired.authorization_id from expired
     );

    select count(*)::integer
      into v_unclaimed_count
      from public.oauth_action_authorizations as auth_request
     where auth_request.client_id = api_oauth_create_authorization_request.client_id
       and auth_request.status = 'pending'
       and auth_request.user_id is null;

    if v_unclaimed_count >= v_unclaimed_limit then
        -- Anonymous callers know the public client metadata, so rejecting the
        -- next request would let one caller keep every real user locked out.
        -- Replacing only the oldest *unclaimed* row preserves a fixed storage
        -- bound without allowing anonymous traffic to cancel a request that a
        -- signed-in user has already opened.
        delete from public.oauth_action_authorizations as auth_request
         where auth_request.authorization_id = (
             select queued.authorization_id
               from public.oauth_action_authorizations as queued
              where queued.client_id = api_oauth_create_authorization_request.client_id
                and queued.status = 'pending'
                and queued.user_id is null
              order by queued.created_at, queued.authorization_id
              limit 1
              for update
         );
    end if;

    insert into public.oauth_action_authorizations(
        client_id,
        redirect_uri,
        state,
        scope,
        code_challenge,
        code_challenge_method
    ) values (
        client_id,
        redirect_uri,
        state,
        scope,
        code_challenge,
        code_challenge_method
    ) returning authorization_id into v_authorization_id;

    return jsonb_build_object('authorization_id', v_authorization_id);
end;
$$;

create or replace function public._molip_purge_expired_oauth_data()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    c_batch_limit constant integer := 5000;
    v_now timestamptz := clock_timestamp();
    v_access_count bigint := 0;
    v_refresh_count bigint := 0;
    v_grant_count bigint := 0;
    v_authorization_count bigint := 0;
    v_attempt_count bigint := 0;
    v_metadata_client_ids text[];
    v_metadata_client_count bigint := 0;
begin
    delete from public.oauth_action_access_tokens as access_row
    using (
        select expired.token_hash
          from public.oauth_action_access_tokens as expired
         where expired.expires_at <= v_now
         order by expired.expires_at, expired.token_hash
         limit c_batch_limit
         for update of expired skip locked
    ) as expired
     where access_row.token_hash = expired.token_hash;
    get diagnostics v_access_count = row_count;

    delete from public.oauth_action_refresh_tokens as refresh_row
    using (
         select expired.token_hash
          from public.oauth_action_refresh_tokens as expired
         where expired.expires_at <= v_now
         order by coalesce(expired.consumed_at, expired.expires_at), expired.token_hash
         limit c_batch_limit
         for update of expired skip locked
    ) as expired
     where refresh_row.token_hash = expired.token_hash;
    get diagnostics v_refresh_count = row_count;

    -- Deleting a revoked or expired grant cascades any remaining token hashes.
    delete from public.oauth_action_grants as grant_row
    using (
        select expired.grant_id
          from public.oauth_action_grants as expired
         where expired.expires_at <= v_now
            or expired.revoked_at is not null
         order by coalesce(expired.revoked_at, expired.expires_at), expired.grant_id
         limit c_batch_limit
         for update of expired skip locked
    ) as expired
     where grant_row.grant_id = expired.grant_id;
    get diagnostics v_grant_count = row_count;

    delete from public.oauth_action_authorizations as authorization_row
    using (
        select expired.authorization_id
          from public.oauth_action_authorizations as expired
         where expired.expires_at <= v_now
         order by expired.expires_at, expired.authorization_id
         limit c_batch_limit
         for update of expired skip locked
    ) as expired
     where authorization_row.authorization_id = expired.authorization_id;
    get diagnostics v_authorization_count = row_count;

    delete from public.oauth_action_token_attempts as attempt
    using (
        select expired.ctid
          from public.oauth_action_token_attempts as expired
         where expired.attempted_at <= v_now - interval '1 hour'
         order by expired.attempted_at, expired.ctid
         limit c_batch_limit
    ) as expired
     where attempt.ctid = expired.ctid;
    get diagnostics v_attempt_count = row_count;

    -- A metadata-document client row only caches a vendor's published
    -- document. Remove the ones whose cache expired more than 30 days ago and
    -- that no authorization or grant uses any more (the deletes above run
    -- first). Disabled rows are an operator's kill switch and stay: once
    -- deleted, the next upsert would recreate the client enabled. The binding
    -- is deleted first because it restricts deleting its client.
    select coalesce(array_agg(unused.client_id), '{}'::text[])
      into v_metadata_client_ids
      from (
          select client.client_id
            from public.oauth_action_clients as client
           where client.registration = 'metadata_document'
             and client.enabled
             and client.metadata_expires_at < v_now - interval '30 days'
             and not exists (
                 select 1
                   from public.oauth_action_authorizations as authorization_row
                  where authorization_row.client_id = client.client_id
             )
             and not exists (
                 select 1
                   from public.oauth_action_grants as grant_row
                  where grant_row.client_id = client.client_id
             )
           order by client.metadata_expires_at, client.client_id
           limit c_batch_limit
           for update of client skip locked
      ) as unused;

    delete from public.oauth_action_endpoint_clients as binding
     where binding.client_id = any(v_metadata_client_ids);
    delete from public.oauth_action_clients as client
     where client.client_id = any(v_metadata_client_ids);
    get diagnostics v_metadata_client_count = row_count;

    return jsonb_build_object(
        'access_tokens', v_access_count,
        'refresh_tokens', v_refresh_count,
        'grants', v_grant_count,
        'authorizations', v_authorization_count,
        'token_attempts', v_attempt_count,
        'metadata_clients', v_metadata_client_count
    );
end;
$$;

-- Redefined functions keep their grants (CREATE OR REPLACE). Every new one is
-- private to the broker or callable by the Edge Function's service role only.
revoke all on function public._molip_oauth_redirect_allowed(text, text)
    from public, anon, authenticated, service_role;
revoke all on function public._molip_oauth_account_allowed(uuid)
    from public, anon, authenticated, service_role;
revoke all on function public._molip_mcp_grant(text)
    from public, anon, authenticated, service_role;

revoke all on function public.api_oauth_upsert_metadata_client(text, text, text[], integer)
    from public, anon, authenticated;
grant execute on function public.api_oauth_upsert_metadata_client(text, text, text[], integer)
    to service_role;
revoke all on function public.api_oauth_record_public_token_attempt(text, text, text)
    from public, anon, authenticated;
grant execute on function public.api_oauth_record_public_token_attempt(text, text, text)
    to service_role;
revoke all on function public.api_oauth_exchange_public_authorization_code(text, text, text, text)
    from public, anon, authenticated;
grant execute on function public.api_oauth_exchange_public_authorization_code(text, text, text, text)
    to service_role;
revoke all on function public.api_oauth_refresh_public_access_token(text, text, text)
    from public, anon, authenticated;
grant execute on function public.api_oauth_refresh_public_access_token(text, text, text)
    to service_role;

comment on table public.oauth_action_clients is
    'Private registry for first-party OAuth broker clients: manual confidential clients, and public clients cached from a vendor client ID metadata document. Only secret hashes and exact redirect URIs are stored.';
comment on table public.oauth_action_client_redirect_uris is
    'Exact redirect URIs per OAuth client. A metadata-document client keeps its whole set here; a manual client may get extra https redirects but never a loopback one.';
comment on table public.oauth_action_endpoint_clients is
    'Private audience binding from an Action or MCP endpoint to the OAuth clients it accepts. Each client serves one endpoint; the GPT endpoint accepts exactly one client.';
comment on table public.oauth_action_grants is
    'Revocable roadmap.write grants linking one Molip user to one registered Action client. Active grants per user and client are capped by slot: one for confidential clients, five for public clients.';
comment on function public._molip_oauth_redirect_allowed(text, text) is
    'Private redirect check: exact https match against the client or its redirect rows; loopback with any port only for Claude Code clients.';
comment on function public._molip_oauth_account_allowed(uuid) is
    'Private account check applying the Google-only web session rule to the stored account.';
comment on function public._molip_mcp_grant(text) is
    'Private MCP token lookup returning the user and client of one active, endpoint-bound grant and recording its use.';
comment on function public.api_oauth_upsert_metadata_client(text, text, text[], integer) is
    'Creates or refreshes a public client from a validated client ID metadata document, with its redirect set and MCP binding. Never re-enables a disabled client; at most 200 enabled metadata clients per vendor.';
comment on function public.api_oauth_record_public_token_attempt(text, text, text) is
    'Rate-limits public client token requests per real code or refresh token; unknown credentials share the bounded invalid bucket. Stores only bucket hashes.';
comment on function public.api_oauth_exchange_public_authorization_code(text, text, text, text) is
    'Exchanges an authorization code of a public client with mandatory S256 PKCE. Keeps at most five active grants per user and client, revoking the oldest.';
comment on function public.api_oauth_refresh_public_access_token(text, text, text) is
    'Rotates a public client refresh token. Replay of a consumed token revokes the family and returns a committed invalid_grant marker.';
comment on function public.api_oauth_create_authorization_request(
    text, text, text, text, text, text, text
) is
    'Creates an OAuth authorization request in a bounded per-client unclaimed queue (100 requests, 500 for metadata-document clients). Anonymous load replaces only the oldest unclaimed request, preventing client-wide quota lockout without trusting network identity headers.';
comment on function public.api_import_mcp_roadmap_oauth(text, jsonb, text) is
    'Validates one MCP-bound opaque roadmap.write token, rechecks the Google-only account, binds the token''s user and client internally, and atomically imports a roadmap.';
comment on function public._molip_purge_expired_oauth_data() is
    'Private bounded hourly purge for expired or revoked OAuth broker state, old token-attempt hashes, and unused expired metadata-document clients.';

commit;
