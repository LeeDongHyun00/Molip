-- Atomic GPT roadmap import and action-client token isolation.
--
-- The first-party broker issues opaque tokens and resolves them to narrowly
-- scoped identity claims only inside trusted server-side RPCs. If a token with
-- an OAuth-style `client_id` claim ever reaches PostgREST, it must not inherit
-- the web application's broad RLS reads or RPC surface. Restrictive policies
-- and the shared user helper therefore fail closed at that boundary.

begin;

create table public.oauth_action_clients (
    client_id text primary key,
    client_secret_hash bytea not null unique,
    client_name text not null,
    redirect_uri text not null,
    client_uri text not null default 'https://www.molip.app',
    logo_uri text,
    scope text not null default 'roadmap.write',
    enabled boolean not null default true,
    created_at timestamptz not null default clock_timestamp(),
    updated_at timestamptz not null default clock_timestamp(),
    constraint oauth_action_clients_id_length
        check (char_length(client_id) between 8 and 512),
    constraint oauth_action_clients_id_visible_ascii
        check (client_id ~ '^[!-~]+$'),
    constraint oauth_action_clients_secret_hash_length
        check (octet_length(client_secret_hash) = 32),
    constraint oauth_action_clients_name_length
        check (char_length(btrim(client_name)) between 1 and 120),
    constraint oauth_action_clients_redirect_uri
        check (
            char_length(redirect_uri) between 12 and 2048
            and redirect_uri ~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[^#[:space:]]*)?(\?[^#[:space:]]*)?$'
        ),
    constraint oauth_action_clients_client_uri
        check (
            char_length(client_uri) between 12 and 2048
            and client_uri ~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[^#[:space:]]*)?(\?[^#[:space:]]*)?$'
        ),
    constraint oauth_action_clients_logo_uri
        check (
            logo_uri is null
            or (
                char_length(logo_uri) between 12 and 2048
                and logo_uri ~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[^#[:space:]]*)?(\?[^#[:space:]]*)?$'
            )
        ),
    constraint oauth_action_clients_scope
        check (scope = 'roadmap.write')
);

alter table public.oauth_action_clients enable row level security;
revoke all on table public.oauth_action_clients
    from public, anon, authenticated;
grant select, insert, update, delete on table public.oauth_action_clients
    to service_role;

create trigger molip_oauth_action_clients_touch_updated_at
before update on public.oauth_action_clients
for each row execute function public._molip_touch_updated_at();

create table public.oauth_action_authorizations (
    authorization_id uuid primary key default gen_random_uuid(),
    client_id text not null
        references public.oauth_action_clients(client_id) on delete cascade,
    redirect_uri text not null,
    state text not null,
    scope text not null,
    code_challenge text,
    code_challenge_method text,
    user_id uuid references auth.users(id) on delete cascade,
    status text not null default 'pending',
    authorization_code_hash bytea unique,
    created_at timestamptz not null default clock_timestamp(),
    expires_at timestamptz not null default (clock_timestamp() + interval '10 minutes'),
    decided_at timestamptz,
    code_expires_at timestamptz,
    consumed_at timestamptz,
    constraint oauth_action_authorizations_redirect_length
        check (char_length(redirect_uri) between 12 and 2048),
    constraint oauth_action_authorizations_state
        check (char_length(state) between 1 and 512 and state ~ '^[!-~]+$'),
    constraint oauth_action_authorizations_scope
        check (scope = 'roadmap.write'),
    constraint oauth_action_authorizations_pkce check (
        (
            code_challenge is null
            and code_challenge_method is null
        )
        or (
            code_challenge ~ '^[A-Za-z0-9_-]{43}$'
            and code_challenge_method = 'S256'
        )
    ),
    constraint oauth_action_authorizations_status
        check (status in ('pending', 'approved', 'denied', 'consumed')),
    constraint oauth_action_authorizations_code_hash
        check (
            authorization_code_hash is null
            or octet_length(authorization_code_hash) = 32
        ),
    constraint oauth_action_authorizations_state_shape check (
        (status = 'pending' and authorization_code_hash is null)
        or (status = 'denied' and user_id is not null and authorization_code_hash is null)
        or (
            status in ('approved', 'consumed')
            and user_id is not null
            and authorization_code_hash is not null
            and code_expires_at is not null
        )
    )
);

create index oauth_action_authorizations_client_created_idx
    on public.oauth_action_authorizations(client_id, created_at desc);
create index oauth_action_authorizations_expiry_idx
    on public.oauth_action_authorizations(expires_at);

create table public.oauth_action_grants (
    grant_id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    client_id text not null
        references public.oauth_action_clients(client_id) on delete cascade,
    scope text not null default 'roadmap.write',
    created_at timestamptz not null default clock_timestamp(),
    expires_at timestamptz not null default (clock_timestamp() + interval '30 days'),
    last_used_at timestamptz,
    revoked_at timestamptz,
    constraint oauth_action_grants_scope check (scope = 'roadmap.write')
);

create index oauth_action_grants_user_client_idx
    on public.oauth_action_grants(user_id, client_id, created_at desc);
create unique index oauth_action_grants_one_active_user_client_idx
    on public.oauth_action_grants(user_id, client_id)
    where revoked_at is null;

create table public.oauth_action_access_tokens (
    token_hash bytea primary key,
    grant_id uuid not null
        references public.oauth_action_grants(grant_id) on delete cascade,
    created_at timestamptz not null default clock_timestamp(),
    expires_at timestamptz not null,
    last_used_at timestamptz,
    constraint oauth_action_access_token_hash
        check (octet_length(token_hash) = 32)
);

create index oauth_action_access_tokens_expiry_idx
    on public.oauth_action_access_tokens(expires_at);

create table public.oauth_action_refresh_tokens (
    token_hash bytea primary key,
    grant_id uuid not null
        references public.oauth_action_grants(grant_id) on delete cascade,
    created_at timestamptz not null default clock_timestamp(),
    expires_at timestamptz not null,
    consumed_at timestamptz,
    constraint oauth_action_refresh_token_hash
        check (octet_length(token_hash) = 32)
);

create index oauth_action_refresh_tokens_grant_created_idx
    on public.oauth_action_refresh_tokens(grant_id, created_at desc);
create index oauth_action_refresh_tokens_expiry_idx
    on public.oauth_action_refresh_tokens(expires_at);

create table public.oauth_action_token_attempts (
    client_id_hash bytea not null,
    attempted_at timestamptz not null default clock_timestamp(),
    constraint oauth_action_token_attempts_hash
        check (octet_length(client_id_hash) = 32)
);

create index oauth_action_token_attempts_rate_idx
    on public.oauth_action_token_attempts(client_id_hash, attempted_at desc);

alter table public.oauth_action_authorizations enable row level security;
alter table public.oauth_action_grants enable row level security;
alter table public.oauth_action_access_tokens enable row level security;
alter table public.oauth_action_refresh_tokens enable row level security;
alter table public.oauth_action_token_attempts enable row level security;

revoke all on table
    public.oauth_action_authorizations,
    public.oauth_action_grants,
    public.oauth_action_access_tokens,
    public.oauth_action_refresh_tokens,
    public.oauth_action_token_attempts
from public, anon, authenticated;
grant select, insert, update, delete on table
    public.oauth_action_authorizations,
    public.oauth_action_grants,
    public.oauth_action_access_tokens,
    public.oauth_action_refresh_tokens,
    public.oauth_action_token_attempts
to service_role;

-- A restrictive policy is ANDed with every current and future permissive
-- policy. Web sessions have no OAuth `client_id` claim and retain their exact
-- existing behavior; action-client tokens fail closed at the table boundary.
create policy profiles_block_action_client_tokens on public.profiles
as restrictive for all to authenticated
using ((select (auth.jwt() ->> 'client_id') is null))
with check ((select (auth.jwt() ->> 'client_id') is null));

create policy projects_block_action_client_tokens on public.projects
as restrictive for all to authenticated
using ((select (auth.jwt() ->> 'client_id') is null))
with check ((select (auth.jwt() ->> 'client_id') is null));

create policy tasks_block_action_client_tokens on public.tasks
as restrictive for all to authenticated
using ((select (auth.jwt() ->> 'client_id') is null))
with check ((select (auth.jwt() ->> 'client_id') is null));

create policy timers_block_action_client_tokens on public.timers
as restrictive for all to authenticated
using ((select (auth.jwt() ->> 'client_id') is null))
with check ((select (auth.jwt() ->> 'client_id') is null));

create policy timer_segments_block_action_client_tokens
on public.timer_segments
as restrictive for all to authenticated
using ((select (auth.jwt() ->> 'client_id') is null))
with check ((select (auth.jwt() ->> 'client_id') is null));

create policy focus_states_block_action_client_tokens on public.focus_states
as restrictive for all to authenticated
using ((select (auth.jwt() ->> 'client_id') is null))
with check ((select (auth.jwt() ->> 'client_id') is null));

create policy roadmap_stages_block_action_client_tokens
on public.roadmap_stages
as restrictive for all to authenticated
using ((select (auth.jwt() ->> 'client_id') is null))
with check ((select (auth.jwt() ->> 'client_id') is null));

create or replace function public._molip_require_user()
returns uuid
language plpgsql
security definer
stable
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := auth.uid();
    v_oauth_client_id text := auth.jwt() ->> 'client_id';
begin
    if v_user is null then
        raise exception using
            errcode = '28000',
            message = 'MOLIP_AUTH: Authentication is required';
    end if;
    if v_oauth_client_id is not null then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_FORBIDDEN: OAuth action tokens are restricted to their action endpoint';
    end if;
    if not exists (
        select 1 from public.profiles as profile where profile.id = v_user
    ) then
        raise exception using
            errcode = '28000',
            message = 'MOLIP_AUTH: Authenticated profile is unavailable';
    end if;
    return v_user;
end;
$$;

create or replace function public._molip_oauth_hash(value text)
returns bytea
language sql
immutable
strict
security definer
set search_path = pg_catalog, extensions
as $$
    select extensions.digest(convert_to(value, 'UTF8'), 'sha256');
$$;

create or replace function public._molip_oauth_random_token(prefix text)
returns text
language sql
volatile
strict
security definer
set search_path = pg_catalog, extensions
as $$
    select prefix || translate(
        rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='),
        '+/',
        '-_'
    );
$$;

create or replace function public._molip_require_google_web_user()
returns uuid
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_provider text := auth.jwt() #>> '{app_metadata,provider}';
    v_providers jsonb := auth.jwt() #> '{app_metadata,providers}';
begin
    if v_provider is distinct from 'google'
       or v_providers is distinct from '["google"]'::jsonb
    then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_FORBIDDEN: A Google-only Molip web session is required';
    end if;
    return v_user;
end;
$$;

create or replace function public.api_oauth_register_action_client(
    client_name text,
    redirect_uri text,
    client_uri text default 'https://www.molip.app',
    logo_uri text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_client_id text := public._molip_oauth_random_token('molip_client_');
    v_client_secret text := public._molip_oauth_random_token('molip_secret_');
    v_client_name text := btrim(client_name);
begin
    if v_client_name is null
       or char_length(v_client_name) not between 1 and 120
       or redirect_uri is null
       or char_length(redirect_uri) not between 12 and 2048
       or client_uri is null
       or char_length(client_uri) not between 12 and 2048
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: OAuth client registration is invalid';
    end if;

    insert into public.oauth_action_clients(
        client_id,
        client_secret_hash,
        client_name,
        redirect_uri,
        client_uri,
        logo_uri
    ) values (
        v_client_id,
        public._molip_oauth_hash(v_client_secret),
        v_client_name,
        redirect_uri,
        client_uri,
        logo_uri
    );

    return jsonb_build_object(
        'client_id', v_client_id,
        'client_secret', v_client_secret
    );
end;
$$;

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
    v_authorization_id uuid;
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
    if not exists (
        select 1
          from public.oauth_action_clients as client
         where client.client_id = api_oauth_create_authorization_request.client_id
           and client.redirect_uri = api_oauth_create_authorization_request.redirect_uri
           and client.scope = api_oauth_create_authorization_request.scope
           and client.enabled
    ) then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed';
    end if;

    -- Serialize the per-client count-and-insert boundary. A hash collision only
    -- makes unrelated clients wait; it cannot weaken the limit.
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

    if (
        select count(*)
          from public.oauth_action_authorizations as auth_request
         where auth_request.client_id = api_oauth_create_authorization_request.client_id
           and auth_request.created_at > clock_timestamp() - interval '10 minutes'
    ) >= 100 then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_RATE_LIMIT: Too many OAuth authorization requests';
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

create or replace function public.api_oauth_authorization_details(
    authorization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_email text;
    v_authorization record;
begin
    select
        auth_request.authorization_id,
        auth_request.redirect_uri,
        auth_request.scope,
        client.client_id,
        client.client_name,
        client.client_uri,
        client.logo_uri
      into v_authorization
      from public.oauth_action_authorizations as auth_request
      join public.oauth_action_clients as client
        on client.client_id = auth_request.client_id
       and client.enabled
     where auth_request.authorization_id = api_oauth_authorization_details.authorization_id
       and auth_request.status = 'pending'
       and auth_request.expires_at > clock_timestamp()
       and (
           auth_request.user_id is null
           or auth_request.user_id = v_user
       )
     for update of auth_request;
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: OAuth authorization request';
    end if;

    select coalesce(users.email, '')
      into v_email
      from auth.users as users
     where users.id = v_user;
    if v_email = '' then
        raise exception using
            errcode = '28000',
            message = 'MOLIP_AUTH: Authenticated email is unavailable';
    end if;

    -- Claim the request when it is first displayed. This both prevents a leaked
    -- authorization_id from being approved by a different account later and
    -- lets an explicit disconnect cancel this user's still-pending request.
    update public.oauth_action_authorizations as auth_request
       set user_id = v_user
     where auth_request.authorization_id = v_authorization.authorization_id
       and auth_request.user_id is null;

    return jsonb_build_object(
        'authorization_id', v_authorization.authorization_id,
        'client', jsonb_build_object(
            'id', v_authorization.client_id,
            'name', v_authorization.client_name,
            'uri', v_authorization.client_uri,
            'logo_uri', v_authorization.logo_uri
        ),
        'user', jsonb_build_object('id', v_user, 'email', v_email),
        'scope', v_authorization.scope,
        'redirect_uri', v_authorization.redirect_uri
    );
end;
$$;

create or replace function public.api_oauth_approve_authorization(
    authorization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_authorization record;
    v_code text := public._molip_oauth_random_token('molip_code_');
begin
    if not exists (
        select 1
          from public.account_consents as consent
         where consent.user_id = v_user
           and consent.terms_version = '2026-08-02'
           and consent.privacy_version = '2026-08-02'
    ) then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONSENT_REQUIRED: Current legal documents must be accepted';
    end if;

    select
        auth_request.redirect_uri,
        auth_request.state
      into v_authorization
      from public.oauth_action_authorizations as auth_request
      join public.oauth_action_clients as client
        on client.client_id = auth_request.client_id
       and client.enabled
     where auth_request.authorization_id = api_oauth_approve_authorization.authorization_id
       and auth_request.status = 'pending'
       and auth_request.expires_at > clock_timestamp()
       and (
           auth_request.user_id is null
           or auth_request.user_id = v_user
       )
     for update of auth_request;
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: OAuth authorization request';
    end if;

    update public.oauth_action_authorizations as auth_request
       set user_id = v_user,
           status = 'approved',
           authorization_code_hash = public._molip_oauth_hash(v_code),
           decided_at = clock_timestamp(),
           code_expires_at = least(
               auth_request.expires_at,
               clock_timestamp() + interval '5 minutes'
           )
     where auth_request.authorization_id = api_oauth_approve_authorization.authorization_id;

    return jsonb_build_object(
        'redirect_uri', v_authorization.redirect_uri,
        'code', v_code,
        'state', v_authorization.state
    );
end;
$$;

create or replace function public.api_oauth_deny_authorization(
    authorization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_authorization record;
begin
    select auth_request.redirect_uri, auth_request.state
      into v_authorization
      from public.oauth_action_authorizations as auth_request
      join public.oauth_action_clients as client
        on client.client_id = auth_request.client_id
       and client.enabled
     where auth_request.authorization_id = api_oauth_deny_authorization.authorization_id
       and auth_request.status = 'pending'
       and auth_request.expires_at > clock_timestamp()
       and (
           auth_request.user_id is null
           or auth_request.user_id = v_user
       )
     for update of auth_request;
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: OAuth authorization request';
    end if;

    update public.oauth_action_authorizations as auth_request
       set user_id = v_user,
           status = 'denied',
           decided_at = clock_timestamp()
     where auth_request.authorization_id = api_oauth_deny_authorization.authorization_id;

    return jsonb_build_object(
        'redirect_uri', v_authorization.redirect_uri,
        'state', v_authorization.state
    );
end;
$$;

create or replace function public.api_oauth_record_token_attempt(
    client_id text,
    client_secret text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_valid_client boolean;
    v_bucket_hash bytea;
    v_bucket_limit integer;
    v_bucket_lock integer;
begin
    select exists (
        select 1
          from public.oauth_action_clients as client
         where client.client_id = api_oauth_record_token_attempt.client_id
           and client.enabled
           and client_secret is not null
           and char_length(client_secret) between 16 and 512
           and client.client_secret_hash = public._molip_oauth_hash(client_secret)
    ) into v_valid_client;

    if v_valid_client then
        v_bucket_hash := public._molip_oauth_hash(
            'valid:' || api_oauth_record_token_attempt.client_id
        );
        v_bucket_limit := 30;
        v_bucket_lock := pg_catalog.hashtext(
            api_oauth_record_token_attempt.client_id
        );
    else
        -- Unknown IDs and wrong secrets share a bounded bucket. They can slow
        -- other invalid requests but can never consume an authenticated
        -- client's issuance allowance.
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

create or replace function public.api_oauth_exchange_authorization_code(
    client_id text,
    client_secret text,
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
    v_client record;
    v_authorization record;
    v_grant_id uuid;
    v_grant_expires_at timestamptz;
    v_access_token text := public._molip_oauth_random_token('molip_at_');
    v_refresh_token text := public._molip_oauth_random_token('molip_rt_');
    v_verifier_challenge text;
begin
    select client.client_id, client.client_secret_hash
      into v_client
      from public.oauth_action_clients as client
     where client.client_id = api_oauth_exchange_authorization_code.client_id
       and client.enabled
     for share;
    if not found
       or client_secret is null
       or char_length(client_secret) not between 16 and 512
       or v_client.client_secret_hash is distinct from
          public._molip_oauth_hash(client_secret)
    then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed';
    end if;

    -- Resolve the owner without a row lock, then take the same user/client
    -- advisory lock used by disconnect. Taking the advisory lock first avoids a
    -- row-lock/advisory-lock inversion while serializing every active-grant
    -- replacement for this exact connection.
    select auth_request.user_id
      into v_authorization
      from public.oauth_action_authorizations as auth_request
     where auth_request.client_id = api_oauth_exchange_authorization_code.client_id
       and auth_request.redirect_uri = api_oauth_exchange_authorization_code.redirect_uri
       and auth_request.authorization_code_hash = public._molip_oauth_hash(code)
       and auth_request.status = 'approved'
       and auth_request.expires_at > clock_timestamp()
       and auth_request.code_expires_at > clock_timestamp();
    if not found or v_authorization.user_id is null then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired';
    end if;

    perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext(api_oauth_exchange_authorization_code.client_id),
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
     where auth_request.client_id = api_oauth_exchange_authorization_code.client_id
       and auth_request.redirect_uri = api_oauth_exchange_authorization_code.redirect_uri
       and auth_request.authorization_code_hash = public._molip_oauth_hash(code)
       and auth_request.status = 'approved'
       and auth_request.expires_at > clock_timestamp()
       and auth_request.code_expires_at > clock_timestamp()
     for update of auth_request;
    if not found then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired';
    end if;

    if v_authorization.code_challenge is not null then
        if code_verifier is null
           or char_length(code_verifier) not between 43 and 128
           or code_verifier !~ '^[A-Za-z0-9._~-]+$'
        then
            raise exception using
                errcode = 'P0001',
                message = 'MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired';
        end if;
        v_verifier_challenge := translate(
            rtrim(
                encode(
                    extensions.digest(convert_to(code_verifier, 'UTF8'), 'sha256'),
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
    end if;

    update public.oauth_action_authorizations as auth_request
       set status = 'consumed',
           consumed_at = clock_timestamp()
     where auth_request.authorization_id = v_authorization.authorization_id;

    update public.oauth_action_grants as grant_row
       set revoked_at = clock_timestamp()
     where grant_row.user_id = v_authorization.user_id
       and grant_row.client_id = api_oauth_exchange_authorization_code.client_id
       and grant_row.revoked_at is null;

    insert into public.oauth_action_grants(user_id, client_id, scope)
    values (
        v_authorization.user_id,
        client_id,
        v_authorization.scope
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

create or replace function public.api_oauth_refresh_access_token(
    client_id text,
    client_secret text,
    refresh_token text,
    scope text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_client record;
    v_refresh record;
    v_access_token text := public._molip_oauth_random_token('molip_at_');
    v_refresh_token text := public._molip_oauth_random_token('molip_rt_');
begin
    select client.client_id, client.client_secret_hash
      into v_client
      from public.oauth_action_clients as client
     where client.client_id = api_oauth_refresh_access_token.client_id
       and client.enabled
     for share;
    if not found
       or client_secret is null
       or char_length(client_secret) not between 16 and 512
       or v_client.client_secret_hash is distinct from
          public._molip_oauth_hash(client_secret)
    then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_OAUTH_INVALID_CLIENT: Client authentication failed';
    end if;
    if scope is not null and scope is distinct from 'roadmap.write' then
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
       and grant_row.client_id = api_oauth_refresh_access_token.client_id
     where refresh_row.token_hash = public._molip_oauth_hash(refresh_token)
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

create or replace function public.api_oauth_revoke_action_grant(
    client_id text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
begin
    -- Disconnect is deliberately idempotent and does not disclose whether a
    -- client or grant exists. A disabled client remains revocable.
    if client_id is null or char_length(client_id) > 512 then
        return jsonb_build_object('disconnected', true);
    end if;

    -- Exchange takes this same lock before consuming a code or replacing the
    -- active grant. The shared order makes disconnect a hard boundary: either
    -- it wins and removes the code, or it follows exchange and revokes the
    -- newly issued family before returning.
    perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext(api_oauth_revoke_action_grant.client_id),
        pg_catalog.hashtext(v_user::text)
    );

    delete from public.oauth_action_authorizations as auth_request
     where auth_request.user_id = v_user
       and auth_request.client_id = api_oauth_revoke_action_grant.client_id
       and auth_request.status in ('pending', 'approved');

    with revoked as (
        update public.oauth_action_grants as grant_row
           set revoked_at = coalesce(grant_row.revoked_at, clock_timestamp())
         where grant_row.user_id = v_user
           and grant_row.client_id = api_oauth_revoke_action_grant.client_id
        returning grant_row.grant_id
    ), deleted_access as (
        delete from public.oauth_action_access_tokens as access_row
         where access_row.grant_id in (
             select revoked.grant_id from revoked
         )
        returning access_row.grant_id
    )
    delete from public.oauth_action_refresh_tokens as refresh_row
     where refresh_row.grant_id in (
         select revoked.grant_id from revoked
     );

    return jsonb_build_object('disconnected', true);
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

    return jsonb_build_object(
        'access_tokens', v_access_count,
        'refresh_tokens', v_refresh_count,
        'grants', v_grant_count,
        'authorizations', v_authorization_count,
        'token_attempts', v_attempt_count
    );
end;
$$;

-- Account deletion predates action-client tokens and originally resolved
-- auth.uid() directly. Route it through the shared web-session guard so an
-- Action token cannot bypass the Edge router by invoking PostgREST RPC.
create or replace function public.api_delete_account()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
    v_user uuid := auth.uid();
    v_oauth_client_id text := auth.jwt() ->> 'client_id';
    v_session_claim text := auth.jwt() ->> 'session_id';
    v_session uuid;
    v_now timestamptz := clock_timestamp();
begin
    if v_user is null then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_AUTH: Authentication required';
    end if;
    if v_oauth_client_id is not null then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_FORBIDDEN: OAuth action tokens are restricted to their action endpoint';
    end if;

    perform 1
      from auth.users as users
     where users.id = v_user
     for update;

    if not found
       and not exists (
           select 1
             from public.profiles as profile
            where profile.id = v_user
       )
    then
        return jsonb_build_object('deleted', true);
    end if;

    if v_session_claim is null
       or v_session_claim !~
          '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_REAUTH: A recent sign-in is required';
    end if;
    v_session := v_session_claim::uuid;

    perform 1
      from auth.sessions as session
     where session.id = v_session
       and session.user_id = v_user
       and session.created_at >= v_now - interval '10 minutes'
       and session.created_at <= v_now
     for share;

    if not found then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_REAUTH: A recent sign-in is required';
    end if;

    perform 1
      from public.profiles as profile
     where profile.id = v_user
     for update;

    delete from public.focus_states as state
     where state.user_id = v_user;
    delete from public.timer_segments as segment
     where segment.user_id = v_user;
    delete from public.timers as timer
     where timer.user_id = v_user;
    delete from public.tasks as task
     where task.user_id = v_user;
    delete from public.projects as project
     where project.user_id = v_user;
    delete from public.idempotency_keys as item
     where item.user_id = v_user;

    delete from auth.users as users
     where users.id = v_user;

    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: User not found';
    end if;

    return jsonb_build_object('deleted', true);
end;
$$;

revoke all on function public.api_delete_account()
    from public, anon;
grant execute on function public.api_delete_account()
    to authenticated;

comment on function public.api_delete_account() is
    'Idempotently deletes only a recent web session account; OAuth action tokens are rejected by the shared user guard.';

create or replace function public.api_import_gpt_roadmap(
    payload jsonb,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
    v_user uuid := auth.uid();
    v_client_id text := auth.jwt() ->> 'client_id';
    v_provider text := auth.jwt() #>> '{app_metadata,provider}';
    v_providers jsonb := auth.jwt() #> '{app_metadata,providers}';
    v_payload jsonb := payload;
    v_key text := key;
    v_hash bytea;
    v_existing record;
    v_project jsonb;
    v_project_id uuid;
    v_project_name text;
    v_project_color text;
    v_stages jsonb;
    v_stage jsonb;
    v_stage_id uuid;
    v_stage_count integer;
    v_stage_title text;
    v_stage_description text;
    v_stage_start_date date;
    v_stage_target_date date;
    v_tasks jsonb;
    v_task jsonb;
    v_stage_task_count integer;
    v_task_count integer := 0;
    v_task_title text;
    v_task_notes text;
    v_task_estimate integer;
    v_task_priority smallint;
    v_task_scheduled_date date;
    v_number numeric;
    v_response jsonb;
begin
    -- This function intentionally does not call _molip_require_user(): that
    -- helper rejects every action-client identity. Rebuild the narrow identity
    -- boundary here and require an explicitly registered broker client.
    if v_user is null or v_client_id is null then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_FORBIDDEN: A registered OAuth action client is required';
    end if;
    if v_provider is distinct from 'google'
       or v_providers is distinct from '["google"]'::jsonb
    then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_FORBIDDEN: A Google-only Molip account is required';
    end if;
    if not exists (
        select 1
          from public.oauth_action_clients as action_client
         where action_client.client_id = v_client_id
           and action_client.enabled
    ) then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_FORBIDDEN: OAuth action client is not allowed';
    end if;
    if not exists (
        select 1 from public.profiles as profile where profile.id = v_user
    ) then
        raise exception using
            errcode = '28000',
            message = 'MOLIP_AUTH: Authenticated profile is unavailable';
    end if;
    if not exists (
        select 1
          from public.account_consents as consent
         where consent.user_id = v_user
           and consent.terms_version = '2026-08-02'
           and consent.privacy_version = '2026-08-02'
    ) then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONSENT_REQUIRED: Current legal documents must be accepted';
    end if;

    if v_key is null
       or char_length(v_key) not between 8 and 200
       or v_key !~ '^[!-~]+$'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be 8 to 200 visible ASCII characters';
    end if;
    if v_payload is null
       or jsonb_typeof(v_payload) <> 'object'
       or (v_payload - array['project', 'stages']::text[]) <> '{}'::jsonb
       or not (v_payload ? 'project')
       or not (v_payload ? 'stages')
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: payload must contain only project and stages';
    end if;
    if octet_length(v_payload::text) > 65536 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: payload must not exceed 64 KiB';
    end if;

    v_project := v_payload -> 'project';
    if jsonb_typeof(v_project) <> 'object'
       or (v_project - array['name', 'color']::text[]) <> '{}'::jsonb
       or not (v_project ? 'name')
       or jsonb_typeof(v_project -> 'name') <> 'string'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: invalid project payload';
    end if;
    v_project_name := btrim(v_project ->> 'name');
    if char_length(v_project_name) not between 1 and 120 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: project name must be between 1 and 120 characters';
    end if;
    if v_project ? 'color' then
        if jsonb_typeof(v_project -> 'color') not in ('string', 'null') then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: project color must be #RRGGBB or null';
        end if;
        if jsonb_typeof(v_project -> 'color') = 'string' then
            v_project_color := v_project ->> 'color';
            if v_project_color !~ '^#[0-9A-Fa-f]{6}$' then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: project color must use #RRGGBB format';
            end if;
        end if;
    end if;

    v_stages := v_payload -> 'stages';
    if jsonb_typeof(v_stages) <> 'array' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: stages must be an array';
    end if;
    v_stage_count := jsonb_array_length(v_stages);
    if v_stage_count not between 1 and 12 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: stages must contain 1 to 12 items';
    end if;

    -- Validate the complete graph before the first content row is written.
    for v_stage_index in 0..v_stage_count - 1 loop
        v_stage := v_stages -> v_stage_index;
        if jsonb_typeof(v_stage) <> 'object'
           or (v_stage - array[
               'title', 'description', 'start_date', 'target_date', 'tasks'
           ]::text[]) <> '{}'::jsonb
           or not (v_stage ? 'title')
           or not (v_stage ? 'tasks')
           or jsonb_typeof(v_stage -> 'title') <> 'string'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: invalid roadmap stage payload';
        end if;
        v_stage_title := btrim(v_stage ->> 'title');
        if char_length(v_stage_title) not between 1 and 120 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: stage title must be between 1 and 120 characters';
        end if;
        if v_stage ? 'description' then
            if jsonb_typeof(v_stage -> 'description') <> 'string'
               or char_length(v_stage ->> 'description') > 1000
            then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: stage description must be a string of at most 1000 characters';
            end if;
        end if;

        v_stage_start_date := null;
        v_stage_target_date := null;
        if v_stage ? 'start_date' then
            if jsonb_typeof(v_stage -> 'start_date') not in ('string', 'null') then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: stage start_date must be a date or null';
            end if;
            if jsonb_typeof(v_stage -> 'start_date') = 'string' then
                if (v_stage ->> 'start_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage start_date must use YYYY-MM-DD';
                end if;
                begin
                    v_stage_start_date := (v_stage ->> 'start_date')::date;
                exception when invalid_datetime_format or datetime_field_overflow then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage start_date is invalid';
                end;
                if not isfinite(v_stage_start_date)
                   or v_stage_start_date not between date '0001-01-01' and date '9999-12-31'
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage start_date is outside the supported range';
                end if;
            end if;
        end if;
        if v_stage ? 'target_date' then
            if jsonb_typeof(v_stage -> 'target_date') not in ('string', 'null') then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: stage target_date must be a date or null';
            end if;
            if jsonb_typeof(v_stage -> 'target_date') = 'string' then
                if (v_stage ->> 'target_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage target_date must use YYYY-MM-DD';
                end if;
                begin
                    v_stage_target_date := (v_stage ->> 'target_date')::date;
                exception when invalid_datetime_format or datetime_field_overflow then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage target_date is invalid';
                end;
                if not isfinite(v_stage_target_date)
                   or v_stage_target_date not between date '0001-01-01' and date '9999-12-31'
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage target_date is outside the supported range';
                end if;
            end if;
        end if;
        if v_stage_start_date is not null
           and v_stage_target_date is not null
           and v_stage_start_date > v_stage_target_date
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: stage start_date must not follow target_date';
        end if;

        v_tasks := v_stage -> 'tasks';
        if jsonb_typeof(v_tasks) <> 'array' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: stage tasks must be an array';
        end if;
        v_stage_task_count := jsonb_array_length(v_tasks);
        if v_stage_task_count not between 1 and 25 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: each stage must contain 1 to 25 tasks';
        end if;
        v_task_count := v_task_count + v_stage_task_count;
        if v_task_count > 100 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: roadmap must contain at most 100 tasks';
        end if;

        for v_task_index in 0..v_stage_task_count - 1 loop
            v_task := v_tasks -> v_task_index;
            if jsonb_typeof(v_task) <> 'object'
               or (v_task - array[
                   'title', 'notes', 'estimate_minutes', 'priority',
                   'scheduled_date'
               ]::text[]) <> '{}'::jsonb
               or not (v_task ? 'title')
               or jsonb_typeof(v_task -> 'title') <> 'string'
            then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: invalid roadmap task payload';
            end if;
            v_task_title := btrim(v_task ->> 'title');
            if char_length(v_task_title) not between 1 and 300 then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: task title must be between 1 and 300 characters';
            end if;
            if v_task ? 'notes' then
                if jsonb_typeof(v_task -> 'notes') <> 'string'
                   or char_length(v_task ->> 'notes') > 5000
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: task notes must be a string of at most 5000 characters';
                end if;
            end if;
            if v_task ? 'estimate_minutes' then
                if jsonb_typeof(v_task -> 'estimate_minutes') <> 'number' then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: estimate_minutes must be an integer';
                end if;
                v_number := (v_task ->> 'estimate_minutes')::numeric;
                if v_number <> trunc(v_number)
                   or v_number not between 0 and 10080
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: estimate_minutes must be an integer between 0 and 10080';
                end if;
            end if;
            if v_task ? 'priority' then
                if jsonb_typeof(v_task -> 'priority') <> 'number' then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: priority must be an integer';
                end if;
                v_number := (v_task ->> 'priority')::numeric;
                if v_number <> trunc(v_number) or v_number not between 0 and 4 then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: priority must be an integer between 0 and 4';
                end if;
            end if;

            v_task_scheduled_date := null;
            if v_task ? 'scheduled_date' then
                if jsonb_typeof(v_task -> 'scheduled_date') not in ('string', 'null') then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: scheduled_date must be a date or null';
                end if;
                if jsonb_typeof(v_task -> 'scheduled_date') = 'string' then
                    if (v_task ->> 'scheduled_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: scheduled_date must use YYYY-MM-DD';
                    end if;
                    begin
                        v_task_scheduled_date := (v_task ->> 'scheduled_date')::date;
                    exception when invalid_datetime_format or datetime_field_overflow then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: scheduled_date is invalid';
                    end;
                    if not isfinite(v_task_scheduled_date)
                       or v_task_scheduled_date not between date '0001-01-01' and date '9999-12-31'
                    then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: scheduled_date is outside the supported range';
                    end if;
                    if v_stage_start_date is not null
                       and v_task_scheduled_date < v_stage_start_date
                    then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: roadmap task must start within its stage period';
                    end if;
                    if v_stage_target_date is not null
                       and v_task_scheduled_date > v_stage_target_date
                    then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: roadmap task must end within its stage period';
                    end if;
                end if;
            end if;
        end loop;
    end loop;

    v_hash := public._molip_request_hash('api_import_gpt_roadmap', v_payload);
    perform 1
      from public.profiles as profile
     where profile.id = v_user
     for update;
    delete from public.idempotency_keys as item
     where item.user_id = v_user
       and item.expires_at <= clock_timestamp();
    select item.method, item.path, item.request_hash, item.response_body
      into v_existing
      from public.idempotency_keys as item
     where item.user_id = v_user
       and item.key = v_key;
    if found then
        if v_existing.method <> 'POST'
           or v_existing.path <> 'api_import_gpt_roadmap'
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        if v_existing.response_body ->> '_molip_replay_state' in (
            'project_deleted',
            'resource_unavailable'
        ) then
            raise exception using
                errcode = 'P0002',
                message = 'MOLIP_NOT_FOUND: Project';
        end if;
        return v_existing.response_body;
    end if;

    if (
        select count(*)
          from public.idempotency_keys as item
         where item.user_id = v_user
           and item.path = 'api_import_gpt_roadmap'
           and item.created_at > clock_timestamp() - interval '1 hour'
    ) >= 10 then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_RATE_LIMIT: At most 10 roadmap imports are allowed per hour';
    end if;

    insert into public.projects(user_id, name, color)
    values (v_user, v_project_name, v_project_color)
    returning id into v_project_id;

    for v_stage_index in 0..v_stage_count - 1 loop
        v_stage := v_stages -> v_stage_index;
        v_stage_title := btrim(v_stage ->> 'title');
        v_stage_description := coalesce(v_stage ->> 'description', '');
        v_stage_start_date := case
            when jsonb_typeof(v_stage -> 'start_date') = 'string'
            then (v_stage ->> 'start_date')::date
            else null
        end;
        v_stage_target_date := case
            when jsonb_typeof(v_stage -> 'target_date') = 'string'
            then (v_stage ->> 'target_date')::date
            else null
        end;

        insert into public.roadmap_stages(
            user_id,
            project_id,
            title,
            description,
            start_date,
            target_date,
            position
        ) values (
            v_user,
            v_project_id,
            v_stage_title,
            v_stage_description,
            v_stage_start_date,
            v_stage_target_date,
            (v_stage_index + 1) * 1024
        ) returning id into v_stage_id;

        v_tasks := v_stage -> 'tasks';
        v_stage_task_count := jsonb_array_length(v_tasks);
        for v_task_index in 0..v_stage_task_count - 1 loop
            v_task := v_tasks -> v_task_index;
            v_task_title := btrim(v_task ->> 'title');
            v_task_notes := coalesce(v_task ->> 'notes', '');
            v_task_estimate := coalesce(
                (v_task ->> 'estimate_minutes')::integer,
                0
            );
            v_task_priority := coalesce(
                (v_task ->> 'priority')::smallint,
                2
            );
            v_task_scheduled_date := case
                when jsonb_typeof(v_task -> 'scheduled_date') = 'string'
                then (v_task ->> 'scheduled_date')::date
                else null
            end;

            insert into public.tasks(
                user_id,
                project_id,
                roadmap_stage_id,
                roadmap_position,
                title,
                notes,
                estimate_minutes,
                priority,
                scheduled_date
            ) values (
                v_user,
                v_project_id,
                v_stage_id,
                (v_task_index + 1) * 1024,
                v_task_title,
                v_task_notes,
                v_task_estimate,
                v_task_priority,
                v_task_scheduled_date
            );
        end loop;
    end loop;

    v_response := jsonb_build_object(
        'project', jsonb_build_object(
            'id', v_project_id,
            'name', v_project_name,
            'color', v_project_color
        ),
        'created', jsonb_build_object(
            'stages', v_stage_count,
            'tasks', v_task_count
        )
    );
    insert into public.idempotency_keys(
        user_id,
        key,
        method,
        path,
        request_hash,
        status_code,
        response_body,
        resource_kind,
        resource_id
    ) values (
        v_user,
        v_key,
        'POST',
        'api_import_gpt_roadmap',
        v_hash,
        201,
        v_response,
        'project',
        v_project_id
    );
    return v_response;
end;
$$;

create or replace function public.api_import_gpt_roadmap_oauth(
    access_token text,
    payload jsonb,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_token record;
    v_claims jsonb;
    v_response jsonb;
begin
    if access_token is null
       or char_length(access_token) not between 32 and 512
       or access_token !~ '^[!-~]+$'
    then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_OAUTH_INVALID_TOKEN: Access token is invalid or expired';
    end if;

    select
        access_row.token_hash,
        access_row.grant_id,
        grant_row.user_id,
        grant_row.client_id,
        grant_row.scope
      into v_token
      from public.oauth_action_access_tokens as access_row
      join public.oauth_action_grants as grant_row
        on grant_row.grant_id = access_row.grant_id
      join public.oauth_action_clients as client
        on client.client_id = grant_row.client_id
       and client.enabled
     where access_row.token_hash = public._molip_oauth_hash(access_token)
       and access_row.expires_at > clock_timestamp()
       and grant_row.expires_at > clock_timestamp()
       and grant_row.revoked_at is null
       and grant_row.scope = 'roadmap.write'
     for update of access_row, grant_row;
    if not found then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_OAUTH_INVALID_TOKEN: Access token is invalid or expired';
    end if;

    update public.oauth_action_access_tokens as access_row
       set last_used_at = clock_timestamp()
     where access_row.token_hash = v_token.token_hash;
    update public.oauth_action_grants as grant_row
       set last_used_at = clock_timestamp()
     where grant_row.grant_id = v_token.grant_id;

    v_claims := jsonb_build_object(
        'sub', v_token.user_id,
        'role', 'authenticated',
        'client_id', v_token.client_id,
        'app_metadata', jsonb_build_object(
            'provider', 'google',
            'providers', jsonb_build_array('google')
        )
    );
    perform set_config('request.jwt.claims', v_claims::text, true);
    perform set_config('request.jwt.claim.sub', v_token.user_id::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);

    v_response := public.api_import_gpt_roadmap(payload, key);
    return v_response;
end;
$$;

revoke all on function public.api_import_gpt_roadmap(jsonb, text)
    from public, anon, authenticated;
grant execute on function public.api_import_gpt_roadmap(jsonb, text)
    to service_role;

revoke all on function public.api_import_gpt_roadmap_oauth(text, jsonb, text)
    from public, anon, authenticated;
grant execute on function public.api_import_gpt_roadmap_oauth(text, jsonb, text)
    to service_role;

revoke all on function public.api_oauth_register_action_client(
    text,
    text,
    text,
    text
) from public, anon, authenticated;
grant execute on function public.api_oauth_register_action_client(
    text,
    text,
    text,
    text
) to service_role;

revoke all on function public.api_oauth_create_authorization_request(
    text,
    text,
    text,
    text,
    text,
    text,
    text
) from public, anon, authenticated;
grant execute on function public.api_oauth_create_authorization_request(
    text,
    text,
    text,
    text,
    text,
    text,
    text
) to service_role;

revoke all on function public.api_oauth_record_token_attempt(text, text)
    from public, anon, authenticated;
grant execute on function public.api_oauth_record_token_attempt(text, text)
    to service_role;

revoke all on function public.api_oauth_exchange_authorization_code(
    text,
    text,
    text,
    text,
    text
) from public, anon, authenticated;
grant execute on function public.api_oauth_exchange_authorization_code(
    text,
    text,
    text,
    text,
    text
) to service_role;

revoke all on function public.api_oauth_refresh_access_token(
    text,
    text,
    text,
    text
) from public, anon, authenticated;
grant execute on function public.api_oauth_refresh_access_token(
    text,
    text,
    text,
    text
) to service_role;

revoke all on function public.api_oauth_revoke_action_grant(text)
    from public, anon;
grant execute on function public.api_oauth_revoke_action_grant(text)
    to authenticated;

revoke all on function public.api_oauth_authorization_details(uuid)
    from public, anon;
revoke all on function public.api_oauth_approve_authorization(uuid)
    from public, anon;
revoke all on function public.api_oauth_deny_authorization(uuid)
    from public, anon;
grant execute on function public.api_oauth_authorization_details(uuid)
    to authenticated;
grant execute on function public.api_oauth_approve_authorization(uuid)
    to authenticated;
grant execute on function public.api_oauth_deny_authorization(uuid)
    to authenticated;

revoke all on function public._molip_oauth_hash(text)
    from public, anon, authenticated;
revoke all on function public._molip_oauth_random_token(text)
    from public, anon, authenticated;
revoke all on function public._molip_require_google_web_user()
    from public, anon, authenticated;
revoke all on function public._molip_purge_expired_oauth_data()
    from public, anon, authenticated, service_role;

comment on table public.oauth_action_clients is
    'Private registry for first-party OAuth broker clients. Only secret hashes and exact redirect URIs are stored.';
comment on table public.oauth_action_authorizations is
    'Short-lived OAuth authorization requests. Authorization codes are stored only as SHA-256 hashes.';
comment on table public.oauth_action_grants is
    'Revocable roadmap.write grants linking one Molip user to one registered Action client.';
comment on table public.oauth_action_access_tokens is
    'Short-lived opaque access tokens stored only as SHA-256 hashes.';
comment on table public.oauth_action_refresh_tokens is
    'Rotating opaque refresh tokens stored only as SHA-256 hashes. Consumed hashes remain until family expiry solely to detect replay.';
comment on function public.api_import_gpt_roadmap(jsonb, text) is
    'Internal atomic roadmap import used only by the service-role OAuth wrapper. The response deliberately excludes task content.';
comment on function public.api_import_gpt_roadmap_oauth(text, jsonb, text) is
    'Validates one opaque roadmap.write access token, binds its user internally, and atomically imports a roadmap.';
comment on function public.api_oauth_revoke_action_grant(text) is
    'Idempotently disconnects the authenticated Google web user from one OAuth Action client and removes its active token hashes without disclosing client existence.';
comment on function public._molip_purge_expired_oauth_data() is
    'Private bounded hourly purge for expired or revoked OAuth broker state and old token-attempt hashes.';

select cron.schedule(
    'molip-oauth-data-retention',
    '37 * * * *',
    $command$select public._molip_purge_expired_oauth_data();$command$
);

-- The GPT Action disclosure is a material legal update. Keep the append-only
-- ledger and advance only the exact document pair required by product APIs.
create or replace function public.api_current_consent_status()
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
    with current_consent as (
        select consent.accepted_at
          from public.account_consents as consent
         where consent.user_id = public._molip_require_user()
           and consent.terms_version = '2026-08-02'
           and consent.privacy_version = '2026-08-02'
         order by consent.accepted_at desc
         limit 1
    )
    select jsonb_build_object(
        'consent_required',
        not exists (select 1 from current_consent),
        'consent_version',
        case
            when exists (select 1 from current_consent)
            then '2026-08-02'::text
            else null
        end,
        'required_version',
        '2026-08-02'::text,
        'accepted_at',
        (select accepted_at from current_consent)
    );
$$;

create or replace function public.api_record_current_consent(
    document_version text,
    locale text,
    age_confirmed_14_plus boolean,
    terms_accepted boolean,
    privacy_acknowledged boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_locale text := locale;
begin
    if document_version is distinct from '2026-08-02' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: document_version is not current';
    end if;
    if v_locale is null or v_locale not in ('ko', 'en', 'ja', 'zh-CN') then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: locale is not supported';
    end if;
    if age_confirmed_14_plus is distinct from true
       or terms_accepted is distinct from true
       or privacy_acknowledged is distinct from true
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: all legal confirmations are required';
    end if;

    insert into public.account_consents(
        user_id,
        terms_version,
        privacy_version,
        locale,
        age_confirmed_14_plus,
        terms_accepted,
        privacy_acknowledged
    ) values (
        v_user,
        document_version,
        document_version,
        v_locale,
        age_confirmed_14_plus,
        terms_accepted,
        privacy_acknowledged
    ) on conflict (user_id, terms_version, privacy_version) do nothing;

    update public.profiles as profile
       set locale = v_locale
     where profile.id = v_user;
    return public.api_current_consent_status();
end;
$$;

create or replace function public.api_require_current_consent()
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
begin
    if not exists (
        select 1
          from public.account_consents as consent
         where consent.user_id = v_user
           and consent.terms_version = '2026-08-02'
           and consent.privacy_version = '2026-08-02'
    ) then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONSENT_REQUIRED: Current legal documents must be accepted';
    end if;
end;
$$;

comment on function public.api_record_current_consent(
    text,
    text,
    boolean,
    boolean,
    boolean
) is
    'Idempotently records acceptance of the exact current terms/privacy pair for auth.uid().';

commit;
