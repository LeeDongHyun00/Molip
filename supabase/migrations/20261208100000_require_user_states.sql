-- A JWT outlives the account it names, so _molip_require_user() must tell a
-- deleted account (401) from an account whose profile row is missing (an
-- operator fault, 500). Only the failure branch changes; the success path is
-- identical to 20260802010000_gpt_roadmap_import.sql. CREATE OR REPLACE keeps
-- the owner and grants, but takes SECURITY DEFINER, STABLE and SET from this
-- text, so they are restated; the revoke re-asserts 20260726000000:1579.
begin;

set local lock_timeout = '5s';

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
        if not exists (
            select 1 from auth.users as users where users.id = v_user
        ) then
            raise exception using
                errcode = '28000',
                message = 'MOLIP_AUTH: Authenticated account no longer exists';
        end if;
        raise exception using
            errcode = '28000',
            message = 'MOLIP_PROFILE_MISSING: Authenticated profile is unavailable';
    end if;
    return v_user;
end;
$$;

revoke all on function public._molip_require_user() from public, anon, authenticated;

commit;
