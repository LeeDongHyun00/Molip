begin;

alter table public.oauth_action_endpoint_clients
  drop constraint oauth_action_endpoint_clients_endpoint;
alter table public.oauth_action_endpoint_clients
  add constraint oauth_action_endpoint_clients_endpoint
  check (endpoint in ('gpt.roadmaps.create', 'mcp.roadmaps.create'));

-- A separate pre-registered confidential client binds each opaque MCP grant
-- to the one canonical /mcp resource. Never reuse the GPT Action client.
create or replace function public._molip_mcp_user(access_token text)
returns uuid language plpgsql security definer
set search_path = pg_catalog, public as $$
declare v_user uuid;
begin
  if access_token is null or char_length(access_token) not between 32 and 512
     or access_token !~ '^[!-~]+$' then
    raise exception using errcode = '42501', message = 'MOLIP_OAUTH_INVALID_TOKEN: Invalid MCP token';
  end if;
  select g.user_id into v_user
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
  return v_user;
end;
$$;
revoke all on function public._molip_mcp_user(text) from public, anon, authenticated;
grant execute on function public._molip_mcp_user(text) to service_role;

create or replace function public.api_import_mcp_roadmap_oauth(access_token text, payload jsonb, key text)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public as $$
declare v_user uuid; v_client text;
begin
  v_user := public._molip_mcp_user(access_token);
  select client_id into strict v_client from public.oauth_action_endpoint_clients
    where endpoint = 'mcp.roadmaps.create';
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_user, 'role', 'authenticated', 'client_id', v_client,
    'app_metadata', jsonb_build_object('provider', 'google', 'providers', jsonb_build_array('google'))
  )::text, true);
  perform set_config('request.jwt.claim.sub', v_user::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  return public.api_import_gpt_roadmap(payload, key);
end;
$$;
revoke all on function public.api_import_mcp_roadmap_oauth(text, jsonb, text) from public, anon, authenticated;
grant execute on function public.api_import_mcp_roadmap_oauth(text, jsonb, text) to service_role;

-- Enforce PKCE at the database boundary even if an old Edge version is used.
create or replace function public._molip_require_mcp_pkce()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if exists (select 1 from public.oauth_action_endpoint_clients
    where endpoint = 'mcp.roadmaps.create' and client_id = new.client_id)
    and (new.code_challenge is null or new.code_challenge_method is distinct from 'S256') then
    raise exception using errcode = '22023', message = 'MOLIP_VALIDATION: MCP requires S256 PKCE';
  end if;
  return new;
end;
$$;
revoke all on function public._molip_require_mcp_pkce() from public, anon, authenticated;
create trigger molip_require_mcp_pkce before insert or update on public.oauth_action_authorizations
  for each row execute function public._molip_require_mcp_pkce();

commit;
