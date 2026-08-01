-- Versioned roadmap-stage editing and RPC-only roadmap mutations.
--
-- Every user-scoped writer takes locks in this order:
-- profile -> project/stage -> task. Keeping one order prevents stage edits and
-- stage-scoped task creation from deadlocking each other.

alter table public.roadmap_stages
    add constraint roadmap_stages_client_date_range_check check (
        (
            start_date is null
            or (
                isfinite(start_date)
                and start_date between date '0001-01-01' and date '9999-12-31'
            )
        )
        and (
            target_date is null
            or (
                isfinite(target_date)
                and target_date between date '0001-01-01' and date '9999-12-31'
            )
        )
    );

create or replace function public.api_update_roadmap_stage(
    stage_id uuid,
    patch jsonb,
    base_version bigint,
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
    v_patch jsonb := coalesce(patch, '{}'::jsonb);
    v_base_version bigint := base_version;
    v_key text := key;
    v_hash bytea;
    v_existing record;
    v_stage public.roadmap_stages%rowtype;
    v_title text;
    v_description text;
    v_start_date date;
    v_target_date date;
    v_response jsonb;
begin
    if v_stage_id is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: stage_id is required';
    end if;
    if v_base_version is null or v_base_version < 1 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: base_version must be a positive integer';
    end if;
    if v_key is null
       or char_length(v_key) not between 8 and 200
       or v_key !~ '^[!-~]+$'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be 8 to 200 visible ASCII characters';
    end if;
    if jsonb_typeof(v_patch) <> 'object'
       or (v_patch - array[
           'title', 'description', 'start_date', 'target_date'
       ]::text[]) <> '{}'::jsonb
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: invalid roadmap stage patch';
    end if;
    if v_patch = '{}'::jsonb then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: at least one roadmap stage field is required';
    end if;
    if v_patch ? 'title'
       and jsonb_typeof(v_patch -> 'title') <> 'string'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: title must be a string';
    end if;
    if v_patch ? 'description'
       and jsonb_typeof(v_patch -> 'description') <> 'string'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: description must be a string';
    end if;
    if v_patch ? 'start_date'
       and jsonb_typeof(v_patch -> 'start_date') not in ('string', 'null')
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: start_date must be a date or null';
    end if;
    if v_patch ? 'target_date'
       and jsonb_typeof(v_patch -> 'target_date') not in ('string', 'null')
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: target_date must be a date or null';
    end if;

    v_hash := public._molip_request_hash(
        'api_update_roadmap_stage',
        jsonb_build_object(
            'stage_id', v_stage_id,
            'patch', v_patch,
            'base_version', v_base_version
        )
    );

    -- Serialize idempotency lookup and preserve the global lock hierarchy.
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
           or v_existing.path <> 'api_update_roadmap_stage'
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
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
    if v_stage.version <> v_base_version then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONFLICT: Roadmap stage version is stale';
    end if;

    v_title := v_stage.title;
    v_description := v_stage.description;
    v_start_date := v_stage.start_date;
    v_target_date := v_stage.target_date;

    if v_patch ? 'title' then
        v_title := btrim(v_patch ->> 'title');
        if v_title is null or char_length(v_title) not between 1 and 120 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: title must be between 1 and 120 characters';
        end if;
    end if;
    if v_patch ? 'description' then
        v_description := v_patch ->> 'description';
        if char_length(v_description) > 1000 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: description is too long';
        end if;
    end if;
    begin
        if v_patch ? 'start_date' then
            v_start_date := case
                when jsonb_typeof(v_patch -> 'start_date') = 'null' then null
                else (v_patch ->> 'start_date')::date
            end;
        end if;
        if v_patch ? 'target_date' then
            v_target_date := case
                when jsonb_typeof(v_patch -> 'target_date') = 'null' then null
                else (v_patch ->> 'target_date')::date
            end;
        end if;
    exception when invalid_text_representation or invalid_datetime_format
        or datetime_field_overflow
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: roadmap stage date is invalid';
    end;
    if (
        v_start_date is not null
        and (
            not isfinite(v_start_date)
            or v_start_date not between date '0001-01-01' and date '9999-12-31'
        )
    ) or (
        v_target_date is not null
        and (
            not isfinite(v_target_date)
            or v_target_date not between date '0001-01-01' and date '9999-12-31'
        )
    ) then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: roadmap stage dates must use years 0001 through 9999';
    end if;
    if v_start_date is not null
       and v_target_date is not null
       and v_start_date > v_target_date
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: start_date must not follow target_date';
    end if;

    update public.roadmap_stages as stage
       set title = v_title,
           description = v_description,
           start_date = v_start_date,
           target_date = v_target_date
     where stage.id = v_stage_id
       and stage.user_id = v_user
    returning stage.* into v_stage;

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
        v_user, v_key, 'PATCH', 'api_update_roadmap_stage',
        v_hash, 200, v_response
    );
    return v_response;
end;
$$;

-- Replace the stage-scoped task writer solely to normalize its lock order.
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

    perform 1
      from public.profiles as profile
     where profile.id = v_user
     for update;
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

-- RLS still protects reads, while all mutations now cross the versioned RPC
-- boundary just like canonical task mutations.
drop policy if exists roadmap_stages_insert_own on public.roadmap_stages;
drop policy if exists roadmap_stages_update_own on public.roadmap_stages;
drop policy if exists roadmap_stages_delete_own on public.roadmap_stages;
revoke insert, update, delete on public.roadmap_stages from authenticated;
grant select on public.roadmap_stages to authenticated;

revoke all on function public._molip_touch_roadmap_stage()
    from public, anon, authenticated;
revoke all on function public.api_update_roadmap_stage(
    uuid, jsonb, bigint, text
) from public, anon;
revoke all on function public.api_create_roadmap_task(uuid, jsonb, text)
    from public, anon;

grant execute on function public.api_update_roadmap_stage(
    uuid, jsonb, bigint, text
) to authenticated;
grant execute on function public.api_create_roadmap_task(uuid, jsonb, text)
    to authenticated;
