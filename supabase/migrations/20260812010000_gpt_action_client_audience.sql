-- Bind the public GPT roadmap endpoint to one explicitly designated
-- confidential OAuth client. A token issued to another enabled roadmap.write
-- client must never be accepted merely because it has the same scope.

begin;

create table public.oauth_action_endpoint_clients (
    endpoint text primary key,
    client_id text not null unique
        references public.oauth_action_clients(client_id) on delete restrict,
    created_at timestamptz not null default clock_timestamp(),
    updated_at timestamptz not null default clock_timestamp(),
    constraint oauth_action_endpoint_clients_endpoint
        check (endpoint = 'gpt.roadmaps.create')
);

alter table public.oauth_action_endpoint_clients enable row level security;
revoke all on table public.oauth_action_endpoint_clients
    from public, anon, authenticated;
grant select, insert, update, delete on table public.oauth_action_endpoint_clients
    to service_role;

create trigger molip_oauth_action_endpoint_clients_touch_updated_at
before update on public.oauth_action_endpoint_clients
for each row execute function public._molip_touch_updated_at();

-- Existing production installs already registered the live client under this
-- exact consent-screen name. A display name is not an identifier: bind only
-- when it identifies exactly one enabled client. Fresh databases remain
-- unbound until an operator or test fixture explicitly selects a client and
-- therefore fail closed; ambiguous production data aborts the migration
-- rather than silently choosing a client by creation time.
do $migration$
declare
    v_candidate_count integer;
    v_client_id text;
begin
    select count(*)::integer, min(client.client_id)
      into v_candidate_count, v_client_id
      from public.oauth_action_clients as client
     where client.client_name = 'Molip Roadmap GPT'
       and client.enabled;

    if v_candidate_count > 1 then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_OAUTH_AUDIENCE_BINDING_AMBIGUOUS: Multiple enabled clients share the Molip Roadmap GPT display name';
    end if;

    if v_candidate_count = 1 then
        insert into public.oauth_action_endpoint_clients(endpoint, client_id)
        values ('gpt.roadmaps.create', v_client_id);
    end if;
end;
$migration$;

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
      join public.oauth_action_endpoint_clients as endpoint_client
        on endpoint_client.client_id = grant_row.client_id
       and endpoint_client.endpoint = 'gpt.roadmaps.create'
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

revoke all on function public.api_import_gpt_roadmap_oauth(text, jsonb, text)
    from public, anon, authenticated;
grant execute on function public.api_import_gpt_roadmap_oauth(text, jsonb, text)
    to service_role;

comment on table public.oauth_action_endpoint_clients is
    'Private audience binding from a public Action endpoint to its one accepted confidential OAuth client.';
comment on function public.api_import_gpt_roadmap_oauth(text, jsonb, text) is
    'Validates one endpoint-bound opaque roadmap.write token, binds its user internally, and atomically imports a roadmap.';

commit;
