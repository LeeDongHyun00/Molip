-- Let a signed-in Molip user withdraw every GPT Action connection from the
-- account settings surface, independently of the current legal-consent gate.

begin;

create or replace function public.api_oauth_revoke_all_action_grants()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_client_id text;
begin
    -- Token exchange and single-client disconnect take the same per-user,
    -- per-client transaction lock. Lock every currently associated client in
    -- a deterministic order so this all-client operation is equally a hard
    -- boundary and concurrent disconnects cannot deadlock each other.
    for v_client_id in
        select associated.client_id
          from (
              select grant_row.client_id
                from public.oauth_action_grants as grant_row
               where grant_row.user_id = v_user
              union
              select auth_request.client_id
                from public.oauth_action_authorizations as auth_request
               where auth_request.user_id = v_user
                 and auth_request.status in ('pending', 'approved')
          ) as associated
         order by associated.client_id
    loop
        perform pg_catalog.pg_advisory_xact_lock(
            pg_catalog.hashtext(v_client_id),
            pg_catalog.hashtext(v_user::text)
        );
    end loop;

    -- An approved but unexchanged code could otherwise reconnect the account
    -- immediately after the user disconnects. These rows contain only broker
    -- state, so removing them is both revocation and prompt data minimization.
    delete from public.oauth_action_authorizations as auth_request
     where auth_request.user_id = v_user
       and auth_request.status in ('pending', 'approved');

    with revoked as (
        update public.oauth_action_grants as grant_row
           set revoked_at = coalesce(grant_row.revoked_at, clock_timestamp())
         where grant_row.user_id = v_user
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

revoke all on function public.api_oauth_revoke_all_action_grants()
    from public, anon;
grant execute on function public.api_oauth_revoke_all_action_grants()
    to authenticated;

comment on function public.api_oauth_revoke_all_action_grants() is
    'Idempotently disconnects the authenticated Google web user from every OAuth Action client, removes active token hashes, and invalidates unexchanged user-bound authorization codes.';

commit;
