-- Keep the public OAuth authorization entry point available under abusive
-- traffic without trusting spoofable network-identity headers.
--
-- The pre-login endpoint stores only opaque protocol fields, so an IP-derived
-- quota would add privacy and proxy-trust risks without reliably identifying a
-- person. Instead, the broker keeps a bounded per-client queue and replaces
-- the oldest unclaimed request when it is full. Once a signed-in Google user
-- claims a request, a separate per-user/client quota limits consent churn while
-- keeping claimed requests immune from anonymous queue pressure.

begin;

create index if not exists oauth_action_authorizations_client_pending_created_idx
    on public.oauth_action_authorizations(client_id, created_at, authorization_id)
    where status = 'pending' and user_id is null;

create index if not exists oauth_action_authorizations_client_user_created_idx
    on public.oauth_action_authorizations(client_id, user_id, created_at desc)
    where user_id is not null;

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

    if v_unclaimed_count >= c_unclaimed_client_limit then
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

create or replace function public.api_oauth_authorization_details(
    authorization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
    c_user_client_claim_limit constant integer := 10;
    v_user uuid := public._molip_require_google_web_user();
    v_email text;
    v_authorization record;
begin
    -- The same per-client lock used by queue insertion prevents an anonymous
    -- replacement from racing the transition from unclaimed to claimed.
    select client.client_id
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
       );
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: OAuth authorization request';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext(v_authorization.client_id),
        2
    );

    select
        auth_request.authorization_id,
        auth_request.redirect_uri,
        auth_request.scope,
        auth_request.user_id,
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

    if v_authorization.user_id is null then
        -- A client/user lock makes concurrent first views count exactly once.
        perform pg_catalog.pg_advisory_xact_lock(
            pg_catalog.hashtext(v_authorization.client_id),
            pg_catalog.hashtext(v_user::text)
        );
        if (
            select count(*)
              from public.oauth_action_authorizations as auth_request
             where auth_request.client_id = v_authorization.client_id
               and auth_request.user_id = v_user
               and auth_request.created_at > clock_timestamp() - interval '10 minutes'
        ) >= c_user_client_claim_limit then
            raise exception using
                errcode = 'P0001',
                message = 'MOLIP_OAUTH_AUTHORIZATION_RATE_LIMIT: Too many authorization requests';
        end if;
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

    -- Re-reading an already claimed request is intentionally idempotent and
    -- does not consume another allowance (page refresh and login round-trips).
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

comment on function public.api_oauth_create_authorization_request(
    text, text, text, text, text, text, text
) is
    'Creates an OAuth authorization request in a bounded per-client unclaimed queue. Anonymous load replaces only the oldest unclaimed request, preventing client-wide quota lockout without trusting network identity headers.';

comment on function public.api_oauth_authorization_details(uuid) is
    'Claims a pending OAuth request for the signed-in Google user. First claims are limited per user and client; repeat reads of the same claimed request are idempotent.';

-- Approval and denial are public authenticated RPCs too, so callers must not
-- be able to bypass the first-claim quota by skipping the details screen.
-- Keep their lock order identical to authorization_details: client queue lock,
-- row lock, then client/user claim lock.
create or replace function public.api_oauth_approve_authorization(
    authorization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    c_user_client_claim_limit constant integer := 10;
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

    select client.client_id
      into v_authorization
      from public.oauth_action_authorizations as auth_request
      join public.oauth_action_clients as client
        on client.client_id = auth_request.client_id
       and client.enabled
     where auth_request.authorization_id = api_oauth_approve_authorization.authorization_id
       and auth_request.status = 'pending'
       and auth_request.expires_at > clock_timestamp()
       and (auth_request.user_id is null or auth_request.user_id = v_user);
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: OAuth authorization request';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext(v_authorization.client_id),
        2
    );

    select auth_request.authorization_id,
           auth_request.redirect_uri,
           auth_request.state,
           auth_request.user_id,
           client.client_id
      into v_authorization
      from public.oauth_action_authorizations as auth_request
      join public.oauth_action_clients as client
        on client.client_id = auth_request.client_id
       and client.enabled
     where auth_request.authorization_id = api_oauth_approve_authorization.authorization_id
       and auth_request.status = 'pending'
       and auth_request.expires_at > clock_timestamp()
       and (auth_request.user_id is null or auth_request.user_id = v_user)
     for update of auth_request;
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: OAuth authorization request';
    end if;

    if v_authorization.user_id is null then
        perform pg_catalog.pg_advisory_xact_lock(
            pg_catalog.hashtext(v_authorization.client_id),
            pg_catalog.hashtext(v_user::text)
        );
        if (
            select count(*)
              from public.oauth_action_authorizations as auth_request
             where auth_request.client_id = v_authorization.client_id
               and auth_request.user_id = v_user
               and auth_request.created_at > clock_timestamp() - interval '10 minutes'
        ) >= c_user_client_claim_limit then
            raise exception using
                errcode = 'P0001',
                message = 'MOLIP_OAUTH_AUTHORIZATION_RATE_LIMIT: Too many authorization requests';
        end if;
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
     where auth_request.authorization_id = v_authorization.authorization_id;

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
    c_user_client_claim_limit constant integer := 10;
    v_user uuid := public._molip_require_google_web_user();
    v_authorization record;
begin
    select client.client_id
      into v_authorization
      from public.oauth_action_authorizations as auth_request
      join public.oauth_action_clients as client
        on client.client_id = auth_request.client_id
       and client.enabled
     where auth_request.authorization_id = api_oauth_deny_authorization.authorization_id
       and auth_request.status = 'pending'
       and auth_request.expires_at > clock_timestamp()
       and (auth_request.user_id is null or auth_request.user_id = v_user);
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: OAuth authorization request';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext(v_authorization.client_id),
        2
    );

    select auth_request.authorization_id,
           auth_request.redirect_uri,
           auth_request.state,
           auth_request.user_id,
           client.client_id
      into v_authorization
      from public.oauth_action_authorizations as auth_request
      join public.oauth_action_clients as client
        on client.client_id = auth_request.client_id
       and client.enabled
     where auth_request.authorization_id = api_oauth_deny_authorization.authorization_id
       and auth_request.status = 'pending'
       and auth_request.expires_at > clock_timestamp()
       and (auth_request.user_id is null or auth_request.user_id = v_user)
     for update of auth_request;
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: OAuth authorization request';
    end if;

    if v_authorization.user_id is null then
        perform pg_catalog.pg_advisory_xact_lock(
            pg_catalog.hashtext(v_authorization.client_id),
            pg_catalog.hashtext(v_user::text)
        );
        if (
            select count(*)
              from public.oauth_action_authorizations as auth_request
             where auth_request.client_id = v_authorization.client_id
               and auth_request.user_id = v_user
               and auth_request.created_at > clock_timestamp() - interval '10 minutes'
        ) >= c_user_client_claim_limit then
            raise exception using
                errcode = 'P0001',
                message = 'MOLIP_OAUTH_AUTHORIZATION_RATE_LIMIT: Too many authorization requests';
        end if;
    end if;

    update public.oauth_action_authorizations as auth_request
       set user_id = v_user,
           status = 'denied',
           decided_at = clock_timestamp()
     where auth_request.authorization_id = v_authorization.authorization_id;

    return jsonb_build_object(
        'redirect_uri', v_authorization.redirect_uri,
        'state', v_authorization.state
    );
end;
$$;

comment on function public.api_oauth_approve_authorization(uuid) is
    'Approves a pending OAuth request for the signed-in Google user. First claims are limited per user and client; a direct RPC call cannot bypass the consent-details quota.';

comment on function public.api_oauth_deny_authorization(uuid) is
    'Denies a pending OAuth request for the signed-in Google user. First claims are limited per user and client; a direct RPC call cannot bypass the consent-details quota.';

commit;
