-- Persist the user's display locale, provide one atomic profile-preference
-- boundary, and make the published retention policy enforceable in the
-- database. Active account data remains until the user deletes it. Deleted
-- project/task response content and task timer history are erased immediately;
-- only a neutral task tombstone remains for at most 30 days. Expired
-- idempotency responses are removed in bounded hourly batches.

begin;

alter table public.profiles
    add column locale text not null default 'ko',
    add constraint profiles_locale_supported check (
        locale in ('ko', 'en', 'ja', 'zh-CN')
    );

create index if not exists tasks_deleted_retention_idx
    on public.tasks(deleted_at, id)
    where deleted_at is not null;

-- Idempotency payloads are deliberately short-lived, but they still need an
-- explicit resource link while retained. Keeping that link outside the JSON
-- response lets a task deletion erase cached content without deleting the key
-- itself (which could otherwise let a retried create request create a second
-- task).
alter table public.idempotency_keys
    add column resource_kind text,
    add column resource_id uuid,
    add constraint idempotency_resource_pair check (
        (resource_kind is null and resource_id is null)
        or (
            resource_kind is not null
            and resource_kind in ('task', 'project')
            and resource_id is not null
        )
    );

create index idempotency_task_resource_idx
    on public.idempotency_keys(user_id, resource_id)
    where resource_kind = 'task';

create index idempotency_project_resource_idx
    on public.idempotency_keys(user_id, resource_id)
    where resource_kind = 'project';

-- Existing accounts may already have sent locale metadata before this schema
-- was deployed. Only exact supported values are trusted; every other shape
-- keeps the safe Korean default.
update public.profiles as profile
   set locale = users.raw_user_meta_data ->> 'locale'
  from auth.users as users
 where users.id = profile.id
   and users.raw_user_meta_data ->> 'locale'
       in ('ko', 'en', 'ja', 'zh-CN');

-- Invalid or malicious Auth metadata must never make signup fail. Provision a
-- valid IANA timezone and a supported locale, falling back independently.
create or replace function public._molip_handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_timezone text := coalesce(new.raw_user_meta_data ->> 'timezone', 'UTC');
    v_locale text := coalesce(new.raw_user_meta_data ->> 'locale', 'ko');
begin
    if char_length(v_timezone) not between 1 and 64
       or not exists (
           select 1
             from pg_catalog.pg_timezone_names as zones
            where zones.name = v_timezone
       )
    then
        v_timezone := 'UTC';
    end if;

    if v_locale not in ('ko', 'en', 'ja', 'zh-CN') then
        v_locale := 'ko';
    end if;

    insert into public.profiles(id, timezone, locale)
    values (new.id, v_timezone, v_locale)
    on conflict (id) do nothing;
    return new;
end;
$$;

create or replace function public.api_update_profile(
    patch jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_timezone text;
    v_locale text;
    v_email text;
begin
    if patch is null
       or jsonb_typeof(patch) <> 'object'
       or patch = '{}'::jsonb
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: At least one profile field is required';
    end if;

    if exists (
        select 1
          from jsonb_object_keys(patch) as field(name)
         where field.name not in ('timezone', 'locale')
    )
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: Profile contains unsupported fields';
    end if;

    select profile.timezone, profile.locale
      into v_timezone, v_locale
      from public.profiles as profile
     where profile.id = v_user
     for update;

    if patch ? 'timezone' then
        if jsonb_typeof(patch -> 'timezone') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: timezone must be a valid IANA timezone';
        end if;
        v_timezone := patch ->> 'timezone';
        if char_length(v_timezone) not between 1 and 64
           or not exists (
               select 1
                 from pg_catalog.pg_timezone_names as zones
                where zones.name = v_timezone
           )
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: timezone must be a valid IANA timezone';
        end if;
    end if;

    if patch ? 'locale' then
        if jsonb_typeof(patch -> 'locale') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: locale is not supported';
        end if;
        v_locale := patch ->> 'locale';
        if v_locale not in ('ko', 'en', 'ja', 'zh-CN') then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: locale is not supported';
        end if;
    end if;

    update public.profiles as profile
       set timezone = v_timezone,
           locale = v_locale
     where profile.id = v_user;

    select coalesce(users.email, '')
      into v_email
      from auth.users as users
     where users.id = v_user;

    return jsonb_build_object(
        'id', v_user,
        'email', v_email,
        'timezone', v_timezone,
        'locale', v_locale
    );
end;
$$;

-- Preserve the existing timezone-only RPC for deployed clients while routing
-- it through the new atomic preference implementation.
create or replace function public.api_update_timezone(
    timezone text
)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public
as $$
    select public.api_update_profile(
        jsonb_build_object('timezone', timezone)
    );
$$;

-- Self-service account deletion is intentionally rooted at auth.users. Product
-- rows are removed child-first before deleting that root: relying on concurrent
-- cascades alone would let the projects BEFORE DELETE trigger update a task
-- after its profile parent had already entered the cascade.
create or replace function public.api_delete_account()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
    v_user uuid := public._molip_require_user();
begin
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

-- Minimal tombstone retention must not make a deleted task visible. Exclude
-- both the title and tracked time from daily/weekly reports as soon as
-- deleted_at is set.
create or replace function public._molip_report_json(
    p_user uuid,
    p_start timestamptz,
    p_end timestamptz,
    p_label text,
    p_date date,
    p_now timestamptz
)
returns jsonb
language sql
security definer
stable
set search_path = pg_catalog, public
as $$
    with intervals as (
        select segment.task_id, segment.started_at, segment.ended_at
          from public.timer_segments as segment
         where segment.user_id = p_user
           and segment.ended_at > p_start
           and segment.started_at < p_end
        union all
        select
            timer.task_id,
            timer.segment_started_at,
            least(p_now, p_end)
          from public.timers as timer
         where timer.user_id = p_user
           and timer.status = 'running'
           and timer.segment_started_at < p_end
           and p_now > p_start
    ),
    clipped as (
        select
            intervals.task_id,
            greatest(intervals.started_at, p_start) as clipped_start,
            least(intervals.ended_at, p_end) as clipped_end
        from intervals
    ),
    report_tasks as (
        select
            task_row.id as task_id,
            task_row.title,
            floor(sum(extract(epoch from (
                clipped.clipped_end - clipped.clipped_start
            ))))::bigint as seconds
        from clipped
        join public.tasks as task_row
          on task_row.id = clipped.task_id
         and task_row.user_id = p_user
         and task_row.deleted_at is null
        where clipped.clipped_end > clipped.clipped_start
        group by task_row.id, task_row.title
    ),
    task_summary as (
        select
            coalesce(sum(report_tasks.seconds), 0)::bigint as total_seconds,
            coalesce(
                jsonb_agg(
                    jsonb_build_object(
                        'task_id', report_tasks.task_id,
                        'title', report_tasks.title,
                        'seconds', report_tasks.seconds
                    )
                    order by report_tasks.seconds desc, report_tasks.task_id
                ),
                '[]'::jsonb
            ) as tasks
        from report_tasks
    ),
    completion_summary as (
        select count(*)::bigint as completed_tasks
          from public.tasks as task_row
         where task_row.user_id = p_user
           and task_row.deleted_at is null
           and task_row.completed_at >= p_start
           and task_row.completed_at < p_end
    )
    select
        jsonb_build_object(p_label, p_date)
        || jsonb_build_object(
            'total_seconds', task_summary.total_seconds,
            'completed_tasks', completion_summary.completed_tasks,
            'tasks', task_summary.tasks
        )
      from task_summary
      cross join completion_summary;
$$;

create or replace function public._molip_infer_idempotency_project_id(
    p_path text,
    p_response jsonb
)
returns uuid
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
    v_candidate text;
begin
    if p_path not in (
        'api_create_project',
        'api_update_project',
        'api_delete_project'
    )
    then
        return null;
    end if;

    v_candidate := p_response ->> 'id';
    if v_candidate is null then
        return null;
    end if;

    begin
        return v_candidate::uuid;
    exception when invalid_text_representation then
        return null;
    end;
end;
$$;

create or replace function public._molip_finish_idempotent_project_response(
    p_user uuid,
    p_key text,
    p_project_id uuid,
    p_response jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_path text;
    v_stored_response jsonb;
    v_resource_id uuid;
begin
    select item.path, item.response_body
      into v_path, v_stored_response
      from public.idempotency_keys as item
     where item.user_id = p_user
       and item.key = p_key;

    if not found then
        return p_response;
    end if;

    v_resource_id := public._molip_infer_idempotency_project_id(
        v_path,
        v_stored_response
    );
    if v_resource_id is null then
        v_resource_id := p_project_id;
    end if;

    if v_resource_id is not null
       and v_path in (
           'api_create_project',
           'api_update_project',
           'api_delete_project'
       )
    then
        update public.idempotency_keys as item
           set resource_kind = 'project',
               resource_id = v_resource_id
         where item.user_id = p_user
           and item.key = p_key;
    end if;

    if v_stored_response ->> '_molip_replay_state' in (
        'project_deleted',
        'resource_unavailable'
    )
    then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: Project';
    end if;

    return v_stored_response;
end;
$$;

-- Upgrade retained project responses while their rows are still available.
-- Orphaned create/update responses belong to projects deleted before this
-- migration, so erase their name/color immediately. Invalid legacy response
-- shapes cannot be linked safely and fail closed without retaining content.
with inferred as materialized (
    select
        item.user_id,
        item.key,
        public._molip_infer_idempotency_project_id(
            item.path,
            item.response_body
        ) as resource_id
      from public.idempotency_keys as item
     where item.resource_kind is null
       and item.path in (
           'api_create_project',
           'api_update_project',
           'api_delete_project'
       )
)
update public.idempotency_keys as item
   set resource_kind = 'project',
       resource_id = inferred.resource_id
  from inferred
 where item.user_id = inferred.user_id
   and item.key = inferred.key
   and inferred.resource_id is not null;

update public.idempotency_keys as item
   set status_code = 410,
       response_body = jsonb_build_object(
           'id', item.resource_id,
           '_molip_replay_state', 'project_deleted'
       )
 where item.resource_kind = 'project'
   and item.path in ('api_create_project', 'api_update_project')
   and not exists (
       select 1
         from public.projects as project
        where project.user_id = item.user_id
          and project.id = item.resource_id
   );

update public.idempotency_keys as item
   set status_code = 410,
       response_body = jsonb_build_object(
           '_molip_replay_state', 'resource_unavailable'
       )
 where item.resource_kind is null
   and item.path in ('api_create_project', 'api_update_project');

create or replace function public._molip_scrub_project_idempotency()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    update public.idempotency_keys as item
       set status_code = 410,
           response_body = jsonb_build_object(
               'id', old.id,
               '_molip_replay_state', 'project_deleted'
           )
     where item.user_id = old.user_id
       and item.resource_kind = 'project'
       and item.resource_id = old.id
       and item.path <> 'api_delete_project';
    return old;
end;
$$;

drop trigger if exists aa_molip_projects_scrub_idempotency
    on public.projects;
create trigger aa_molip_projects_scrub_idempotency
before delete on public.projects
for each row execute function public._molip_scrub_project_idempotency();

-- Infer upgrade-era resource ownership from response shapes emitted by every
-- deployed task/timer protocol. Stopped timer snapshots intentionally contain
-- no active timer, so use their exact server write timestamp only when it
-- identifies one unambiguous stopped task. Ambiguous legacy rows remain
-- untagged rather than risking deletion of an unrelated retry response.
create or replace function public._molip_infer_idempotency_task_id(
    p_user uuid,
    p_path text,
    p_response jsonb
)
returns uuid
language plpgsql
security definer
stable
set search_path = pg_catalog, public
as $$
declare
    v_candidate text;
    v_server_now timestamptz;
    v_task_ids uuid[];
begin
    if p_response ->> '_molip_replay_state' = 'task_deleted'
       or p_path in (
           'api_create_task',
           'api_update_task',
           'api_set_task_completion',
           'api_delete_task'
       )
    then
        v_candidate := p_response ->> 'id';
    elsif p_path ~
          '^api_timer_action(_v[23])?:(start|pause|resume|stop)$'
    then
        v_candidate := p_response #>> '{timer,task_id}';
    else
        return null;
    end if;

    if v_candidate is not null then
        begin
            return v_candidate::uuid;
        exception when invalid_text_representation then
            return null;
        end;
    end if;

    if p_path !~
       '^api_timer_action(_v[23])?:stop$'
    then
        return null;
    end if;

    begin
        v_server_now := nullif(p_response ->> 'server_now', '')::timestamptz;
    exception
        when invalid_datetime_format
          or datetime_field_overflow
          or invalid_text_representation
        then
            return null;
    end;

    select coalesce(
        array_agg(distinct timer.task_id),
        array[]::uuid[]
    )
      into v_task_ids
      from public.timers as timer
     where timer.user_id = p_user
       and timer.status = 'stopped'
       and timer.updated_at = v_server_now;

    if cardinality(v_task_ids) = 1 then
        return v_task_ids[1];
    end if;
    return null;
end;
$$;

-- Every public mutation wrapper finishes through this boundary. The delegated
-- implementation still performs the original method/path/hash comparison
-- first. An exact retained replay can therefore be distinguished from key
-- reuse, tagged with its resource, and rejected after deletion without ever
-- returning a partial Task/Timer object.
create or replace function public._molip_finish_idempotent_task_response(
    p_user uuid,
    p_key text,
    p_task_id uuid,
    p_response jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_path text;
    v_stored_response jsonb;
    v_resource_id uuid;
begin
    select item.path, item.response_body
      into v_path, v_stored_response
      from public.idempotency_keys as item
     where item.user_id = p_user
       and item.key = p_key;

    if not found then
        return p_response;
    end if;

    v_resource_id := public._molip_infer_idempotency_task_id(
        p_user,
        v_path,
        v_stored_response
    );
    if v_resource_id is null then
        v_resource_id := p_task_id;
    end if;

    if v_resource_id is not null
       and (
           v_path in (
               'api_create_task',
               'api_update_task',
               'api_set_task_completion',
               'api_delete_task'
           )
           or v_path ~
              '^api_timer_action(_v[23])?:(start|pause|resume|stop)$'
       )
    then
        update public.idempotency_keys as item
           set resource_kind = 'task',
               resource_id = v_resource_id
         where item.user_id = p_user
           and item.key = p_key;
    end if;

    if v_stored_response ->> '_molip_replay_state' in (
        'task_deleted',
        'resource_unavailable'
    )
    then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: Task';
    end if;

    -- Return the retained canonical body, not a wrapper's later live read.
    -- This also repairs completion replay so retries remain byte-for-byte
    -- stable after subsequent task edits.
    return v_stored_response;
end;
$$;

-- Backfill retained responses before upgrading old tombstones through the
-- deletion triggers below. This covers Task CRUD, active timer snapshots, and
-- stop snapshots whose exact write timestamp still identifies their timer.
with inferred as materialized (
    select
        item.user_id,
        item.key,
        public._molip_infer_idempotency_task_id(
            item.user_id,
            item.path,
            item.response_body
        ) as resource_id
      from public.idempotency_keys as item
     where item.resource_kind is null
       and (
           item.path in (
               'api_create_task',
               'api_update_task',
               'api_set_task_completion',
               'api_delete_task'
           )
           or item.path ~
              '^api_timer_action(_v[23])?:(start|pause|resume|stop)$'
       )
)
update public.idempotency_keys as item
   set resource_kind = 'task',
       resource_id = inferred.resource_id
  from inferred
 where item.user_id = inferred.user_id
   and item.key = inferred.key
   and inferred.resource_id is not null;

-- A few old stop responses may predate both focus revisions and an
-- unambiguous timer timestamp. They cannot be linked safely after the fact.
-- Fail those retained replays closed and erase their timing data now instead
-- of guessing a task or waiting for the ordinary 24-hour expiry.
update public.idempotency_keys as item
   set status_code = 410,
       response_body = jsonb_build_object(
           '_molip_replay_state', 'resource_unavailable'
       )
 where item.resource_kind is null
   and (
       item.path in (
           'api_create_task',
           'api_update_task',
           'api_set_task_completion'
       )
       or item.path ~
          '^api_timer_action(_v[23])?:(start|pause|resume|stop)$'
   );

-- Delete timer history before the existing recurrence-aware soft-delete guard
-- runs. This lets deletion atomically end even a stale focused task while the
-- profile statement lock still serializes ordinary user mutations.
create or replace function public._molip_clear_task_tombstone_history()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_now timestamptz := clock_timestamp();
begin
    if new.deleted_at is null then
        return new;
    end if;
    if not isfinite(new.deleted_at) then
        new.deleted_at := v_now;
    end if;

    update public.idempotency_keys as item
       set status_code = 410,
           response_body = jsonb_build_object(
               'id', new.id,
               '_molip_replay_state', 'task_deleted'
           )
     where item.user_id = new.user_id
       and item.resource_kind = 'task'
       and item.resource_id = new.id
       and item.path <> 'api_delete_task';

    update public.focus_states as state
       set current_timer_id = null,
           revision = case
               when state.revision < 9007199254740991
               then state.revision + 1
               else state.revision
           end,
           updated_at = v_now
     where state.current_timer_id in (
         select timer.id
           from public.timers as timer
          where timer.user_id = new.user_id
            and timer.task_id = new.id
     );

    delete from public.timer_segments as segment
     where segment.user_id = new.user_id
       and segment.task_id = new.id;
    delete from public.timers as timer
     where timer.user_id = new.user_id
       and timer.task_id = new.id;
    return new;
end;
$$;

-- A tombstone carries no user-authored content. Non-null schema fields use
-- fixed neutral constants, and unavoidable audit/version fields are collapsed
-- to the deletion instant rather than retaining additional activity history.
create or replace function public._molip_scrub_task_tombstone()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    if old.deleted_at is not null and new.deleted_at is null then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONFLICT: Deleted task tombstones cannot be restored';
    end if;
    if new.deleted_at is null then
        return new;
    end if;

    new.project_id := null;
    new.title := '-';
    new.notes := '';
    new.estimate_minutes := 0;
    new.priority := 0;
    new.due_at := null;
    new.scheduled_date := null;
    new.completed_at := null;
    new.created_at := new.deleted_at;
    new.updated_at := new.deleted_at;
    new.planned_start_time := null;
    new.planned_end_time := null;
    new.planned_end_day_offset := 0;
    new.schedule_input_mode := 'end_time';
    new.reminder_enabled := false;
    new.reminder_offset_minutes := null;
    new.repeat_frequency := 'none';
    new.repeat_interval := 1;
    new.repeat_end_type := 'never';
    new.repeat_end_date := null;
    new.repeat_end_count := null;
    new.recurrence_series_id := null;
    new.recurrence_sequence := 1;
    new.recurrence_anchor_date := null;
    new.recurrence_next_task_id := null;
    new.recurrence_materialized := false;
    new.version := 1;
    return new;
end;
$$;

drop trigger if exists aa_molip_tasks_clear_tombstone_history
    on public.tasks;
create trigger aa_molip_tasks_clear_tombstone_history
before update of deleted_at on public.tasks
for each row execute function public._molip_clear_task_tombstone_history();

drop trigger if exists zz_molip_tasks_scrub_tombstone
    on public.tasks;
create trigger zz_molip_tasks_scrub_tombstone
before update of deleted_at on public.tasks
for each row execute function public._molip_scrub_task_tombstone();

-- Upgrade existing tombstones through the same cleanup path. This removes
-- historical content and timer rows immediately instead of waiting for the
-- physical-retention job.
update public.tasks as task
   set deleted_at = task.deleted_at
 where task.deleted_at is not null;

-- Normal transitions use the existing recurrence-aware guard. Repair only
-- upgrade-era incoming links after every old tombstone has been scrubbed.
update public.tasks as predecessor
   set recurrence_next_task_id = null
  from public.tasks as tombstone
 where predecessor.user_id = tombstone.user_id
   and predecessor.recurrence_next_task_id = tombstone.id
   and tombstone.deleted_at is not null;

-- Retain the mature mutation implementations and put one resource/replay
-- boundary around each public entry point. The inner implementations still
-- own validation, locking, request hashing, and exact-key conflict behavior.
alter function public.api_create_project(text, text, text)
    rename to _molip_api_create_project_before_retention_guard;

create or replace function public.api_create_project(
    name text,
    color text,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_response jsonb;
    v_project_id uuid;
begin
    v_response := public._molip_api_create_project_before_retention_guard(
        name,
        color,
        key
    );
    v_project_id := public._molip_infer_idempotency_project_id(
        'api_create_project',
        v_response
    );
    return public._molip_finish_idempotent_project_response(
        v_user,
        key,
        v_project_id,
        v_response
    );
end;
$$;

alter function public.api_update_project(uuid, jsonb, text)
    rename to _molip_api_update_project_before_retention_guard;

create or replace function public.api_update_project(
    project_id uuid,
    patch jsonb,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_response jsonb;
begin
    v_response := public._molip_api_update_project_before_retention_guard(
        project_id,
        patch,
        key
    );
    return public._molip_finish_idempotent_project_response(
        v_user,
        key,
        project_id,
        v_response
    );
end;
$$;

alter function public.api_delete_project(uuid, text)
    rename to _molip_api_delete_project_before_retention_guard;

create or replace function public.api_delete_project(
    project_id uuid,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_response jsonb;
begin
    v_response := public._molip_api_delete_project_before_retention_guard(
        project_id,
        key
    );
    return public._molip_finish_idempotent_project_response(
        v_user,
        key,
        project_id,
        v_response
    );
end;
$$;

alter function public.api_create_task(jsonb, text)
    rename to _molip_api_create_task_before_retention_guard;

create or replace function public.api_create_task(
    payload jsonb,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_response jsonb;
    v_task_id uuid;
begin
    v_response := public._molip_api_create_task_before_retention_guard(
        payload,
        key
    );
    v_task_id := public._molip_infer_idempotency_task_id(
        v_user,
        'api_create_task',
        v_response
    );
    return public._molip_finish_idempotent_task_response(
        v_user,
        key,
        v_task_id,
        v_response
    );
end;
$$;

alter function public.api_update_task(uuid, jsonb, bigint, text)
    rename to _molip_api_update_task_before_retention_guard;

create or replace function public.api_update_task(
    task_id uuid,
    patch jsonb,
    base_version bigint,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_response jsonb;
begin
    v_response := public._molip_api_update_task_before_retention_guard(
        task_id,
        patch,
        base_version,
        key
    );
    return public._molip_finish_idempotent_task_response(
        v_user,
        key,
        task_id,
        v_response
    );
end;
$$;

alter function public.api_set_task_completion(
    uuid,
    boolean,
    bigint,
    text
) rename to _molip_api_set_task_completion_before_retention_guard;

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
declare
    v_user uuid := public._molip_require_user();
    v_response jsonb;
begin
    -- Keep the capability visible at the final public boundary as well as in
    -- the delegated completion implementation.
    perform pg_catalog.set_config(
        'molip.timer_write_protocol',
        'revisioned-v2',
        true
    );
    v_response :=
        public._molip_api_set_task_completion_before_retention_guard(
            task_id,
            completed,
            base_version,
            key
        );
    return public._molip_finish_idempotent_task_response(
        v_user,
        key,
        task_id,
        v_response
    );
end;
$$;

alter function public.api_delete_task(uuid, bigint, text)
    rename to _molip_api_delete_task_before_retention_guard;

create or replace function public.api_delete_task(
    task_id uuid,
    base_version bigint,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_response jsonb;
begin
    v_response := public._molip_api_delete_task_before_retention_guard(
        task_id,
        base_version,
        key
    );
    return public._molip_finish_idempotent_task_response(
        v_user,
        key,
        task_id,
        v_response
    );
end;
$$;

alter function public.api_timer_action_legacy_replay(text, uuid, text)
    rename to _molip_api_timer_legacy_before_retention_guard;

create or replace function public.api_timer_action_legacy_replay(
    action text,
    task_id uuid,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_response jsonb;
    v_resource_id uuid;
begin
    if lower(btrim(action)) = 'start' then
        v_resource_id := task_id;
    end if;
    v_response := public._molip_api_timer_legacy_before_retention_guard(
        action,
        task_id,
        key
    );
    return public._molip_finish_idempotent_task_response(
        v_user,
        key,
        v_resource_id,
        v_response
    );
end;
$$;

-- Refresh the deprecated overload so it resolves the guarded replay function
-- even on PostgreSQL versions that cache SQL-function dependencies by OID.
create or replace function public.api_timer_action(
    action text,
    task_id uuid,
    key text
)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public
as $$
    select public.api_timer_action_legacy_replay(action, task_id, key);
$$;

alter function public.api_timer_action(
    text,
    uuid,
    uuid,
    bigint,
    text
) rename to _molip_api_timer_v2_before_retention_guard;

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
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_response jsonb;
    v_resource_id uuid;
begin
    if lower(btrim(action)) = 'start' then
        v_resource_id := task_id;
    elsif expected_timer_id is not null then
        select timer.task_id
          into v_resource_id
          from public.timers as timer
         where timer.user_id = v_user
           and timer.id = expected_timer_id;
    end if;

    perform pg_catalog.set_config(
        'molip.timer_write_protocol',
        'revisioned-v2',
        true
    );
    v_response := public._molip_api_timer_v2_before_retention_guard(
        action,
        task_id,
        expected_timer_id,
        base_revision,
        key
    );
    return public._molip_finish_idempotent_task_response(
        v_user,
        key,
        v_resource_id,
        v_response
    );
end;
$$;

alter function public.api_timer_action_v3(
    text,
    uuid,
    uuid,
    bigint,
    timestamptz,
    bigint,
    text
) rename to _molip_api_timer_v3_before_retention_guard;

create or replace function public.api_timer_action_v3(
    action text,
    task_id uuid,
    expected_timer_id uuid,
    base_revision bigint,
    effective_at timestamptz,
    effective_elapsed_seconds bigint,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_response jsonb;
    v_resource_id uuid;
begin
    if lower(btrim(action)) = 'start' then
        v_resource_id := task_id;
    elsif expected_timer_id is not null then
        select timer.task_id
          into v_resource_id
          from public.timers as timer
         where timer.user_id = v_user
           and timer.id = expected_timer_id;
    end if;

    perform pg_catalog.set_config(
        'molip.timer_write_protocol',
        'revisioned-v2',
        true
    );
    v_response := public._molip_api_timer_v3_before_retention_guard(
        action,
        task_id,
        expected_timer_id,
        base_revision,
        effective_at,
        effective_elapsed_seconds,
        key
    );
    return public._molip_finish_idempotent_task_response(
        v_user,
        key,
        v_resource_id,
        v_response
    );
end;
$$;

create or replace function public._molip_purge_expired_data()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    c_task_batch_limit constant integer := 1000;
    c_idempotency_batch_limit constant integer := 5000;
    c_max_batches constant integer := 10;
    v_now timestamptz := clock_timestamp();
    -- The job runs hourly. A 29-day cutoff leaves ample scheduling and bounded
    -- backlog headroom before the published 30-day maximum.
    v_task_cutoff timestamptz := v_now - interval '29 days';
    v_idempotency_count bigint := 0;
    v_focus_state_count bigint := 0;
    v_segment_count bigint := 0;
    v_timer_count bigint := 0;
    v_task_count bigint := 0;
    v_batch_idempotency_count bigint := 0;
    v_batch_focus_state_count bigint := 0;
    v_batch_segment_count bigint := 0;
    v_batch_timer_count bigint := 0;
    v_batch_task_count bigint := 0;
    v_batches_run integer := 0;
    v_remaining_idempotency_count bigint := 0;
    v_remaining_task_count bigint := 0;
    v_oldest_remaining_deleted_at timestamptz;
    v_task_ids uuid[] := array[]::uuid[];
begin
    -- One cron invocation drains several oldest-first batches, but a constant
    -- attempt ceiling prevents an unbounded transaction when a large import or
    -- outage creates backlog. The fixed eligibility instant also means the job
    -- cannot chase rows that expire while it is running.
    for v_batch_number in 1..c_max_batches loop
        v_batches_run := v_batch_number;
        v_batch_idempotency_count := 0;
        v_batch_focus_state_count := 0;
        v_batch_segment_count := 0;
        v_batch_timer_count := 0;
        v_batch_task_count := 0;
        v_task_ids := array[]::uuid[];

        delete from public.idempotency_keys as item
        using (
            select expired.user_id, expired.key
              from public.idempotency_keys as expired
             where expired.expires_at <= v_now
             order by expired.expires_at, expired.user_id, expired.key
             limit c_idempotency_batch_limit
             for update of expired skip locked
        ) as expired
         where item.user_id = expired.user_id
           and item.key = expired.key;
        get diagnostics v_batch_idempotency_count = row_count;
        v_idempotency_count :=
            v_idempotency_count + v_batch_idempotency_count;

        select coalesce(
            array_agg(
                candidate.id
                order by candidate.deleted_at, candidate.id
            ),
            array[]::uuid[]
        )
          into v_task_ids
          from (
              select task.id, task.deleted_at
                from public.tasks as task
               where task.deleted_at <= v_task_cutoff
               order by task.deleted_at, task.id
               limit c_task_batch_limit
               for update of task skip locked
          ) as candidate;

        v_batch_task_count := cardinality(v_task_ids);
        if v_batch_task_count > 0 then
            -- Ordinary tombstones have already been scrubbed. Keep this
            -- defensive ordering for legacy/manual corruption: cursor,
            -- history, timer, then task.
            update public.focus_states as state
               set current_timer_id = null,
                   revision = case
                       when state.revision < 9007199254740991
                       then state.revision + 1
                       else state.revision
                   end,
                   updated_at = v_now
             where state.current_timer_id in (
                 select timer.id
                   from public.timers as timer
                  where timer.task_id = any(v_task_ids)
             );
            get diagnostics v_batch_focus_state_count = row_count;
            v_focus_state_count :=
                v_focus_state_count + v_batch_focus_state_count;

            delete from public.timer_segments as segment
             where segment.task_id = any(v_task_ids);
            get diagnostics v_batch_segment_count = row_count;
            v_segment_count := v_segment_count + v_batch_segment_count;

            delete from public.timers as timer
             where timer.task_id = any(v_task_ids);
            get diagnostics v_batch_timer_count = row_count;
            v_timer_count := v_timer_count + v_batch_timer_count;

            -- Normal soft deletion already clears these links. This defensive
            -- repair makes old upgraded rows physically deletable without
            -- removing a retained predecessor or successor.
            update public.tasks as predecessor
               set recurrence_next_task_id = null
             where predecessor.recurrence_next_task_id = any(v_task_ids);

            delete from public.tasks as task
             where task.id = any(v_task_ids);
            get diagnostics v_batch_task_count = row_count;
            v_task_count := v_task_count + v_batch_task_count;
        end if;

        exit when
            v_batch_idempotency_count < c_idempotency_batch_limit
            and cardinality(v_task_ids) < c_task_batch_limit;
    end loop;

    select count(*), min(task.deleted_at)
      into v_remaining_task_count, v_oldest_remaining_deleted_at
      from public.tasks as task
     where task.deleted_at <= v_task_cutoff;

    select count(*)
      into v_remaining_idempotency_count
      from public.idempotency_keys as item
     where item.expires_at <= v_now;

    return jsonb_build_object(
        'idempotency_keys', v_idempotency_count,
        'focus_states', v_focus_state_count,
        'timer_segments', v_segment_count,
        'timers', v_timer_count,
        'tasks', v_task_count,
        'task_cutoff', v_task_cutoff,
        'batch_limit', c_task_batch_limit,
        'idempotency_batch_limit', c_idempotency_batch_limit,
        'max_batches', c_max_batches,
        'batches_run', v_batches_run,
        'max_tasks_per_run', c_task_batch_limit * c_max_batches,
        'remaining_tasks', v_remaining_task_count,
        'remaining_idempotency_keys', v_remaining_idempotency_count,
        'oldest_remaining_deleted_at', v_oldest_remaining_deleted_at,
        'drained',
            v_remaining_task_count = 0
            and v_remaining_idempotency_count = 0
    );
end;
$$;

revoke all on function public._molip_handle_new_auth_user()
    from public, anon, authenticated, service_role;
revoke all on function public._molip_report_json(
    uuid, timestamptz, timestamptz, text, date, timestamptz
) from public, anon, authenticated, service_role;
revoke all on function public._molip_infer_idempotency_project_id(
    text, jsonb
) from public, anon, authenticated, service_role;
revoke all on function public._molip_finish_idempotent_project_response(
    uuid, text, uuid, jsonb
) from public, anon, authenticated, service_role;
revoke all on function public._molip_scrub_project_idempotency()
    from public, anon, authenticated, service_role;
revoke all on function public._molip_infer_idempotency_task_id(
    uuid, text, jsonb
) from public, anon, authenticated, service_role;
revoke all on function public._molip_finish_idempotent_task_response(
    uuid, text, uuid, jsonb
) from public, anon, authenticated, service_role;
revoke all on function public._molip_clear_task_tombstone_history()
    from public, anon, authenticated, service_role;
revoke all on function public._molip_scrub_task_tombstone()
    from public, anon, authenticated, service_role;
revoke all on function public._molip_purge_expired_data()
    from public, anon, authenticated, service_role;
revoke all on function
    public._molip_api_create_project_before_retention_guard(text, text, text)
    from public, anon, authenticated, service_role;
revoke all on function
    public._molip_api_update_project_before_retention_guard(
        uuid, jsonb, text
    )
    from public, anon, authenticated, service_role;
revoke all on function
    public._molip_api_delete_project_before_retention_guard(uuid, text)
    from public, anon, authenticated, service_role;
revoke all on function
    public._molip_api_create_task_before_retention_guard(jsonb, text)
    from public, anon, authenticated, service_role;
revoke all on function
    public._molip_api_update_task_before_retention_guard(
        uuid, jsonb, bigint, text
    )
    from public, anon, authenticated, service_role;
revoke all on function
    public._molip_api_set_task_completion_before_retention_guard(
        uuid, boolean, bigint, text
    )
    from public, anon, authenticated, service_role;
revoke all on function
    public._molip_api_delete_task_before_retention_guard(uuid, bigint, text)
    from public, anon, authenticated, service_role;
revoke all on function
    public._molip_api_timer_legacy_before_retention_guard(text, uuid, text)
    from public, anon, authenticated, service_role;
revoke all on function
    public._molip_api_timer_v2_before_retention_guard(
        text, uuid, uuid, bigint, text
    )
    from public, anon, authenticated, service_role;
revoke all on function
    public._molip_api_timer_v3_before_retention_guard(
        text, uuid, uuid, bigint, timestamptz, bigint, text
    )
    from public, anon, authenticated, service_role;

revoke all on function public.api_update_profile(jsonb)
    from public, anon;
revoke all on function public.api_update_timezone(text)
    from public, anon;
revoke all on function public.api_delete_account()
    from public, anon;
revoke all on function public.api_create_project(text, text, text)
    from public, anon;
revoke all on function public.api_update_project(uuid, jsonb, text)
    from public, anon;
revoke all on function public.api_delete_project(uuid, text)
    from public, anon;
revoke all on function public.api_create_task(jsonb, text)
    from public, anon;
revoke all on function public.api_update_task(uuid, jsonb, bigint, text)
    from public, anon;
revoke all on function public.api_set_task_completion(
    uuid, boolean, bigint, text
) from public, anon;
revoke all on function public.api_delete_task(uuid, bigint, text)
    from public, anon;
revoke all on function public.api_timer_action_legacy_replay(
    text, uuid, text
) from public, anon;
revoke all on function public.api_timer_action(text, uuid, text)
    from public, anon;
revoke all on function public.api_timer_action(
    text, uuid, uuid, bigint, text
) from public, anon;
revoke all on function public.api_timer_action_v3(
    text, uuid, uuid, bigint, timestamptz, bigint, text
) from public, anon;

grant execute on function public.api_update_profile(jsonb)
    to authenticated;
grant execute on function public.api_update_timezone(text)
    to authenticated;
grant execute on function public.api_delete_account()
    to authenticated;
grant execute on function public.api_create_project(text, text, text)
    to authenticated;
grant execute on function public.api_update_project(uuid, jsonb, text)
    to authenticated;
grant execute on function public.api_delete_project(uuid, text)
    to authenticated;
grant execute on function public.api_create_task(jsonb, text)
    to authenticated;
grant execute on function public.api_update_task(uuid, jsonb, bigint, text)
    to authenticated;
grant execute on function public.api_set_task_completion(
    uuid, boolean, bigint, text
) to authenticated;
grant execute on function public.api_delete_task(uuid, bigint, text)
    to authenticated;
grant execute on function public.api_timer_action_legacy_replay(
    text, uuid, text
) to authenticated;
grant execute on function public.api_timer_action(text, uuid, text)
    to authenticated;
grant execute on function public.api_timer_action(
    text, uuid, uuid, bigint, text
) to authenticated;
grant execute on function public.api_timer_action_v3(
    text, uuid, uuid, bigint, timestamptz, bigint, text
) to authenticated;

comment on column public.profiles.locale is
    'BCP 47 display locale supported by the web client: ko, en, ja, or zh-CN.';
comment on function public.api_update_profile(jsonb) is
    'Atomically validates and updates one or both profile preferences.';
comment on function public.api_delete_account() is
    'Deletes only auth.uid() and cascades all rows owned by that account.';
comment on function public._molip_purge_expired_data() is
    'Hourly private retention job: bounded purge of expired idempotency responses and minimal task tombstones within the 30-day maximum.';

create extension if not exists pg_cron with schema pg_catalog;

-- Named schedules are updated in place by pg_cron, so rerunning this migration
-- cannot create duplicate hourly jobs. A normal on-time run removes tombstones
-- after at most 29 days and one hour. pg_cron evaluates schedules in UTC.
select cron.schedule(
    'molip-daily-data-retention',
    '17 * * * *',
    $command$select public._molip_purge_expired_data();$command$
);

commit;
