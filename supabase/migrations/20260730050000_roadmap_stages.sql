-- Project roadmap stages and stage-scoped task creation.
--
-- Roadmap views remain a projection of the canonical projects/tasks tables.
-- Stages add ordering and planning context without duplicating task state.

create table public.roadmap_stages (
    id uuid primary key default extensions.gen_random_uuid(),
    user_id uuid not null default auth.uid()
        references public.profiles(id) on delete cascade,
    project_id uuid not null,
    title text not null,
    description text not null default '',
    start_date date,
    target_date date,
    position numeric(20, 6) not null,
    version bigint not null default 1,
    created_at timestamptz not null default clock_timestamp(),
    updated_at timestamptz not null default clock_timestamp(),
    constraint roadmap_stages_title_length
        check (char_length(title) between 1 and 120),
    constraint roadmap_stages_title_trimmed check (title = btrim(title)),
    constraint roadmap_stages_description_length
        check (char_length(description) <= 1000),
    constraint roadmap_stages_date_order
        check (
            start_date is null
            or target_date is null
            or start_date <= target_date
        ),
    constraint roadmap_stages_version_positive check (version > 0),
    constraint roadmap_stages_owner_key unique (id, user_id),
    constraint roadmap_stages_project_owner_fk
        foreign key (project_id, user_id)
        references public.projects(id, user_id) on delete cascade
);

create unique index roadmap_stages_project_position_idx
    on public.roadmap_stages(user_id, project_id, position);

alter table public.tasks
    add column roadmap_stage_id uuid
        references public.roadmap_stages(id) on delete set null,
    add column roadmap_position numeric(20, 6);

create index tasks_roadmap_stage_position_idx
    on public.tasks(user_id, roadmap_stage_id, roadmap_position)
    where deleted_at is null;

create or replace function public._molip_touch_roadmap_stage()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    new.updated_at := clock_timestamp();
    new.version := old.version + 1;
    return new;
end;
$$;

create trigger molip_roadmap_stages_touch_version
before update on public.roadmap_stages
for each row execute function public._molip_touch_roadmap_stage();

create or replace function public._molip_validate_task_roadmap_stage()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
    v_stage public.roadmap_stages%rowtype;
begin
    if new.roadmap_stage_id is null then
        new.roadmap_position := null;
        return new;
    end if;

    select stage.*
      into v_stage
      from public.roadmap_stages as stage
     where stage.id = new.roadmap_stage_id;

    if not found
       or v_stage.user_id <> new.user_id
       or v_stage.project_id <> new.project_id
    then
        raise exception using
            errcode = '23514',
            message = 'MOLIP_VALIDATION: roadmap stage must belong to the task project';
    end if;

    if new.roadmap_position is null then
        select coalesce(max(task_row.roadmap_position), 0) + 1024
          into new.roadmap_position
          from public.tasks as task_row
         where task_row.user_id = new.user_id
           and task_row.roadmap_stage_id = new.roadmap_stage_id
           and task_row.deleted_at is null;
    end if;
    return new;
end;
$$;

create trigger molip_tasks_validate_roadmap_stage
before insert or update of project_id, roadmap_stage_id, roadmap_position
on public.tasks
for each row execute function public._molip_validate_task_roadmap_stage();

alter table public.roadmap_stages enable row level security;

create policy roadmap_stages_select_own on public.roadmap_stages
for select to authenticated
using ((select auth.uid()) = user_id);

create policy roadmap_stages_insert_own on public.roadmap_stages
for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy roadmap_stages_update_own on public.roadmap_stages
for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy roadmap_stages_delete_own on public.roadmap_stages
for delete to authenticated
using ((select auth.uid()) = user_id);

grant select, insert, update, delete
on public.roadmap_stages to authenticated;

-- Keep the canonical Task response extensible. Existing clients ignore the
-- additional fields, while Roadmap can preserve identity across every view.
create or replace function public._molip_task_json(
    p_user uuid,
    p_task uuid,
    p_now timestamptz
)
returns jsonb
language sql
security definer
stable
set search_path = pg_catalog, public
as $$
    select jsonb_build_object(
        'id', task_row.id,
        'project_id', task_row.project_id,
        'roadmap_stage_id', task_row.roadmap_stage_id,
        'roadmap_position', task_row.roadmap_position,
        'title', task_row.title,
        'notes', task_row.notes,
        'estimate_minutes', task_row.estimate_minutes,
        'priority', task_row.priority,
        'due_at', task_row.due_at,
        'scheduled_date', task_row.scheduled_date,
        'start_time',
            case
                when task_row.planned_start_time is null then null
                else to_char(
                    date '2000-01-01' + task_row.planned_start_time,
                    'HH24:MI'
                )
            end,
        'end_time',
            case
                when task_row.planned_end_time is null then null
                else to_char(
                    date '2000-01-01' + task_row.planned_end_time,
                    'HH24:MI'
                )
            end,
        'end_day_offset', task_row.planned_end_day_offset,
        'schedule_input_mode', task_row.schedule_input_mode,
        'duration_minutes', task_row.duration_minutes,
        'reminder_enabled', task_row.reminder_enabled,
        'reminder_offset_minutes', task_row.reminder_offset_minutes,
        'repeat_frequency', task_row.repeat_frequency,
        'repeat_interval', task_row.repeat_interval,
        'repeat_end_type', task_row.repeat_end_type,
        'repeat_end_date', task_row.repeat_end_date,
        'repeat_end_count', task_row.repeat_end_count,
        'recurrence_series_id', task_row.recurrence_series_id,
        'recurrence_sequence', task_row.recurrence_sequence,
        'recurrence_anchor_date', task_row.recurrence_anchor_date,
        'next_occurrence_id', task_row.recurrence_next_task_id,
        'completed_at', task_row.completed_at,
        'version', task_row.version,
        'updated_at', task_row.updated_at,
        'tracked_seconds',
            coalesce((
                select floor(
                    sum(
                        timer.accumulated_milliseconds
                        + case
                            when timer.status = 'running' then greatest(
                                0,
                                floor(extract(epoch from (
                                    p_now - timer.segment_started_at
                                )) * 1000)::bigint
                            )
                            else 0
                          end
                    ) / 1000
                )::bigint
                from public.timers as timer
                where timer.task_id = task_row.id
                  and timer.user_id = task_row.user_id
            ), 0)
    )
    from public.tasks as task_row
    where task_row.id = p_task
      and task_row.user_id = p_user
      and task_row.deleted_at is null;
$$;

create or replace function public.api_roadmap_snapshot(
    project_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_project_id uuid := project_id;
    v_project public.projects%rowtype;
    v_now timestamptz := clock_timestamp();
    v_response jsonb;
begin
    select project.*
     into v_project
      from public.projects as project
     where project.id = v_project_id
       and project.user_id = v_user;
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: Project';
    end if;

    select jsonb_build_object(
        'project', jsonb_build_object(
            'id', v_project.id,
            'name', v_project.name,
            'color', v_project.color
        ),
        'stages', coalesce((
            select jsonb_agg(
                jsonb_build_object(
                    'id', stage.id,
                    'project_id', stage.project_id,
                    'title', stage.title,
                    'description', stage.description,
                    'start_date', stage.start_date,
                    'target_date', stage.target_date,
                    'position', stage.position,
                    'version', stage.version,
                    'created_at', stage.created_at,
                    'updated_at', stage.updated_at
                )
                order by stage.position, stage.id
            )
            from public.roadmap_stages as stage
            where stage.user_id = v_user
              and stage.project_id = v_project_id
        ), '[]'::jsonb),
        'tasks', coalesce((
            select jsonb_agg(
                public._molip_task_json(v_user, task_row.id, v_now)
                order by
                    stage.position nulls last,
                    task_row.roadmap_position nulls last,
                    task_row.created_at,
                    task_row.id
            )
            from public.tasks as task_row
            left join public.roadmap_stages as stage
              on stage.id = task_row.roadmap_stage_id
            where task_row.user_id = v_user
              and task_row.project_id = v_project_id
              and task_row.deleted_at is null
        ), '[]'::jsonb)
    ) into v_response;
    return v_response;
end;
$$;

create or replace function public.api_create_roadmap_stage(
    project_id uuid,
    payload jsonb,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
    v_user uuid := public._molip_require_user();
    v_project_id uuid := project_id;
    v_payload jsonb := coalesce(payload, '{}'::jsonb);
    v_key text := key;
    v_hash bytea;
    v_existing record;
    v_title text;
    v_description text := '';
    v_start_date date;
    v_target_date date;
    v_after_id uuid;
    v_after_position numeric(20, 6);
    v_next_position numeric(20, 6);
    v_position numeric(20, 6);
    v_stage public.roadmap_stages%rowtype;
    v_response jsonb;
begin
    if v_project_id is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: project_id is required';
    end if;
    if v_key is null
       or char_length(v_key) not between 8 and 200
       or v_key !~ '^[!-~]+$'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be 8 to 200 visible ASCII characters';
    end if;
    if jsonb_typeof(v_payload) <> 'object'
       or (v_payload - array[
           'title', 'description', 'start_date', 'target_date', 'after_stage_id'
       ]::text[]) <> '{}'::jsonb
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: invalid roadmap stage payload';
    end if;

    if jsonb_typeof(v_payload -> 'title') <> 'string' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: title must be a string';
    end if;
    v_title := btrim(v_payload ->> 'title');
    if v_title is null or char_length(v_title) not between 1 and 120 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: title must be between 1 and 120 characters';
    end if;
    if v_payload ? 'description' then
        if jsonb_typeof(v_payload -> 'description') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: description must be a string';
        end if;
        v_description := v_payload ->> 'description';
        if char_length(v_description) > 1000 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: description is too long';
        end if;
    end if;

    if v_payload ? 'start_date'
       and jsonb_typeof(v_payload -> 'start_date') not in ('string', 'null')
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: start_date must be a date or null';
    end if;
    if v_payload ? 'target_date'
       and jsonb_typeof(v_payload -> 'target_date') not in ('string', 'null')
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: target_date must be a date or null';
    end if;
    if v_payload ? 'after_stage_id'
       and jsonb_typeof(v_payload -> 'after_stage_id') not in ('string', 'null')
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: after_stage_id must be a UUID or null';
    end if;
    begin
        if v_payload ? 'start_date'
           and jsonb_typeof(v_payload -> 'start_date') <> 'null'
        then
            v_start_date := (v_payload ->> 'start_date')::date;
        end if;
        if v_payload ? 'target_date'
           and jsonb_typeof(v_payload -> 'target_date') <> 'null'
        then
            v_target_date := (v_payload ->> 'target_date')::date;
        end if;
        if v_payload ? 'after_stage_id'
           and jsonb_typeof(v_payload -> 'after_stage_id') <> 'null'
        then
            v_after_id := (v_payload ->> 'after_stage_id')::uuid;
        end if;
    exception when invalid_text_representation or invalid_datetime_format then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: roadmap stage date or position is invalid';
    end;
    if v_start_date is not null
       and v_target_date is not null
       and v_start_date > v_target_date
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: start_date must not follow target_date';
    end if;

    perform 1
      from public.projects as project
     where project.id = v_project_id
       and project.user_id = v_user;
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: Project';
    end if;

    v_hash := public._molip_request_hash(
        'api_create_roadmap_stage',
        jsonb_build_object('project_id', v_project_id, 'payload', v_payload)
    );
    perform 1 from public.profiles as profile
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
           or v_existing.path <> 'api_create_roadmap_stage'
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
    end if;

    if v_after_id is null then
        select coalesce(max(stage.position), 0) + 1024
          into v_position
         from public.roadmap_stages as stage
         where stage.user_id = v_user
           and stage.project_id = v_project_id;
    else
        select stage.position
          into v_after_position
         from public.roadmap_stages as stage
         where stage.id = v_after_id
           and stage.user_id = v_user
           and stage.project_id = v_project_id
         for update;
        if not found then
            raise exception using
                errcode = 'P0002',
                message = 'MOLIP_NOT_FOUND: Roadmap stage';
        end if;
        select min(stage.position)
          into v_next_position
         from public.roadmap_stages as stage
         where stage.user_id = v_user
           and stage.project_id = v_project_id
           and stage.position > v_after_position;
        v_position := case
            when v_next_position is null then v_after_position + 1024
            else (v_after_position + v_next_position) / 2
        end;
    end if;

    insert into public.roadmap_stages (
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
        v_title,
        v_description,
        v_start_date,
        v_target_date,
        v_position
    ) returning * into v_stage;

    v_response := jsonb_build_object(
        'id', v_stage.id,
        'project_id', v_stage.project_id,
        'title', v_stage.title,
        'description', v_stage.description,
        'start_date', v_stage.start_date,
        'target_date', v_stage.target_date,
        'position', v_stage.position,
        'version', v_stage.version,
        'created_at', v_stage.created_at,
        'updated_at', v_stage.updated_at
    );

    insert into public.idempotency_keys (
        user_id, key, method, path, request_hash, status_code, response_body
    ) values (
        v_user, v_key, 'POST', 'api_create_roadmap_stage',
        v_hash, 201, v_response
    );
    return v_response;
end;
$$;

create or replace function public.api_create_roadmap_task(
    stage_id uuid,
    payload jsonb,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
    v_user uuid := public._molip_require_user();
    v_stage_id uuid := stage_id;
    v_payload jsonb := coalesce(payload, '{}'::jsonb);
    v_key text := key;
    v_hash bytea;
    v_existing record;
    v_stage public.roadmap_stages%rowtype;
    v_base_key text;
    v_base_response jsonb;
    v_task_id uuid;
    v_position numeric(20, 6);
    v_response jsonb;
begin
    if v_stage_id is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: stage_id is required';
    end if;
    if v_key is null
       or char_length(v_key) not between 8 and 200
       or v_key !~ '^[!-~]+$'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be 8 to 200 visible ASCII characters';
    end if;
    if jsonb_typeof(v_payload) <> 'object' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: payload must be a JSON object';
    end if;

    select stage.*
      into v_stage
      from public.roadmap_stages as stage
     where stage.id = v_stage_id
       and stage.user_id = v_user
     for update;
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: Roadmap stage';
    end if;

    v_payload := v_payload || jsonb_build_object(
        'project_id', v_stage.project_id
    );
    v_hash := public._molip_request_hash(
        'api_create_roadmap_task',
        jsonb_build_object('stage_id', v_stage_id, 'payload', v_payload)
    );
    perform 1 from public.profiles as profile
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
           or v_existing.path <> 'api_create_roadmap_task'
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
    end if;

    v_base_key := 'roadmap-task-base:' || encode(
        extensions.digest(v_key || ':' || v_stage_id::text, 'sha256'),
        'hex'
    );
    v_base_response := public.api_create_task(v_payload, v_base_key);
    v_task_id := (v_base_response ->> 'id')::uuid;
    select coalesce(max(task_row.roadmap_position), 0) + 1024
      into v_position
     from public.tasks as task_row
     where task_row.user_id = v_user
       and task_row.roadmap_stage_id = v_stage_id
       and task_row.deleted_at is null;

    update public.tasks as task_row
       set roadmap_stage_id = v_stage_id,
           roadmap_position = v_position
     where task_row.id = v_task_id
       and task_row.user_id = v_user;

    v_response := public._molip_task_json(
        v_user,
        v_task_id,
        clock_timestamp()
    );
    insert into public.idempotency_keys (
        user_id, key, method, path, request_hash, status_code, response_body
    ) values (
        v_user, v_key, 'POST', 'api_create_roadmap_task',
        v_hash, 201, v_response
    );
    return v_response;
end;
$$;

revoke all on function public.api_roadmap_snapshot(uuid) from public;
revoke all on function public.api_create_roadmap_stage(uuid, jsonb, text)
    from public;
revoke all on function public.api_create_roadmap_task(uuid, jsonb, text)
    from public;

grant execute on function public.api_roadmap_snapshot(uuid) to authenticated;
grant execute on function public.api_create_roadmap_stage(uuid, jsonb, text)
    to authenticated;
grant execute on function public.api_create_roadmap_task(uuid, jsonb, text)
    to authenticated;
