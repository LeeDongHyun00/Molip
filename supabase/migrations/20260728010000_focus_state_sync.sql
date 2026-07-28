-- Canonical, revisioned focus state for cross-device timer convergence.
--
-- Historical timers and timer_segments remain the source of elapsed-time
-- accounting. focus_states is the single per-user synchronization cursor: every
-- active-timer transition updates it in the same transaction, and Realtime
-- publishes only this compact invalidation row.

begin;

create table public.focus_states (
    id uuid primary key default extensions.gen_random_uuid(),
    user_id uuid not null unique,
    current_timer_id uuid,
    revision bigint not null default 0,
    updated_at timestamptz not null default clock_timestamp(),
    constraint focus_states_revision_range check (
        revision between 0 and 9007199254740991
    )
);

alter table public.focus_states enable row level security;

create index focus_states_current_timer_idx
    on public.focus_states(current_timer_id);

create policy focus_states_select_own on public.focus_states
for select to authenticated
using (user_id = (select auth.uid()));

revoke all on table public.focus_states from anon, authenticated;
grant select on table public.focus_states to authenticated;
grant select on table public.focus_states to service_role;
grant update(updated_at) on table public.focus_states to service_role;

create or replace function public._molip_create_focus_state()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    insert into public.focus_states(user_id)
    values (new.id)
    on conflict (user_id) do nothing;
    return new;
end;
$$;

create or replace function public._molip_validate_focus_state_owner()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    if new.current_timer_id is not null
       and not exists (
           select 1
             from public.timers as timer
            where timer.id = new.current_timer_id
              and timer.user_id = new.user_id
       )
    then
        raise exception using
            errcode = '23503',
            message = 'MOLIP_CONFLICT: Focus timer owner does not match';
    end if;
    return null;
end;
$$;

create constraint trigger molip_focus_states_validate_timer_owner
after insert or update on public.focus_states
deferrable initially immediate
for each row execute function public._molip_validate_focus_state_owner();

create or replace function public._molip_prevent_timer_owner_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    if new.user_id is distinct from old.user_id then
        raise exception using
            errcode = '23514',
            message = 'MOLIP_CONFLICT: Timer owner is immutable';
    end if;
    return new;
end;
$$;

-- CREATE OR REPLACE becomes visible only when this migration commits. A legacy
-- three-argument RPC that selected its old function body before that commit can
-- therefore resume after the table locks are released. Require an explicit,
-- transaction-local capability at the table boundary so even such pinned old
-- bodies fail closed before changing a timer.
create or replace function public._molip_require_revisioned_timer_write()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    if tg_op = 'UPDATE' and new.status is not distinct from old.status then
        return new;
    end if;
    if tg_op = 'INSERT' and new.status = 'stopped' then
        return new;
    end if;
    if coalesce(
        current_setting('molip.timer_write_protocol', true),
        ''
    ) <> 'revisioned-v2'
    then
        raise exception using
            errcode = '23505',
            message = 'MOLIP_CONFLICT: Timer client upgrade required; reload the app';
    end if;
    return new;
end;
$$;

create or replace function public._molip_sync_focus_state_from_timer()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    if tg_op = 'UPDATE' then
        if new.status is not distinct from old.status then
            return new;
        end if;
    end if;

    if new.status in ('running', 'paused') then
        insert into public.focus_states(
            user_id,
            current_timer_id,
            revision,
            updated_at
        )
        values (
            new.user_id,
            new.id,
            1,
            clock_timestamp()
        )
        on conflict (user_id) do update
        set current_timer_id = excluded.current_timer_id,
            revision = public.focus_states.revision + 1,
            updated_at = excluded.updated_at;
    elsif tg_op = 'UPDATE'
       and old.status in ('running', 'paused')
       and new.status = 'stopped'
    then
        update public.focus_states as state
           set current_timer_id = null,
               revision = state.revision + 1,
               updated_at = clock_timestamp()
         where state.user_id = new.user_id
           and state.current_timer_id = new.id;
        if not found then
            raise exception using
                errcode = 'P0001',
                message = 'MOLIP_CONFLICT: Canonical focus state is inconsistent';
        end if;
    end if;
    return new;
end;
$$;

create or replace function public._molip_timer_snapshot(
    p_user uuid,
    p_now timestamptz
)
returns jsonb
language sql
security definer
stable
set search_path = pg_catalog, public
as $$
    with state as (
        select
            focus.current_timer_id,
            focus.revision,
            focus.updated_at
          from public.focus_states as focus
         where focus.user_id = p_user
    ),
    active as (
        select
            timer.id,
            timer.task_id,
            timer.status,
            timer.started_at,
            timer.segment_started_at,
            timer.accumulated_milliseconds
          from state
          join public.timers as timer
            on timer.id = state.current_timer_id
           and timer.user_id = p_user
           and timer.status in ('running', 'paused')
    )
    select jsonb_build_object(
        'timer',
            case
                when active.id is null then 'null'::jsonb
                else jsonb_build_object(
                    'id', active.id,
                    'task_id', active.task_id,
                    'status', active.status,
                    'started_at', active.started_at,
                    'segment_started_at', active.segment_started_at,
                    'accumulated_seconds',
                        active.accumulated_milliseconds / 1000
                )
            end,
        'server_now', p_now,
        'elapsed_seconds',
            case
                when active.id is null then 0
                else (
                    active.accumulated_milliseconds
                    + case
                        when active.status = 'running' then greatest(
                            0,
                            floor(extract(epoch from (
                                p_now - active.segment_started_at
                            )) * 1000)::bigint
                        )
                        else 0
                      end
                ) / 1000
            end,
        'revision', coalesce(state.revision, 0),
        'updated_at', coalesce(state.updated_at, p_now)
    )
    from (select 1) as singleton
    left join state on true
    left join active on true;
$$;

-- Add a replay-only route for revision-less clients. A stored legacy key still
-- replays its exact response; a fresh command cannot mutate a newer timer from
-- another device.
create or replace function public.api_timer_action_legacy_replay(
    action text,
    task_id uuid,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
    v_user uuid := public._molip_require_user();
    v_action text := lower(btrim(action));
    v_task_id uuid := task_id;
    v_key text := key;
    v_path text;
    v_hash bytea;
    v_existing record;
begin
    if v_action is null or v_action not in ('start', 'pause', 'resume', 'stop') then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: action must be start, pause, resume, or stop';
    end if;
    if v_key is null or char_length(v_key) not between 8 and 200 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be between 8 and 200 characters';
    end if;
    if v_action = 'start' and v_task_id is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: task_id is required to start a timer';
    end if;

    v_path := 'api_timer_action:' || v_action;
    v_hash := public._molip_request_hash(
        v_path,
        jsonb_build_object('task_id', v_task_id)
    );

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
           or v_existing.path <> v_path
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
    end if;

    raise exception using
        errcode = '23505',
        message = 'MOLIP_CONFLICT: Timer client upgrade required; reload the app';
end;
$$;

-- Contract the public three-argument overload in the same migration. This
-- deliberately makes old Edge/web timer writes fail closed during the brief
-- controlled maintenance window instead of leaving an authenticated direct
-- RPC path that can bypass the revision compare-and-set protocol.
create or replace function public.api_timer_action(
    action text,
    task_id uuid,
    key text
)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public, extensions
as $$
    select public.api_timer_action_legacy_replay(action, task_id, key);
$$;

create or replace function public.api_timer_action(
    action text,
    task_id uuid,
    expected_timer_id uuid,
    base_revision bigint,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
    v_user uuid := public._molip_require_user();
    v_action text := lower(btrim(action));
    v_task_id uuid := task_id;
    v_expected_timer_id uuid := expected_timer_id;
    v_base_revision bigint := base_revision;
    v_key text := key;
    v_path text;
    v_hash bytea;
    v_now timestamptz;
    v_segment_end timestamptz;
    v_elapsed_milliseconds bigint;
    v_final_elapsed_milliseconds bigint;
    v_response jsonb;
    v_existing record;
    v_timer public.timers%rowtype;
    v_state public.focus_states%rowtype;
begin
    if v_action is null
       or v_action not in ('start', 'pause', 'resume', 'stop')
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: action must be start, pause, resume, or stop';
    end if;
    if v_key is null
       or char_length(v_key) not between 8 and 200
       or v_key !~ '^[!-~]+$'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be 8 to 200 visible ASCII characters';
    end if;
    if v_base_revision is null
       or v_base_revision not between 0 and 9007199254740991
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: base_revision must be a nonnegative safe integer';
    end if;
    if v_action = 'start' then
        if v_task_id is null then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: task_id is required to start a timer';
        end if;
        if v_expected_timer_id is not null then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: expected_timer_id must be null to start a timer';
        end if;
    elsif v_expected_timer_id is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: expected_timer_id is required for this timer action';
    end if;

    -- Version the CAS protocol independently from the retained legacy RPC.
    -- A key cannot be mistaken for an equivalent request across wire formats.
    v_path := 'api_timer_action_v2:' || v_action;
    v_hash := public._molip_request_hash(
        v_path,
        jsonb_build_object(
            'task_id', v_task_id,
            'expected_timer_id', v_expected_timer_id,
            'base_revision', v_base_revision
        )
    );

    -- Preserve the global per-user lock order used by every mutation, then lock
    -- the canonical focus cursor before touching a task or timer row.
    perform 1
      from public.profiles as profile
     where profile.id = v_user
     for update;

    insert into public.focus_states(user_id)
    values (v_user)
    on conflict (user_id) do nothing;

    select state.*
      into v_state
      from public.focus_states as state
     where state.user_id = v_user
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
           or v_existing.path <> v_path
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
    end if;

    if v_state.revision <> v_base_revision
       or v_state.current_timer_id is distinct from v_expected_timer_id
    then
        v_now := clock_timestamp();
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONFLICT: Focus state is stale',
            detail = jsonb_build_object(
                'current',
                public._molip_timer_snapshot(v_user, v_now)
            )::text;
    end if;

    perform pg_catalog.set_config(
        'molip.timer_write_protocol',
        'revisioned-v2',
        true
    );
    v_now := clock_timestamp();

    if v_action = 'start' then
        perform 1
          from public.tasks as task_row
         where task_row.id = v_task_id
           and task_row.user_id = v_user
           and task_row.deleted_at is null
         for update;
        if not found then
            raise exception using
                errcode = 'P0002',
                message = 'MOLIP_NOT_FOUND: Task';
        end if;

        if exists (
            select 1
              from public.timers as timer
             where timer.user_id = v_user
               and timer.status in ('running', 'paused')
        )
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: This user already has an active timer',
                detail = jsonb_build_object(
                    'current',
                    public._molip_timer_snapshot(v_user, v_now)
                )::text;
        end if;

        begin
            insert into public.timers(
                id,
                user_id,
                task_id,
                status,
                started_at,
                segment_started_at
            )
            values (
                extensions.gen_random_uuid(),
                v_user,
                v_task_id,
                'running',
                v_now,
                v_now
            );
        exception when unique_violation then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: This user already has an active timer',
                detail = jsonb_build_object(
                    'current',
                    public._molip_timer_snapshot(v_user, v_now)
                )::text;
        end;
    else
        select timer.*
          into v_timer
          from public.timers as timer
         where timer.id = v_expected_timer_id
           and timer.user_id = v_user
           and timer.status in ('running', 'paused')
         for update;
        if not found then
            raise exception using
                errcode = 'P0001',
                message = 'MOLIP_CONFLICT: Focus state is stale',
                detail = jsonb_build_object(
                    'current',
                    public._molip_timer_snapshot(v_user, v_now)
                )::text;
        end if;

        if v_action = 'pause' then
            if v_timer.status <> 'running' then
                raise exception using
                    errcode = 'P0001',
                    message = 'MOLIP_CONFLICT: The active timer is already paused',
                    detail = jsonb_build_object(
                        'current',
                        public._molip_timer_snapshot(v_user, v_now)
                    )::text;
            end if;

            v_segment_end := greatest(v_now, v_timer.segment_started_at);
            v_elapsed_milliseconds := greatest(
                0,
                floor(extract(epoch from (
                    v_segment_end - v_timer.segment_started_at
                )) * 1000)::bigint
            );
            insert into public.timer_segments(
                id,
                timer_id,
                user_id,
                task_id,
                started_at,
                ended_at
            )
            values (
                extensions.gen_random_uuid(),
                v_timer.id,
                v_user,
                v_timer.task_id,
                v_timer.segment_started_at,
                v_segment_end
            );
            update public.timers as timer
               set status = 'paused',
                   segment_started_at = null,
                   accumulated_milliseconds =
                       timer.accumulated_milliseconds
                       + v_elapsed_milliseconds,
                   updated_at = v_now
             where timer.id = v_timer.id
               and timer.user_id = v_user;

        elsif v_action = 'resume' then
            if v_timer.status <> 'paused' then
                raise exception using
                    errcode = 'P0001',
                    message = 'MOLIP_CONFLICT: The active timer is already running',
                    detail = jsonb_build_object(
                        'current',
                        public._molip_timer_snapshot(v_user, v_now)
                    )::text;
            end if;

            update public.timers as timer
               set status = 'running',
                   segment_started_at = v_now,
                   updated_at = v_now
             where timer.id = v_timer.id
               and timer.user_id = v_user;

        else
            v_elapsed_milliseconds := 0;
            if v_timer.status = 'running' then
                v_segment_end := greatest(v_now, v_timer.segment_started_at);
                v_elapsed_milliseconds := greatest(
                    0,
                    floor(extract(epoch from (
                        v_segment_end - v_timer.segment_started_at
                    )) * 1000)::bigint
                );
                insert into public.timer_segments(
                    id,
                    timer_id,
                    user_id,
                    task_id,
                    started_at,
                    ended_at
                )
                values (
                    extensions.gen_random_uuid(),
                    v_timer.id,
                    v_user,
                    v_timer.task_id,
                    v_timer.segment_started_at,
                    v_segment_end
                );
            end if;

            update public.timers as timer
               set status = 'stopped',
                   segment_started_at = null,
                   accumulated_milliseconds =
                       timer.accumulated_milliseconds
                       + v_elapsed_milliseconds,
                   stopped_at = v_now,
                   updated_at = v_now
             where timer.id = v_timer.id
               and timer.user_id = v_user;
            v_final_elapsed_milliseconds :=
                v_timer.accumulated_milliseconds + v_elapsed_milliseconds;
        end if;
    end if;

    v_response := public._molip_timer_snapshot(v_user, v_now);
    if v_action = 'stop' then
        v_response := jsonb_set(
            v_response,
            '{elapsed_seconds}',
            to_jsonb(v_final_elapsed_milliseconds / 1000)
        );
    end if;

    insert into public.idempotency_keys(
        user_id,
        key,
        method,
        path,
        request_hash,
        status_code,
        response_body
    )
    values (
        v_user,
        v_key,
        'POST',
        v_path,
        v_hash,
        200,
        v_response
    );
    return v_response;
end;
$$;

-- Keep task completion's mature implementation intact while placing the same
-- timer-write capability around its atomic active-timer stop. The renamed
-- implementation is private; callers retain the original public signature.
alter function public.api_set_task_completion(uuid, boolean, bigint, text)
    rename to _molip_api_set_task_completion;

create or replace function public.api_set_task_completion(
    task_id uuid,
    completed boolean,
    base_version bigint,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    perform pg_catalog.set_config(
        'molip.timer_write_protocol',
        'revisioned-v2',
        true
    );
    return public._molip_api_set_task_completion(
        task_id,
        completed,
        base_version,
        key
    );
end;
$$;

revoke all on function public._molip_create_focus_state()
    from public, anon, authenticated;
revoke all on function public._molip_validate_focus_state_owner()
    from public, anon, authenticated;
revoke all on function public._molip_prevent_timer_owner_change()
    from public, anon, authenticated;
revoke all on function public._molip_require_revisioned_timer_write()
    from public, anon, authenticated;
revoke all on function public._molip_sync_focus_state_from_timer()
    from public, anon, authenticated;
revoke all on function public._molip_timer_snapshot(uuid, timestamptz)
    from public, anon, authenticated;
revoke all on function public._molip_api_set_task_completion(
    uuid,
    boolean,
    bigint,
    text
) from public, anon, authenticated;
revoke all on function public.api_set_task_completion(
    uuid,
    boolean,
    bigint,
    text
) from public, anon;
grant execute on function public.api_set_task_completion(
    uuid,
    boolean,
    bigint,
    text
) to authenticated;
revoke all on function public.api_timer_action(text, uuid, text)
    from public, anon;
grant execute on function public.api_timer_action(text, uuid, text)
    to authenticated;
revoke all on function public.api_timer_action_legacy_replay(text, uuid, text)
    from public, anon;
grant execute on function public.api_timer_action_legacy_replay(
    text,
    uuid,
    text
) to authenticated;
revoke all on function public.api_timer_action(
    text,
    uuid,
    uuid,
    bigint,
    text
) from public, anon;
grant execute on function public.api_timer_action(
    text,
    uuid,
    uuid,
    bigint,
    text
) to authenticated;

comment on function public.api_timer_action(text, uuid, text) is
    'Deprecated revision-less overload; replay-only and fail-closed for every fresh command.';
comment on function public.api_timer_action_legacy_replay(text, uuid, text) is
    'Replay-only compatibility RPC used by current Edge code. Stored revision-less idempotency keys replay, while fresh unsafe commands fail closed.';
comment on function public.api_timer_action(text, uuid, uuid, bigint, text) is
    'Revisioned compare-and-swap timer RPC used by current clients.';
comment on function public.api_set_task_completion(
    uuid,
    boolean,
    bigint,
    text
) is
    'Versioned task completion boundary with transaction-local permission to atomically stop its active timer.';

do $$
begin
    if not exists (
        select 1
          from pg_catalog.pg_publication
         where pubname = 'supabase_realtime'
    ) then
        raise exception using
            errcode = '55000',
            message = 'MOLIP_CONFIGURATION: supabase_realtime publication is unavailable';
    end if;

    if not exists (
        select 1
          from pg_catalog.pg_publication
         where pubname = 'supabase_realtime'
           and puballtables
    ) and not exists (
        select 1
          from pg_catalog.pg_publication_tables
         where pubname = 'supabase_realtime'
           and schemaname = 'public'
           and tablename = 'focus_states'
    ) then
        alter publication supabase_realtime add table public.focus_states;
    end if;
end;
$$;

-- Acquire write-blocking locks only for the upgrade snapshot and trigger
-- installation. All schema/RPC compilation above happens before this point,
-- and the timer primary key avoids a redundant large-table unique-index build.
-- Fail fast instead of queueing application writes behind a long-running
-- transaction. The release can safely retry because the migration is atomic.
set local lock_timeout = '5s';

lock table public.profiles in exclusive mode;
lock table public.timers in exclusive mode;

alter table public.focus_states
    add constraint focus_states_user_id_fkey
        foreign key (user_id)
        references public.profiles(id)
        on delete cascade,
    add constraint focus_states_current_timer_id_fkey
        foreign key (current_timer_id)
        references public.timers(id)
        deferrable initially deferred;

create trigger molip_profiles_create_focus_state
after insert on public.profiles
for each row execute function public._molip_create_focus_state();

create trigger molip_timers_prevent_owner_change
before update of user_id on public.timers
for each row execute function public._molip_prevent_timer_owner_change();

create trigger molip_timers_require_revisioned_write
before insert or update of status on public.timers
for each row execute function public._molip_require_revisioned_timer_write();

insert into public.focus_states(
    user_id,
    current_timer_id,
    revision,
    updated_at
)
select
    profile.id,
    active_timer.id,
    0,
    coalesce(active_timer.updated_at, clock_timestamp())
from public.profiles as profile
left join lateral (
    select timer.id, timer.updated_at
      from public.timers as timer
     where timer.user_id = profile.id
       and timer.status in ('running', 'paused')
     limit 1
) as active_timer on true
on conflict (user_id) do update
set current_timer_id = excluded.current_timer_id,
    updated_at = excluded.updated_at;

create trigger molip_timers_sync_focus_state
after insert or update of status on public.timers
for each row execute function public._molip_sync_focus_state_from_timer();

commit;
