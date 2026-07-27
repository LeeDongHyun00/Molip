-- Route project mutations through the same profile lock and idempotency
-- boundary as task/timer writes. Also keep every task date representable by
-- the four-digit-year client contract and freeze recurrence configuration
-- after an occurrence is completed.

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
    v_project_id uuid := project_id;
    v_patch jsonb := patch;
    v_normalized_patch jsonb := '{}'::jsonb;
    v_key text := key;
    v_hash bytea;
    v_project public.projects%rowtype;
    v_name text;
    v_color text;
    v_response jsonb;
    v_existing record;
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
    if v_patch is null or jsonb_typeof(v_patch) <> 'object' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: patch must be a JSON object';
    end if;
    if (v_patch - array['name', 'color']::text[]) <> '{}'::jsonb then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: patch contains unsupported fields';
    end if;
    if v_patch = '{}'::jsonb then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: at least one project field is required';
    end if;

    if v_patch ? 'name' then
        if jsonb_typeof(v_patch -> 'name') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: project name must be a string';
        end if;
        v_name := btrim(v_patch ->> 'name');
        if char_length(v_name) not between 1 and 120 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: project name must be between 1 and 120 characters';
        end if;
        v_normalized_patch := v_normalized_patch
            || jsonb_build_object('name', v_name);
    end if;

    if v_patch ? 'color' then
        if jsonb_typeof(v_patch -> 'color') = 'null' then
            v_color := null;
        elsif jsonb_typeof(v_patch -> 'color') <> 'string'
           or (v_patch ->> 'color') !~ '^#[0-9A-Fa-f]{6}$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: color must use #RRGGBB format or null';
        else
            v_color := v_patch ->> 'color';
        end if;
        v_normalized_patch := v_normalized_patch
            || jsonb_build_object('color', v_color);
    end if;

    v_hash := public._molip_request_hash(
        'api_update_project',
        jsonb_build_object(
            'project_id', v_project_id,
            'patch', v_normalized_patch
        )
    );

    -- Every user mutation takes this lock first. It serializes idempotency-key
    -- access and prevents project-delete/task-update lock inversions.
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
        if v_existing.method <> 'PATCH'
           or v_existing.path <> 'api_update_project'
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
    end if;

    select project.*
      into v_project
      from public.projects as project
     where project.id = v_project_id
       and project.user_id = v_user
     for update;
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: Project';
    end if;

    v_name := coalesce(v_name, v_project.name);
    if not (v_patch ? 'color') then
        v_color := v_project.color;
    end if;

    update public.projects as project
       set name = v_name,
           color = v_color
     where project.id = v_project_id
       and project.user_id = v_user;

    v_response := jsonb_build_object(
        'id', v_project_id,
        'name', v_name,
        'color', v_color
    );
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
        'PATCH',
        'api_update_project',
        v_hash,
        200,
        v_response
    );
    return v_response;
end;
$$;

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
    v_project_id uuid := project_id;
    v_key text := key;
    v_hash bytea;
    v_response jsonb;
    v_existing record;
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

    v_hash := public._molip_request_hash(
        'api_delete_project',
        jsonb_build_object('project_id', v_project_id)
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
        if v_existing.method <> 'DELETE'
           or v_existing.path <> 'api_delete_project'
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
    end if;

    perform 1
      from public.projects as project
     where project.id = v_project_id
       and project.user_id = v_user
     for update;
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: Project';
    end if;

    delete from public.projects as project
     where project.id = v_project_id
       and project.user_id = v_user;

    v_response := jsonb_build_object('id', v_project_id);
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
        'DELETE',
        'api_delete_project',
        v_hash,
        204,
        v_response
    );
    return v_response;
end;
$$;

create or replace function public._molip_guard_client_date_range()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    if (
        new.scheduled_date is not null
        and new.scheduled_date not between
            date '0001-01-01' and date '9999-12-31'
    ) or (
        new.repeat_end_date is not null
        and new.repeat_end_date not between
            date '0001-01-01' and date '9999-12-31'
    ) or (
        new.recurrence_anchor_date is not null
        and new.recurrence_anchor_date not between
            date '0001-01-01' and date '9999-12-31'
    ) or (
        new.due_at is not null
        and (
            new.due_at < timestamptz '0001-01-01 00:00:00+00'
            or new.due_at >= timestamptz '10000-01-01 00:00:00+00'
        )
    )
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: task dates must use years 0001 through 9999';
    end if;
    return new;
end;
$$;

create trigger molip_tasks_guard_client_date_range
before insert or update of
    due_at,
    scheduled_date,
    repeat_end_date,
    recurrence_anchor_date
on public.tasks
for each row execute function public._molip_guard_client_date_range();

alter table public.tasks
    add constraint tasks_client_date_range_check check (
        (
            scheduled_date is null
            or scheduled_date between
                date '0001-01-01' and date '9999-12-31'
        )
        and (
            repeat_end_date is null
            or repeat_end_date between
                date '0001-01-01' and date '9999-12-31'
        )
        and (
            recurrence_anchor_date is null
            or recurrence_anchor_date between
                date '0001-01-01' and date '9999-12-31'
        )
        and (
            due_at is null
            or (
                due_at >= timestamptz '0001-01-01 00:00:00+00'
                and due_at < timestamptz '10000-01-01 00:00:00+00'
            )
        )
    );

create or replace function public._molip_guard_completed_recurrence_change()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    if old.completed_at is not null
       and (
           new.repeat_frequency is distinct from old.repeat_frequency
           or new.repeat_interval is distinct from old.repeat_interval
           or new.repeat_end_type is distinct from old.repeat_end_type
           or new.repeat_end_date is distinct from old.repeat_end_date
           or new.repeat_end_count is distinct from old.repeat_end_count
           or new.recurrence_series_id
               is distinct from old.recurrence_series_id
           or new.recurrence_sequence
               is distinct from old.recurrence_sequence
           or new.recurrence_anchor_date
               is distinct from old.recurrence_anchor_date
       )
    then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONFLICT: Recurrence settings cannot change after completion';
    end if;
    return new;
end;
$$;

create trigger molip_tasks_guard_completed_recurrence_change
before update of
    repeat_frequency,
    repeat_interval,
    repeat_end_type,
    repeat_end_date,
    repeat_end_count,
    recurrence_series_id,
    recurrence_sequence,
    recurrence_anchor_date
on public.tasks
for each row execute function public._molip_guard_completed_recurrence_change();

drop policy if exists projects_update_own on public.projects;
drop policy if exists projects_delete_own on public.projects;
revoke update(name, color), delete on public.projects from authenticated;

revoke all on function public.api_update_project(uuid, jsonb, text)
    from public, anon;
revoke all on function public.api_delete_project(uuid, text)
    from public, anon;
grant execute on function public.api_update_project(uuid, jsonb, text)
    to authenticated;
grant execute on function public.api_delete_project(uuid, text)
    to authenticated;

revoke all on function public._molip_guard_client_date_range()
    from public, anon, authenticated;
revoke all on function public._molip_guard_completed_recurrence_change()
    from public, anon, authenticated;
