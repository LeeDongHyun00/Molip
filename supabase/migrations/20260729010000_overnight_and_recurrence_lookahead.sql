-- Overnight task schedules and bounded recurrence lookahead.
--
-- A task keeps its civil start date in scheduled_date. The end clock may fall
-- on that date (offset 0) or the following date (offset 1); intervals remain
-- strictly shorter than 24 hours. Recurring tasks keep exactly one generated
-- successor ahead of the active occurrence. Generated successors are marked so
-- recurrence edits can refresh them without ever overwriting a user-touched
-- occurrence.

alter table public.tasks
    add column planned_end_day_offset smallint not null default 0,
    add column recurrence_materialized boolean not null default false;

alter table public.tasks
    drop constraint tasks_planned_time_order_check;

alter table public.tasks
    add constraint tasks_planned_time_range_check check (
        (
            planned_start_time is null
            and planned_end_time is null
            and planned_end_day_offset = 0
        )
        or (
            planned_start_time is not null
            and planned_end_time is not null
            and (
                (
                    planned_end_day_offset = 0
                    and planned_end_time > planned_start_time
                )
                or (
                    planned_end_day_offset = 1
                    and planned_end_time < planned_start_time
                )
            )
        )
    ) not valid;

create or replace function public._molip_derive_task_schedule()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
    v_duration integer;
begin
    if (new.planned_start_time is null) <> (new.planned_end_time is null) then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: start_time and end_time must both be set or both be null';
    end if;

    if new.planned_start_time is null then
        if new.planned_end_day_offset <> 0 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: end_day_offset must be 0 without a time range';
        end if;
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

    if new.planned_end_day_offset not in (0, 1) then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: end_day_offset must be 0 or 1';
    end if;

    v_duration := (
        extract(epoch from (
            (
                new.planned_end_time - new.planned_start_time
            ) + make_interval(days => new.planned_end_day_offset)
        )) / 60
    )::integer;
    if v_duration not between 1 and 1439 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: task duration must be between 1 and 1439 minutes';
    end if;

    new.estimate_minutes := v_duration;
    return new;
end;
$$;

alter table public.tasks
    drop column duration_minutes;

alter table public.tasks
    add column duration_minutes integer generated always as (
        case
            when planned_start_time is null then null
            else (
                extract(epoch from (
                    (
                        planned_end_time - planned_start_time
                    ) + make_interval(days => planned_end_day_offset)
                )) / 60
            )::integer
        end
    ) stored;

alter table public.tasks
    validate constraint tasks_planned_time_range_check;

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

create or replace function public._molip_next_recurrence_date(
    p_task public.tasks
)
returns date
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
    v_next_date date;
begin
    if p_task.repeat_frequency = 'none'
       or p_task.scheduled_date is null
       or p_task.recurrence_series_id is null
       or p_task.recurrence_anchor_date is null
    then
        return null;
    end if;

    v_next_date := case p_task.repeat_frequency
        when 'daily' then
            p_task.scheduled_date + p_task.repeat_interval
        when 'weekly' then
            p_task.scheduled_date + (7 * p_task.repeat_interval)
        when 'monthly' then
            (
                p_task.recurrence_anchor_date
                + make_interval(
                    months => (
                        p_task.repeat_interval
                        * p_task.recurrence_sequence
                    )
                )
            )::date
        when 'yearly' then
            (
                p_task.recurrence_anchor_date
                + make_interval(
                    years => (
                        p_task.repeat_interval
                        * p_task.recurrence_sequence
                    )
                )
            )::date
        else null
    end;

    if v_next_date is null
       or v_next_date not between date '0001-01-01' and date '9999-12-31'
       or (
           p_task.repeat_end_type = 'date'
           and v_next_date > p_task.repeat_end_date
       )
       or (
           p_task.repeat_end_type = 'count'
           and p_task.recurrence_sequence >= p_task.repeat_end_count
       )
    then
        return null;
    end if;
    return v_next_date;
end;
$$;

create or replace function public._molip_sync_task_successor(
    p_user uuid,
    p_task uuid,
    p_preferred_successor uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
    v_task public.tasks%rowtype;
    v_successor public.tasks%rowtype;
    v_successor_id uuid;
    v_next_date date;
    v_timezone text;
    v_due_local timestamp without time zone;
    v_next_due_date date;
    v_next_due_at timestamptz;
    v_safe_successor boolean := false;
begin
    perform 1
      from public.profiles as profile
     where profile.id = p_user
     for update;

    select task_row.*
      into v_task
      from public.tasks as task_row
     where task_row.id = p_task
       and task_row.user_id = p_user
       and task_row.deleted_at is null
     for update;
    if not found then
        return null;
    end if;

    v_successor_id := coalesce(
        p_preferred_successor,
        v_task.recurrence_next_task_id
    );
    if v_successor_id is not null then
        select task_row.*
          into v_successor
          from public.tasks as task_row
         where task_row.id = v_successor_id
           and task_row.user_id = p_user
         for update;
        v_safe_successor := found
            and v_successor.deleted_at is null
            and v_successor.completed_at is null
            and v_successor.recurrence_materialized
            and v_successor.recurrence_next_task_id is null
            and not exists (
                select 1
                  from public.timers as timer
                 where timer.user_id = p_user
                   and timer.task_id = v_successor_id
            );
    end if;

    v_next_date := public._molip_next_recurrence_date(v_task);
    if v_next_date is null then
        if v_safe_successor then
            update public.tasks as task_row
               set deleted_at = clock_timestamp(),
                   repeat_frequency = 'none',
                   repeat_interval = 1,
                   repeat_end_type = 'never',
                   repeat_end_date = null,
                   repeat_end_count = null,
                   recurrence_series_id = null,
                   recurrence_sequence = 1,
                   recurrence_anchor_date = null,
                   recurrence_next_task_id = null,
                   recurrence_materialized = false
             where task_row.id = v_successor_id
               and task_row.user_id = p_user;
        end if;
        if v_task.recurrence_next_task_id is not null then
            update public.tasks as task_row
               set recurrence_next_task_id = null
             where task_row.id = v_task.id
               and task_row.user_id = p_user;
        end if;
        return null;
    end if;

    v_next_due_at := null;
    if v_task.due_at is not null then
        select profile.timezone
          into v_timezone
          from public.profiles as profile
         where profile.id = p_user;
        v_due_local := v_task.due_at at time zone v_timezone;
        v_next_due_date := v_next_date
            + (v_due_local::date - v_task.scheduled_date);
        if v_next_due_date not between
            date '0001-01-01' and date '9999-12-31'
        then
            return null;
        end if;
        v_next_due_at := (
            v_next_due_date + v_due_local::time
        ) at time zone v_timezone;
        if v_next_due_at < timestamptz '0001-01-01 00:00:00+00'
           or v_next_due_at >= timestamptz '10000-01-01 00:00:00+00'
        then
            return null;
        end if;
    end if;

    if v_successor_id is not null and not v_safe_successor then
        -- A user-touched occurrence is an exception. It remains linked and is
        -- never silently rewritten by lookahead maintenance.
        return case
            when v_task.recurrence_next_task_id = v_successor_id
                then v_successor_id
            else null
        end;
    end if;

    if v_safe_successor then
        update public.tasks as task_row
           set project_id = v_task.project_id,
               title = v_task.title,
               notes = v_task.notes,
               estimate_minutes = v_task.estimate_minutes,
               priority = v_task.priority,
               due_at = v_next_due_at,
               scheduled_date = v_next_date,
               planned_start_time = v_task.planned_start_time,
               planned_end_time = v_task.planned_end_time,
               planned_end_day_offset = v_task.planned_end_day_offset,
               schedule_input_mode = v_task.schedule_input_mode,
               reminder_enabled = v_task.reminder_enabled,
               reminder_offset_minutes = v_task.reminder_offset_minutes,
               repeat_frequency = v_task.repeat_frequency,
               repeat_interval = v_task.repeat_interval,
               repeat_end_type = v_task.repeat_end_type,
               repeat_end_date = v_task.repeat_end_date,
               repeat_end_count = v_task.repeat_end_count,
               recurrence_series_id = v_task.recurrence_series_id,
               recurrence_sequence = v_task.recurrence_sequence + 1,
               recurrence_anchor_date = v_task.recurrence_anchor_date,
               recurrence_next_task_id = null,
               recurrence_materialized = true
         where task_row.id = v_successor_id
           and task_row.user_id = p_user
           and row(
               task_row.project_id,
               task_row.title,
               task_row.notes,
               task_row.estimate_minutes,
               task_row.priority,
               task_row.due_at,
               task_row.scheduled_date,
               task_row.planned_start_time,
               task_row.planned_end_time,
               task_row.planned_end_day_offset,
               task_row.schedule_input_mode,
               task_row.reminder_enabled,
               task_row.reminder_offset_minutes,
               task_row.repeat_frequency,
               task_row.repeat_interval,
               task_row.repeat_end_type,
               task_row.repeat_end_date,
               task_row.repeat_end_count,
               task_row.recurrence_series_id,
               task_row.recurrence_sequence,
               task_row.recurrence_anchor_date,
               task_row.recurrence_next_task_id,
               task_row.recurrence_materialized
           ) is distinct from row(
               v_task.project_id,
               v_task.title,
               v_task.notes,
               v_task.estimate_minutes,
               v_task.priority,
               v_next_due_at,
               v_next_date,
               v_task.planned_start_time,
               v_task.planned_end_time,
               v_task.planned_end_day_offset,
               v_task.schedule_input_mode,
               v_task.reminder_enabled,
               v_task.reminder_offset_minutes,
               v_task.repeat_frequency,
               v_task.repeat_interval,
               v_task.repeat_end_type,
               v_task.repeat_end_date,
               v_task.repeat_end_count,
               v_task.recurrence_series_id,
               v_task.recurrence_sequence + 1,
               v_task.recurrence_anchor_date,
               null::uuid,
               true
           );
    else
        v_successor_id := extensions.gen_random_uuid();
        insert into public.tasks(
            id,
            user_id,
            project_id,
            title,
            notes,
            estimate_minutes,
            priority,
            due_at,
            scheduled_date,
            planned_start_time,
            planned_end_time,
            planned_end_day_offset,
            schedule_input_mode,
            reminder_enabled,
            reminder_offset_minutes,
            repeat_frequency,
            repeat_interval,
            repeat_end_type,
            repeat_end_date,
            repeat_end_count,
            recurrence_series_id,
            recurrence_sequence,
            recurrence_anchor_date,
            recurrence_materialized
        )
        values (
            v_successor_id,
            p_user,
            v_task.project_id,
            v_task.title,
            v_task.notes,
            v_task.estimate_minutes,
            v_task.priority,
            v_next_due_at,
            v_next_date,
            v_task.planned_start_time,
            v_task.planned_end_time,
            v_task.planned_end_day_offset,
            v_task.schedule_input_mode,
            v_task.reminder_enabled,
            v_task.reminder_offset_minutes,
            v_task.repeat_frequency,
            v_task.repeat_interval,
            v_task.repeat_end_type,
            v_task.repeat_end_date,
            v_task.repeat_end_count,
            v_task.recurrence_series_id,
            v_task.recurrence_sequence + 1,
            v_task.recurrence_anchor_date,
            true
        );
    end if;

    if v_task.recurrence_next_task_id is distinct from v_successor_id then
        update public.tasks as task_row
           set recurrence_next_task_id = v_successor_id
         where task_row.id = v_task.id
           and task_row.user_id = p_user;
    end if;
    return v_successor_id;
end;
$$;

alter function public.api_create_task(jsonb, text)
    rename to _molip_api_create_task_before_overnight;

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
    v_inner_payload jsonb;
    v_key text := key;
    v_hash bytea;
    v_existing record;
    v_response jsonb;
    v_id uuid;
    v_mode text := 'end_time';
    v_start_time time without time zone;
    v_end_time time without time zone;
    v_end_timestamp timestamp without time zone;
    v_duration integer;
    v_end_day_offset smallint := 0;
    v_requested_offset smallint;
    v_has_timing boolean := false;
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

    v_hash := public._molip_request_hash('api_create_task', v_payload);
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
           or v_existing.path <> 'api_create_task'
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
    end if;

    if v_payload ? 'end_day_offset' then
        if jsonb_typeof(v_payload -> 'end_day_offset') <> 'number'
           or (v_payload ->> 'end_day_offset') !~ '^[01]$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: end_day_offset must be 0 or 1';
        end if;
        v_requested_offset := (v_payload ->> 'end_day_offset')::smallint;
    end if;

    if v_payload ? 'schedule_input_mode' then
        if jsonb_typeof(v_payload -> 'schedule_input_mode') <> 'string'
           or (v_payload ->> 'schedule_input_mode') not in (
               'end_time', 'duration'
           )
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: schedule_input_mode must be end_time or duration';
        end if;
        v_mode := v_payload ->> 'schedule_input_mode';
    elsif v_payload ? 'duration_minutes' then
        v_mode := 'duration';
    end if;

    if v_payload ? 'start_time'
       and jsonb_typeof(v_payload -> 'start_time') <> 'null'
    then
        if jsonb_typeof(v_payload -> 'start_time') <> 'string'
           or (v_payload ->> 'start_time') !~
              '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: start_time must use HH:MM or null';
        end if;
        v_start_time := (v_payload ->> 'start_time')::time;
        v_has_timing := true;
    end if;

    if v_has_timing and v_mode = 'duration' then
        if not (v_payload ? 'duration_minutes')
           or jsonb_typeof(v_payload -> 'duration_minutes') <> 'number'
           or (v_payload ->> 'duration_minutes') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: duration_minutes is required in duration mode';
        end if;
        begin
            v_duration := (v_payload ->> 'duration_minutes')::integer;
        exception when numeric_value_out_of_range then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: duration_minutes is out of range';
        end;
        if v_duration not between 1 and 1439 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: duration_minutes must be between 1 and 1439';
        end if;
        v_end_timestamp := date '2000-01-01'
            + v_start_time
            + make_interval(mins => v_duration);
        v_end_time := v_end_timestamp::time;
        v_end_day_offset := case
            when v_end_timestamp::date > date '2000-01-01' then 1
            else 0
        end;
    elsif v_has_timing then
        if not (v_payload ? 'end_time')
           or jsonb_typeof(v_payload -> 'end_time') <> 'string'
           or (v_payload ->> 'end_time') !~
              '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: end_time is required in end_time mode';
        end if;
        v_end_time := (v_payload ->> 'end_time')::time;
        if v_end_time = v_start_time then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: start_time and end_time cannot be equal';
        end if;
        v_end_day_offset := case
            when v_end_time < v_start_time then 1
            else 0
        end;
    elsif v_requested_offset is not null and v_requested_offset <> 0 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: end_day_offset must be 0 without a time range';
    end if;

    if v_requested_offset is not null
       and v_requested_offset <> v_end_day_offset
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: end_day_offset does not match the time range';
    end if;

    v_inner_payload := v_payload - 'end_day_offset';
    if v_has_timing and v_end_day_offset = 1 then
        -- The previous RPC validates same-day ranges. Give it a temporary
        -- valid pair, then atomically install the canonical overnight range.
        v_inner_payload := (
            v_inner_payload
            - array[
                'start_time',
                'end_time',
                'schedule_input_mode',
                'duration_minutes'
            ]::text[]
        ) || jsonb_build_object(
            'start_time', '00:00',
            'end_time', '00:01',
            'schedule_input_mode', 'end_time'
        );
    end if;

    v_response := public._molip_api_create_task_before_overnight(
        v_inner_payload,
        v_key
    );
    v_id := (v_response ->> 'id')::uuid;

    if v_has_timing and v_end_day_offset = 1 then
        update public.tasks as task_row
           set planned_start_time = v_start_time,
               planned_end_time = v_end_time,
               planned_end_day_offset = 1,
               schedule_input_mode = v_mode
         where task_row.id = v_id
           and task_row.user_id = v_user;
    end if;

    perform public._molip_sync_task_successor(v_user, v_id);
    v_response := public._molip_task_json(
        v_user,
        v_id,
        clock_timestamp()
    );
    update public.idempotency_keys as item
       set request_hash = v_hash,
           response_body = v_response
     where item.user_id = v_user
       and item.key = v_key;
    return v_response;
end;
$$;

alter function public.api_update_task(uuid, jsonb, bigint, text)
    rename to _molip_api_update_task_before_overnight;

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
    v_task_id uuid := task_id;
    v_patch jsonb := patch;
    v_inner_patch jsonb;
    v_key text := key;
    v_hash bytea;
    v_existing record;
    v_task public.tasks%rowtype;
    v_successor public.tasks%rowtype;
    v_preferred_successor uuid;
    v_structural_recurrence_edit boolean := false;
    v_safe_successor boolean := false;
    v_internal_base bigint;
    v_response jsonb;
    v_mode text;
    v_start_time time without time zone;
    v_end_time time without time zone;
    v_end_timestamp timestamp without time zone;
    v_duration integer;
    v_end_day_offset smallint;
    v_requested_offset smallint;
    v_original_estimate integer;
    v_requires_schedule_restore boolean := false;
begin
    if v_task_id is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: task_id is required';
    end if;
    if base_version is null or base_version < 1 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: base_version must be a positive integer';
    end if;
    if v_key is null or char_length(v_key) not between 8 and 200 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be between 8 and 200 characters';
    end if;
    if v_patch is null or jsonb_typeof(v_patch) <> 'object' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: patch must be a JSON object';
    end if;

    v_hash := public._molip_request_hash(
        'api_update_task',
        jsonb_build_object(
            'task_id', v_task_id,
            'patch', v_patch,
            'base_version', base_version
        )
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
        if v_existing.method <> 'PATCH'
           or v_existing.path <> 'api_update_task'
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
    end if;

    select task_row.*
      into v_task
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
    if v_task.version <> base_version then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONFLICT: Task version is stale';
    end if;

    v_original_estimate := v_task.estimate_minutes;
    v_mode := v_task.schedule_input_mode;
    v_start_time := v_task.planned_start_time;
    v_end_time := v_task.planned_end_time;
    v_duration := v_task.duration_minutes;
    v_end_day_offset := v_task.planned_end_day_offset;

    if v_patch ? 'end_day_offset' then
        if jsonb_typeof(v_patch -> 'end_day_offset') <> 'number'
           or (v_patch ->> 'end_day_offset') !~ '^[01]$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: end_day_offset must be 0 or 1';
        end if;
        v_requested_offset := (v_patch ->> 'end_day_offset')::smallint;
    end if;

    if v_patch ? 'schedule_input_mode' then
        if jsonb_typeof(v_patch -> 'schedule_input_mode') <> 'string'
           or (v_patch ->> 'schedule_input_mode') not in (
               'end_time', 'duration'
           )
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: schedule_input_mode must be end_time or duration';
        end if;
        v_mode := v_patch ->> 'schedule_input_mode';
    elsif v_patch ? 'duration_minutes' then
        v_mode := 'duration';
    elsif v_patch ? 'end_time' then
        v_mode := 'end_time';
    end if;

    if v_patch ? 'start_time' then
        if jsonb_typeof(v_patch -> 'start_time') = 'null' then
            v_start_time := null;
            v_end_time := null;
            v_duration := null;
            v_end_day_offset := 0;
        elsif jsonb_typeof(v_patch -> 'start_time') <> 'string'
           or (v_patch ->> 'start_time') !~
              '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: start_time must use HH:MM or null';
        else
            v_start_time := (v_patch ->> 'start_time')::time;
        end if;
    end if;

    if v_patch ? 'end_time' then
        if jsonb_typeof(v_patch -> 'end_time') = 'null' then
            v_end_time := null;
        elsif jsonb_typeof(v_patch -> 'end_time') <> 'string'
           or (v_patch ->> 'end_time') !~
              '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: end_time must use HH:MM or null';
        else
            v_end_time := (v_patch ->> 'end_time')::time;
        end if;
    end if;

    if v_patch ? 'duration_minutes' then
        if jsonb_typeof(v_patch -> 'duration_minutes') = 'null' then
            v_duration := null;
        elsif jsonb_typeof(v_patch -> 'duration_minutes') <> 'number'
           or (v_patch ->> 'duration_minutes') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: duration_minutes must be an integer or null';
        else
            begin
                v_duration := (v_patch ->> 'duration_minutes')::integer;
            exception when numeric_value_out_of_range then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: duration_minutes is out of range';
            end;
            if v_duration not between 1 and 1439 then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: duration_minutes must be between 1 and 1439';
            end if;
        end if;
    end if;

    if v_start_time is null then
        v_end_time := null;
        v_duration := null;
        v_end_day_offset := 0;
    elsif v_mode = 'duration' then
        if v_duration is null then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: duration_minutes is required in duration mode';
        end if;
        v_end_timestamp := date '2000-01-01'
            + v_start_time
            + make_interval(mins => v_duration);
        v_end_time := v_end_timestamp::time;
        v_end_day_offset := case
            when v_end_timestamp::date > date '2000-01-01' then 1
            else 0
        end;
    elsif v_end_time is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: end_time is required in end_time mode';
    elsif v_end_time = v_start_time then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: start_time and end_time cannot be equal';
    else
        v_end_day_offset := case
            when v_end_time < v_start_time then 1
            else 0
        end;
        v_duration := (
            extract(epoch from (
                (
                    v_end_time - v_start_time
                ) + make_interval(days => v_end_day_offset)
            )) / 60
        )::integer;
    end if;

    if v_requested_offset is not null
       and v_requested_offset <> v_end_day_offset
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: end_day_offset does not match the time range';
    end if;
    v_requires_schedule_restore :=
        v_task.planned_end_day_offset = 1
        or v_end_day_offset = 1;

    v_structural_recurrence_edit := v_patch ?| array[
        'scheduled_date',
        'repeat_frequency',
        'repeat_interval',
        'repeat_end_type',
        'repeat_end_date',
        'repeat_end_count'
    ];
    if v_structural_recurrence_edit
       and v_task.recurrence_next_task_id is not null
    then
        select task_row.*
          into v_successor
          from public.tasks as task_row
         where task_row.id = v_task.recurrence_next_task_id
           and task_row.user_id = v_user
         for update;
        v_safe_successor := found
            and v_successor.deleted_at is null
            and v_successor.completed_at is null
            and v_successor.recurrence_materialized
            and v_successor.recurrence_next_task_id is null
            and not exists (
                select 1
                  from public.timers as timer
                 where timer.user_id = v_user
                   and timer.task_id = v_successor.id
            );
        if not v_safe_successor then
            raise exception using
                errcode = 'P0001',
                message = 'MOLIP_CONFLICT: A future occurrence was edited; recurrence settings require an explicit series scope';
        end if;
        v_preferred_successor := v_successor.id;
    end if;

    v_internal_base := base_version;
    if v_task.planned_end_day_offset = 1
       or v_preferred_successor is not null
    then
        update public.tasks as task_row
           set planned_start_time = case
                   when v_task.planned_end_day_offset = 1
                       then time '00:00'
                   else task_row.planned_start_time
               end,
               planned_end_time = case
                   when v_task.planned_end_day_offset = 1
                       then time '00:01'
                   else task_row.planned_end_time
               end,
               planned_end_day_offset = case
                   when v_task.planned_end_day_offset = 1 then 0
                   else task_row.planned_end_day_offset
               end,
               recurrence_next_task_id = case
                   when v_preferred_successor is not null then null
                   else task_row.recurrence_next_task_id
               end
         where task_row.id = v_task_id
           and task_row.user_id = v_user
        returning task_row.version into v_internal_base;
    end if;

    v_inner_patch := v_patch - 'end_day_offset';
    if v_start_time is not null and v_end_day_offset = 1 then
        v_inner_patch := (
            v_inner_patch
            - array[
                'start_time',
                'end_time',
                'schedule_input_mode',
                'duration_minutes'
            ]::text[]
        ) || jsonb_build_object(
            'start_time', '00:00',
            'end_time', '00:01',
            'schedule_input_mode', 'end_time'
        );
    elsif v_inner_patch = '{}'::jsonb then
        -- An offset-only PATCH is a canonicalization/no-op request. Feed the
        -- previous implementation one stable field so its non-empty patch
        -- invariant and idempotency machinery still apply.
        v_inner_patch := jsonb_build_object(
            'schedule_input_mode',
            v_mode
        );
    end if;

    v_response := public._molip_api_update_task_before_overnight(
        v_task_id,
        v_inner_patch,
        v_internal_base,
        v_key
    );

    if v_requires_schedule_restore or v_task.recurrence_materialized then
        update public.tasks as task_row
           set planned_start_time = case
                   when v_requires_schedule_restore then v_start_time
                   else task_row.planned_start_time
               end,
               planned_end_time = case
                   when v_requires_schedule_restore then v_end_time
                   else task_row.planned_end_time
               end,
               planned_end_day_offset = case
                   when v_requires_schedule_restore then v_end_day_offset
                   else task_row.planned_end_day_offset
               end,
               schedule_input_mode = case
                   when v_requires_schedule_restore then v_mode
                   else task_row.schedule_input_mode
               end,
               estimate_minutes = case
                   when v_requires_schedule_restore
                        and v_start_time is null
                        and not (v_patch ? 'estimate_minutes')
                       then v_original_estimate
                   else task_row.estimate_minutes
               end,
               recurrence_materialized = false
         where task_row.id = v_task_id
           and task_row.user_id = v_user;
    end if;

    perform public._molip_sync_task_successor(
        v_user,
        v_task_id,
        v_preferred_successor
    );
    v_response := public._molip_task_json(
        v_user,
        v_task_id,
        clock_timestamp()
    );
    update public.idempotency_keys as item
       set request_hash = v_hash,
           response_body = v_response
     where item.user_id = v_user
       and item.key = v_key;
    return v_response;
end;
$$;

alter function public.api_set_task_completion(
    uuid,
    boolean,
    bigint,
    text
) rename to _molip_api_set_task_completion_before_lookahead;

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
    v_next_id uuid;
begin
    perform pg_catalog.set_config(
        'molip.timer_write_protocol',
        'revisioned-v2',
        true
    );
    v_response :=
        public._molip_api_set_task_completion_before_lookahead(
            task_id,
            completed,
            base_version,
            key
        );

    if completed and v_response ->> 'completed_at' is not null then
        begin
            v_next_id := nullif(
                v_response ->> 'next_occurrence_id',
                ''
            )::uuid;
        exception when invalid_text_representation then
            v_next_id := null;
        end;
        if v_next_id is not null then
            -- The prior preview is now the active occurrence. A fresh preview
            -- is maintained one step beyond it.
            update public.tasks as task_row
               set recurrence_materialized = false
             where task_row.id = v_next_id
               and task_row.user_id = v_user
               and task_row.recurrence_materialized;
            perform public._molip_sync_task_successor(
                v_user,
                v_next_id
            );
        end if;
    end if;

    return public._molip_task_json(
        v_user,
        task_id,
        clock_timestamp()
    );
end;
$$;

create or replace function public._molip_enrich_task_offsets(
    p_user uuid,
    p_tasks jsonb
)
returns jsonb
language sql
security definer
stable
set search_path = pg_catalog, public
as $$
    select coalesce(
        jsonb_agg(
            task_item.item || jsonb_build_object(
                'end_day_offset',
                coalesce(task_row.planned_end_day_offset, 0)
            )
            order by task_item.ordinality
        ),
        '[]'::jsonb
    )
    from jsonb_array_elements(coalesce(p_tasks, '[]'::jsonb))
        with ordinality as task_item(item, ordinality)
    left join public.tasks as task_row
      on task_row.id = (task_item.item ->> 'id')::uuid
     and task_row.user_id = p_user;
$$;

alter function public.api_list_tasks(jsonb)
    rename to _molip_api_list_tasks_before_overnight;

create or replace function public.api_list_tasks(
    filters jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_filters jsonb := coalesce(filters, '{}'::jsonb);
    v_response jsonb;
    v_tasks jsonb;
    v_carryovers jsonb;
    v_timezone text;
    v_today date;
    v_q text;
    v_project_id uuid;
    v_priority smallint;
    v_include_carryover boolean := false;
begin
    v_response := public._molip_api_list_tasks_before_overnight(v_filters);
    v_tasks := public._molip_enrich_task_offsets(
        v_user,
        v_response -> 'tasks'
    );

    v_include_carryover :=
        coalesce((v_filters ->> 'today')::boolean, false)
        and coalesce((v_filters ->> 'offset')::integer, 0) = 0
        and not (v_filters ? 'cursor')
        and coalesce((v_filters ->> 'completed')::boolean, false) = false
        and not (
            v_filters ?| array[
                'due_after',
                'due_before',
                'due_from',
                'due_to'
            ]
        );
    if v_include_carryover then
        select profile.timezone
          into v_timezone
          from public.profiles as profile
         where profile.id = v_user;
        v_today := (clock_timestamp() at time zone v_timezone)::date;
        v_q := nullif(btrim(v_filters ->> 'q'), '');
        if v_filters ? 'project_id'
           and jsonb_typeof(v_filters -> 'project_id') <> 'null'
        then
            v_project_id := (v_filters ->> 'project_id')::uuid;
        end if;
        if v_filters ? 'priority'
           and jsonb_typeof(v_filters -> 'priority') <> 'null'
        then
            v_priority := (v_filters ->> 'priority')::smallint;
        end if;

        select coalesce(
            jsonb_agg(
                public._molip_task_json(
                    v_user,
                    carryover.id,
                    clock_timestamp()
                )
                order by
                    carryover.planned_end_time,
                    carryover.created_at,
                    carryover.id
            ),
            '[]'::jsonb
        )
          into v_carryovers
          from public.tasks as carryover
         where carryover.user_id = v_user
           and carryover.deleted_at is null
           and carryover.completed_at is null
           and carryover.scheduled_date = v_today - 1
           and carryover.planned_end_day_offset = 1
           and (
               v_q is null
               or (
                   coalesce(carryover.title, '')
                   || ' '
                   || coalesce(carryover.notes, '')
               ) ilike '%' || v_q || '%'
           )
           and (
               v_project_id is null
               or carryover.project_id = v_project_id
           )
           and (
               v_priority is null
               or carryover.priority = v_priority
           )
           and not exists (
               select 1
                 from jsonb_array_elements(v_tasks) as existing(item)
                where existing.item ->> 'id' = carryover.id::text
           );
        v_tasks := v_carryovers || v_tasks;
    end if;

    return jsonb_set(v_response, '{tasks}', v_tasks, true);
end;
$$;

alter function public.api_tasks_for_date(date)
    rename to _molip_api_tasks_for_date_before_overnight;

create or replace function public.api_tasks_for_date(
    target_date date default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_response jsonb;
    v_tasks jsonb;
    v_carryovers jsonb;
    v_date date;
begin
    v_response :=
        public._molip_api_tasks_for_date_before_overnight(target_date);
    v_date := (v_response ->> 'date')::date;
    v_tasks := public._molip_enrich_task_offsets(
        v_user,
        v_response -> 'tasks'
    );

    select coalesce(
        jsonb_agg(
            public._molip_task_json(
                v_user,
                carryover.id,
                clock_timestamp()
            )
            order by
                carryover.planned_end_time,
                carryover.created_at,
                carryover.id
        ),
        '[]'::jsonb
    )
      into v_carryovers
      from public.tasks as carryover
     where carryover.user_id = v_user
       and carryover.deleted_at is null
       and carryover.completed_at is null
       and carryover.scheduled_date = v_date - 1
       and carryover.planned_end_day_offset = 1
       and not exists (
           select 1
             from jsonb_array_elements(v_tasks) as existing(item)
            where existing.item ->> 'id' = carryover.id::text
       );

    return jsonb_set(
        v_response,
        '{tasks}',
        v_carryovers || v_tasks,
        true
    );
end;
$$;

revoke update(planned_end_day_offset, recurrence_materialized)
    on public.tasks from authenticated;

revoke all on function public._molip_next_recurrence_date(public.tasks)
    from public, anon, authenticated;
revoke all on function public._molip_sync_task_successor(uuid, uuid, uuid)
    from public, anon, authenticated;
revoke all on function public._molip_enrich_task_offsets(uuid, jsonb)
    from public, anon, authenticated;
revoke all on function public._molip_api_create_task_before_overnight(
    jsonb,
    text
) from public, anon, authenticated;
revoke all on function public._molip_api_update_task_before_overnight(
    uuid,
    jsonb,
    bigint,
    text
) from public, anon, authenticated;
revoke all on function public._molip_api_set_task_completion_before_lookahead(
    uuid,
    boolean,
    bigint,
    text
) from public, anon, authenticated;
revoke all on function public._molip_api_list_tasks_before_overnight(jsonb)
    from public, anon, authenticated;
revoke all on function public._molip_api_tasks_for_date_before_overnight(date)
    from public, anon, authenticated;

revoke all on function public.api_create_task(jsonb, text)
    from public, anon;
revoke all on function public.api_update_task(uuid, jsonb, bigint, text)
    from public, anon;
revoke all on function public.api_set_task_completion(
    uuid,
    boolean,
    bigint,
    text
) from public, anon;
revoke all on function public.api_list_tasks(jsonb)
    from public, anon;
revoke all on function public.api_tasks_for_date(date)
    from public, anon;

grant execute on function public.api_create_task(jsonb, text)
    to authenticated;
grant execute on function public.api_update_task(uuid, jsonb, bigint, text)
    to authenticated;
grant execute on function public.api_set_task_completion(
    uuid,
    boolean,
    bigint,
    text
) to authenticated;
grant execute on function public.api_list_tasks(jsonb)
    to authenticated;
grant execute on function public.api_tasks_for_date(date)
    to authenticated;

comment on column public.tasks.planned_end_day_offset is
    '0 when planned_end_time is on scheduled_date; 1 when it is on the following civil date.';
comment on column public.tasks.recurrence_materialized is
    'True only for an untouched system-generated one-successor recurrence preview.';
