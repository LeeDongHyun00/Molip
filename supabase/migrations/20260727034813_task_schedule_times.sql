-- Same-day local task schedules.
--
-- The calendar date remains in scheduled_date. These columns intentionally
-- store only civil wall-clock times: the account timezone is applied when the
-- client presents the schedule, and no UTC conversion is appropriate here.
-- Existing tasks keep their legacy estimate when no schedule is present.

alter table public.tasks
    add column planned_start_time time without time zone,
    add column planned_end_time time without time zone;

alter table public.tasks
    add constraint tasks_planned_time_pair_check check (
        (planned_start_time is null and planned_end_time is null)
        or (planned_start_time is not null and planned_end_time is not null)
    ) not valid,
    add constraint tasks_planned_time_minute_precision_check check (
        planned_start_time is null
        or (
            extract(second from planned_start_time) = 0
            and extract(second from planned_end_time) = 0
        )
    ) not valid,
    add constraint tasks_planned_time_order_check check (
        planned_start_time is null
        or planned_end_time > planned_start_time
    ) not valid;

alter table public.tasks
    validate constraint tasks_planned_time_pair_check;
alter table public.tasks
    validate constraint tasks_planned_time_minute_precision_check;
alter table public.tasks
    validate constraint tasks_planned_time_order_check;

grant update(planned_start_time, planned_end_time)
    on public.tasks to authenticated;

create or replace function public._molip_derive_task_schedule()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    if (new.planned_start_time is null) <> (new.planned_end_time is null) then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: start_time and end_time must both be set or both be null';
    end if;

    if new.planned_start_time is null then
        -- Preserve estimates on legacy unscheduled rows.
        return new;
    end if;

    if extract(second from new.planned_start_time) <> 0
       or extract(second from new.planned_end_time) <> 0
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: start_time and end_time must use minute precision';
    end if;

    if new.planned_end_time <= new.planned_start_time then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: end_time must be later than start_time';
    end if;

    new.estimate_minutes := (
        extract(epoch from (
            new.planned_end_time - new.planned_start_time
        )) / 60
    )::integer;
    return new;
end;
$$;

create trigger molip_tasks_derive_schedule
before insert or update on public.tasks
for each row execute function public._molip_derive_task_schedule();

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
        'completed_at', task_row.completed_at,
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

create or replace function public.api_create_task(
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
    v_payload jsonb := payload;
    v_key text := key;
    v_hash bytea;
    v_id uuid;
    v_project_id uuid;
    v_title text;
    v_notes text := '';
    v_estimate integer := 0;
    v_priority smallint := 2;
    v_due_at timestamptz;
    v_scheduled_date date;
    v_start_time time without time zone;
    v_end_time time without time zone;
    v_now timestamptz;
    v_response jsonb;
    v_existing record;
begin
    if v_key is null or char_length(v_key) not between 8 and 200 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be between 8 and 200 characters';
    end if;
    if v_payload is null or jsonb_typeof(v_payload) <> 'object' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: payload must be a JSON object';
    end if;
    if (v_payload - array[
        'project_id', 'title', 'notes', 'estimate_minutes', 'priority',
        'due_at', 'scheduled_date', 'start_time', 'end_time'
    ]::text[]) <> '{}'::jsonb then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: payload contains unsupported fields';
    end if;
    if not (v_payload ? 'title')
       or jsonb_typeof(v_payload -> 'title') <> 'string'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: title is required';
    end if;

    v_title := btrim(v_payload ->> 'title');
    if char_length(v_title) not between 1 and 300 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: title must be between 1 and 300 characters';
    end if;

    if v_payload ? 'notes' then
        if jsonb_typeof(v_payload -> 'notes') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: notes must be a string';
        end if;
        v_notes := v_payload ->> 'notes';
    end if;
    if char_length(v_notes) > 5000 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: notes must be at most 5000 characters';
    end if;

    if v_payload ? 'estimate_minutes' then
        if jsonb_typeof(v_payload -> 'estimate_minutes') <> 'number'
           or (v_payload ->> 'estimate_minutes') !~ '^-?[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: estimate_minutes must be an integer';
        end if;
        begin
            v_estimate := (v_payload ->> 'estimate_minutes')::integer;
        exception when numeric_value_out_of_range then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: estimate_minutes is out of range';
        end;
    end if;
    if v_estimate not between 0 and 10080 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: estimate_minutes must be between 0 and 10080';
    end if;

    if v_payload ? 'priority' then
        if jsonb_typeof(v_payload -> 'priority') <> 'number'
           or (v_payload ->> 'priority') !~ '^-?[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: priority must be an integer';
        end if;
        begin
            v_priority := (v_payload ->> 'priority')::smallint;
        exception when numeric_value_out_of_range then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: priority is out of range';
        end;
    end if;
    if v_priority not between 0 and 4 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: priority must be between 0 and 4';
    end if;

    if v_payload ? 'project_id'
       and jsonb_typeof(v_payload -> 'project_id') <> 'null'
    then
        if jsonb_typeof(v_payload -> 'project_id') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: project_id must be a UUID or null';
        end if;
        begin
            v_project_id := (v_payload ->> 'project_id')::uuid;
        exception when invalid_text_representation then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: project_id must be a UUID or null';
        end;
    end if;

    if v_payload ? 'due_at'
       and jsonb_typeof(v_payload -> 'due_at') <> 'null'
    then
        if jsonb_typeof(v_payload -> 'due_at') <> 'string'
           or (v_payload ->> 'due_at') !~
              '^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt]([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{1,9})?([Zz]|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: due_at must be RFC3339 or null';
        end if;
        begin
            v_due_at := (v_payload ->> 'due_at')::timestamptz;
        exception when invalid_datetime_format or datetime_field_overflow then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: due_at must be RFC3339 or null';
        end;
    end if;

    if v_payload ? 'scheduled_date'
       and jsonb_typeof(v_payload -> 'scheduled_date') <> 'null'
    then
        if jsonb_typeof(v_payload -> 'scheduled_date') <> 'string'
           or (v_payload ->> 'scheduled_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: scheduled_date must use YYYY-MM-DD or null';
        end if;
        begin
            v_scheduled_date := (v_payload ->> 'scheduled_date')::date;
        exception when invalid_datetime_format or datetime_field_overflow then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: scheduled_date must use YYYY-MM-DD or null';
        end;
    end if;

    if (v_payload ? 'start_time') <> (v_payload ? 'end_time') then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: start_time and end_time must be provided together';
    end if;

    if v_payload ? 'start_time' then
        if (jsonb_typeof(v_payload -> 'start_time') = 'null')
           <> (jsonb_typeof(v_payload -> 'end_time') = 'null')
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: start_time and end_time must both be set or both be null';
        end if;

        if jsonb_typeof(v_payload -> 'start_time') <> 'null' then
            if jsonb_typeof(v_payload -> 'start_time') <> 'string'
               or jsonb_typeof(v_payload -> 'end_time') <> 'string'
               or (v_payload ->> 'start_time') !~
                  '^([01][0-9]|2[0-3]):[0-5][0-9]$'
               or (v_payload ->> 'end_time') !~
                  '^([01][0-9]|2[0-3]):[0-5][0-9]$'
            then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: start_time and end_time must use HH:MM';
            end if;
            v_start_time := (v_payload ->> 'start_time')::time;
            v_end_time := (v_payload ->> 'end_time')::time;
            if v_end_time <= v_start_time then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: end_time must be later than start_time';
            end if;
            v_estimate := (
                extract(epoch from (v_end_time - v_start_time)) / 60
            )::integer;
        end if;
    end if;

    v_hash := public._molip_request_hash('api_create_task', v_payload);
    perform 1 from public.profiles as p where p.id = v_user for update;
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
           or v_existing.path <> 'api_create_task'
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
    end if;

    if v_project_id is not null then
        perform 1
          from public.projects as project
         where project.id = v_project_id
           and project.user_id = v_user
         for key share;
        if not found then
            raise exception using
                errcode = 'P0002',
                message = 'MOLIP_NOT_FOUND: Project';
        end if;
    end if;

    v_id := extensions.gen_random_uuid();
    v_now := clock_timestamp();
    insert into public.tasks(
        id, user_id, project_id, title, notes, estimate_minutes, priority,
        due_at, scheduled_date, planned_start_time, planned_end_time
    )
    values (
        v_id, v_user, v_project_id, v_title, v_notes, v_estimate, v_priority,
        v_due_at, v_scheduled_date, v_start_time, v_end_time
    );

    v_response := public._molip_task_json(v_user, v_id, v_now);
    insert into public.idempotency_keys(
        user_id, key, method, path, request_hash, status_code, response_body
    )
    values (
        v_user, v_key, 'POST', 'api_create_task', v_hash, 201, v_response
    );
    return v_response;
end;
$$;

revoke all on function public._molip_derive_task_schedule()
    from public, anon, authenticated;
