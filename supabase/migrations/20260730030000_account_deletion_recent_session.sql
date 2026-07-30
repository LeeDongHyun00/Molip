-- Destructive account deletion requires a newly created authentication
-- session. Token refreshes deliberately do not extend this window: the JWT
-- session_id must still reference the same user's auth.sessions row.

begin;

create or replace function public.api_delete_account()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
    v_user uuid := auth.uid();
    v_session_claim text := auth.jwt() ->> 'session_id';
    v_session uuid;
    v_now timestamptz := clock_timestamp();
begin
    if v_user is null then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_AUTH: Authentication required';
    end if;

    -- A valid JWT can outlive the account row it deleted. Serializing on the
    -- Auth identity makes DELETE safely replayable when the first response was
    -- lost, without allowing an old session to delete an account that exists.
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
    'Idempotently deletes only auth.uid() after its JWT session_id proves a same-user auth session created within the previous ten minutes.';

commit;
