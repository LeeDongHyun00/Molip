-- Versioned task mutations, bounded pagination, and set-based task hydration.
--
-- Task writes are routed through SECURITY DEFININER RPCs so callers cannot
-- bypass optimistic-concurrency checks. Task list hydration aggregates timers
-- once per selected page rather than running one correlated aggregate per row.

create extension if not exists pg_trgm with schema extensions;

alter table public.tasks
    add column schedule_input_mode text not null default 'end_time',
    add column duration_minutes integer generated always as (
        case
            when planned_start_time is null then null
            else (
                extract(epoch from (
                    planned_end_time - planned_start_time
                )) / 60
            )::integer
        end
    ) stored,
    add column reminder_enabled boolean not null default false,
    add column reminder_offset_minutes integer,
    add column repeat_frequency text not null default 'none',
    add column repeat_interval integer not null default 1,
    add column repeat_end_type text not null default 'never',
    add column repeat_end_date date,
    add column repeat_end_count integer,
    add column recurrence_series_id uuid,
    add column recurrence_sequence integer not null default 1,
    add column recurrence_anchor_date date,
    add column recurrence_next_task_id uuid,
    add column version bigint not null default 1,
    add constraint tasks_schedule_input_mode_check check (
        schedule_input_mode in ('end_time', 'duration')
    ),
    add constraint tasks_reminder_check check (
        (
            not reminder_enabled
            and reminder_offset_minutes is null
        )
        or (
            reminder_enabled
            and reminder_offset_minutes between 0 and 525600
            and scheduled_date is not null
            and planned_start_time is not null
        )
    ),
    add constraint tasks_repeat_frequency_check check (
        repeat_frequency in ('none', 'daily', 'weekly', 'monthly', 'yearly')
    ),
    add constraint tasks_repeat_interval_check check (
        repeat_interval between 1 and 365
    ),
    add constraint tasks_repeat_end_type_check check (
        repeat_end_type in ('never', 'date', 'count')
    ),
    add constraint tasks_repeat_shape_check check (
        (
            repeat_frequency = 'none'
            and repeat_interval = 1
            and repeat_end_type = 'never'
            and repeat_end_date is null
            and repeat_end_count is null
        )
        or (
            repeat_frequency <> 'none'
            and scheduled_date is not null
            and (
                (
                    repeat_end_type = 'never'
                    and repeat_end_date is null
                    and repeat_end_count is null
                )
                or (
                    repeat_end_type = 'date'
                    and repeat_end_date is not null
                    and repeat_end_date >= scheduled_date
                    and repeat_end_count is null
                )
                or (
                    repeat_end_type = 'count'
                    and repeat_end_date is null
                    and repeat_end_count between 1 and 10000
                )
            )
        )
    ),
    add constraint tasks_recurrence_identity_check check (
        (
            repeat_frequency = 'none'
            and recurrence_series_id is null
            and recurrence_sequence = 1
            and recurrence_anchor_date is null
        )
        or (
            repeat_frequency <> 'none'
            and recurrence_series_id is not null
            and recurrence_sequence >= 1
            and recurrence_anchor_date is not null
        )
    ),
    add constraint tasks_recurrence_next_owner_fk foreign key (
        recurrence_next_task_id,
        user_id
    ) references public.tasks(id, user_id),
    add constraint tasks_version_positive check (version > 0);

create unique index tasks_recurrence_sequence_idx
    on public.tasks(user_id, recurrence_series_id, recurrence_sequence)
    where recurrence_series_id is not null;

drop trigger if exists molip_tasks_touch_updated_at on public.tasks;

create or replace function public._molip_touch_task_version()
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

create trigger molip_tasks_touch_version
before update on public.tasks
for each row execute function public._molip_touch_task_version();

create or replace function public._molip_guard_timer_task_state()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    if new.status in ('running', 'paused')
       and not exists (
           select 1
             from public.tasks as task_row
            where task_row.id = new.task_id
              and task_row.user_id = new.user_id
              and task_row.deleted_at is null
              and task_row.completed_at is null
       )
    then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONFLICT: Completed or deleted tasks cannot run a timer';
    end if;
    return new;
end;
$$;

create trigger molip_timers_guard_task_state
before insert or update of status, task_id on public.timers
for each row execute function public._molip_guard_timer_task_state();

do $$
declare
    v_timer public.timers%rowtype;
    v_now timestamptz;
    v_segment_end timestamptz;
    v_elapsed_milliseconds bigint;
begin
    for v_timer in
        select timer.*
          from public.timers as timer
          join public.tasks as task_row
            on task_row.id = timer.task_id
           and task_row.user_id = timer.user_id
         where timer.status in ('running', 'paused')
           and (
               task_row.completed_at is not null
               or task_row.deleted_at is not null
           )
         for update of timer
    loop
        v_now := clock_timestamp();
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
                v_timer.user_id,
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
           and timer.user_id = v_timer.user_id;
    end loop;
end;
$$;

drop index if exists public.tasks_search_idx;
create index tasks_search_trgm_idx
    on public.tasks using gin (
        (
            coalesce(title, '') || ' ' || coalesce(notes, '')
        ) extensions.gin_trgm_ops
    )
    where deleted_at is null;

create index tasks_user_created_cursor_idx
    on public.tasks(user_id, created_at desc, id desc)
    where deleted_at is null;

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

alter function public.api_create_task(jsonb, text)
    rename to _molip_create_task_legacy;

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
    v_core_payload jsonb;
    v_key text := key;
    v_hash bytea;
    v_existing record;
    v_response jsonb;
    v_id uuid;
    v_schedule_input_mode text := 'end_time';
    v_start_time time without time zone;
    v_end_time time without time zone;
    v_duration_minutes integer;
    v_scheduled_date date;
    v_reminder_enabled boolean := false;
    v_reminder_offset_minutes integer;
    v_repeat_frequency text := 'none';
    v_repeat_interval integer := 1;
    v_repeat_end_type text := 'never';
    v_repeat_end_date date;
    v_repeat_end_count integer;
    v_needs_metadata_update boolean := false;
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
        'due_at', 'scheduled_date', 'start_time', 'end_time',
        'schedule_input_mode', 'duration_minutes',
        'reminder_enabled', 'reminder_offset_minutes',
        'repeat_frequency', 'repeat_interval', 'repeat_end_type',
        'repeat_end_date', 'repeat_end_count'
    ]::text[]) <> '{}'::jsonb then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: payload contains unsupported fields';
    end if;

    v_hash := public._molip_request_hash('api_create_task', v_payload);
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
           or v_existing.path <> 'api_create_task'
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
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
        v_schedule_input_mode := v_payload ->> 'schedule_input_mode';
    elsif v_payload ? 'duration_minutes' then
        v_schedule_input_mode := 'duration';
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
    end if;

    if v_payload ? 'duration_minutes'
       and jsonb_typeof(v_payload -> 'duration_minutes') <> 'null'
    then
        if jsonb_typeof(v_payload -> 'duration_minutes') <> 'number'
           or (v_payload ->> 'duration_minutes') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: duration_minutes must be an integer or null';
        end if;
        begin
            v_duration_minutes :=
                (v_payload ->> 'duration_minutes')::integer;
        exception when numeric_value_out_of_range then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: duration_minutes is out of range';
        end;
        if v_duration_minutes not between 1 and 1439 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: duration_minutes must be between 1 and 1439';
        end if;
    end if;

    v_core_payload := v_payload - array[
        'schedule_input_mode', 'duration_minutes',
        'reminder_enabled', 'reminder_offset_minutes',
        'repeat_frequency', 'repeat_interval', 'repeat_end_type',
        'repeat_end_date', 'repeat_end_count'
    ]::text[];

    if v_schedule_input_mode = 'duration' and v_start_time is not null then
        if v_duration_minutes is null then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: duration_minutes is required in duration mode';
        end if;
        v_end_time := v_start_time
            + make_interval(mins => v_duration_minutes);
        if v_end_time <= v_start_time then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: duration must end on the scheduled date';
        end if;
        v_core_payload := v_core_payload || jsonb_build_object(
            'start_time', to_char(
                date '2000-01-01' + v_start_time,
                'HH24:MI'
            ),
            'end_time', to_char(
                date '2000-01-01' + v_end_time,
                'HH24:MI'
            )
        );
    elsif v_schedule_input_mode = 'duration'
       and v_duration_minutes is not null
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: duration_minutes requires start_time';
    end if;

    if v_payload ? 'scheduled_date'
       and jsonb_typeof(v_payload -> 'scheduled_date') <> 'null'
    then
        if jsonb_typeof(v_payload -> 'scheduled_date') <> 'string'
           or (v_payload ->> 'scheduled_date') !~
              '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: scheduled_date must use YYYY-MM-DD or null';
        end if;
        begin
            v_scheduled_date := (v_payload ->> 'scheduled_date')::date;
            if not isfinite(v_scheduled_date) then
                raise datetime_field_overflow;
            end if;
        exception when invalid_datetime_format or datetime_field_overflow then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: scheduled_date must use YYYY-MM-DD or null';
        end;
    end if;

    if v_payload ? 'reminder_enabled' then
        if jsonb_typeof(v_payload -> 'reminder_enabled') <> 'boolean' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: reminder_enabled must be boolean';
        end if;
        v_reminder_enabled :=
            (v_payload ->> 'reminder_enabled')::boolean;
    end if;
    if v_payload ? 'reminder_offset_minutes'
       and jsonb_typeof(v_payload -> 'reminder_offset_minutes') <> 'null'
    then
        if jsonb_typeof(v_payload -> 'reminder_offset_minutes') <> 'number'
           or (v_payload ->> 'reminder_offset_minutes') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: reminder_offset_minutes must be an integer or null';
        end if;
        begin
            v_reminder_offset_minutes :=
                (v_payload ->> 'reminder_offset_minutes')::integer;
        exception when numeric_value_out_of_range then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: reminder_offset_minutes is out of range';
        end;
        if v_reminder_offset_minutes not between 0 and 525600 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: reminder_offset_minutes must be between 0 and 525600';
        end if;
    end if;
    if v_reminder_enabled then
        v_reminder_offset_minutes :=
            coalesce(v_reminder_offset_minutes, 0);
        if v_scheduled_date is null or v_start_time is null then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: reminders require a scheduled date and start time';
        end if;
    else
        v_reminder_offset_minutes := null;
    end if;

    if v_payload ? 'repeat_frequency' then
        if jsonb_typeof(v_payload -> 'repeat_frequency') <> 'string'
           or (v_payload ->> 'repeat_frequency') not in (
               'none', 'daily', 'weekly', 'monthly', 'yearly'
           )
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_frequency is invalid';
        end if;
        v_repeat_frequency := v_payload ->> 'repeat_frequency';
    end if;
    if v_payload ? 'repeat_interval' then
        if jsonb_typeof(v_payload -> 'repeat_interval') <> 'number'
           or (v_payload ->> 'repeat_interval') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_interval must be an integer';
        end if;
        begin
            v_repeat_interval := (v_payload ->> 'repeat_interval')::integer;
        exception when numeric_value_out_of_range then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_interval is out of range';
        end;
        if v_repeat_interval not between 1 and 365 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_interval must be between 1 and 365';
        end if;
    end if;
    if v_payload ? 'repeat_end_type' then
        if jsonb_typeof(v_payload -> 'repeat_end_type') <> 'string'
           or (v_payload ->> 'repeat_end_type') not in (
               'never', 'date', 'count'
           )
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_end_type is invalid';
        end if;
        v_repeat_end_type := v_payload ->> 'repeat_end_type';
    end if;
    if v_payload ? 'repeat_end_date'
       and jsonb_typeof(v_payload -> 'repeat_end_date') <> 'null'
    then
        if jsonb_typeof(v_payload -> 'repeat_end_date') <> 'string'
           or (v_payload ->> 'repeat_end_date') !~
              '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_end_date must use YYYY-MM-DD or null';
        end if;
        begin
            v_repeat_end_date := (v_payload ->> 'repeat_end_date')::date;
            if not isfinite(v_repeat_end_date) then
                raise datetime_field_overflow;
            end if;
        exception when invalid_datetime_format or datetime_field_overflow then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_end_date must use YYYY-MM-DD or null';
        end;
    end if;
    if v_payload ? 'repeat_end_count'
       and jsonb_typeof(v_payload -> 'repeat_end_count') <> 'null'
    then
        if jsonb_typeof(v_payload -> 'repeat_end_count') <> 'number'
           or (v_payload ->> 'repeat_end_count') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_end_count must be an integer or null';
        end if;
        begin
            v_repeat_end_count :=
                (v_payload ->> 'repeat_end_count')::integer;
        exception when numeric_value_out_of_range then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_end_count is out of range';
        end;
    end if;

    if v_repeat_frequency = 'none' then
        v_repeat_interval := 1;
        v_repeat_end_type := 'never';
        v_repeat_end_date := null;
        v_repeat_end_count := null;
    else
        if v_scheduled_date is null then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeating tasks require a scheduled date';
        end if;
        if v_repeat_end_type = 'never' then
            v_repeat_end_date := null;
            v_repeat_end_count := null;
        elsif v_repeat_end_type = 'date' then
            if v_repeat_end_date is null
               or v_repeat_end_date < v_scheduled_date
            then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: repeat_end_date must be on or after scheduled_date';
            end if;
            v_repeat_end_count := null;
        else
            if v_repeat_end_count is null
               or v_repeat_end_count not between 1 and 10000
            then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: repeat_end_count must be between 1 and 10000';
            end if;
            v_repeat_end_date := null;
        end if;
    end if;

    v_response := public._molip_create_task_legacy(v_core_payload, v_key);
    v_id := (v_response ->> 'id')::uuid;
    v_needs_metadata_update := v_schedule_input_mode <> 'end_time'
        or v_reminder_enabled
        or v_repeat_frequency <> 'none';

    if v_needs_metadata_update then
        update public.tasks as task_row
           set schedule_input_mode = v_schedule_input_mode,
               reminder_enabled = v_reminder_enabled,
               reminder_offset_minutes = v_reminder_offset_minutes,
               repeat_frequency = v_repeat_frequency,
               repeat_interval = v_repeat_interval,
               repeat_end_type = v_repeat_end_type,
               repeat_end_date = v_repeat_end_date,
               repeat_end_count = v_repeat_end_count,
               recurrence_series_id = case
                   when v_repeat_frequency = 'none' then null
                   else v_id
               end,
               recurrence_sequence = 1,
               recurrence_anchor_date = case
                   when v_repeat_frequency = 'none' then null
                   else v_scheduled_date
               end
         where task_row.id = v_id
           and task_row.user_id = v_user;
        v_response := public._molip_task_json(
            v_user,
            v_id,
            clock_timestamp()
        );
    end if;

    update public.idempotency_keys as item
       set request_hash = v_hash,
           response_body = v_response
     where item.user_id = v_user
       and item.key = v_key;
    return v_response;
end;
$$;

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
    v_task public.tasks%rowtype;
    v_project_id uuid;
    v_title text;
    v_notes text;
    v_estimate integer;
    v_priority smallint;
    v_due_at timestamptz;
    v_scheduled_date date;
    v_start_time time without time zone;
    v_end_time time without time zone;
    v_schedule_input_mode text;
    v_duration_minutes integer;
    v_reminder_enabled boolean;
    v_reminder_offset_minutes integer;
    v_repeat_frequency text;
    v_repeat_interval integer;
    v_repeat_end_type text;
    v_repeat_end_date date;
    v_repeat_end_count integer;
    v_recurrence_series_id uuid;
    v_recurrence_sequence integer;
    v_recurrence_anchor_date date;
    v_key text := key;
    v_hash bytea;
    v_now timestamptz;
    v_response jsonb;
    v_existing record;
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
    if (v_patch - array[
        'project_id', 'title', 'notes', 'estimate_minutes', 'priority',
        'due_at', 'scheduled_date', 'start_time', 'end_time',
        'schedule_input_mode', 'duration_minutes',
        'reminder_enabled', 'reminder_offset_minutes',
        'repeat_frequency', 'repeat_interval', 'repeat_end_type',
        'repeat_end_date', 'repeat_end_count'
    ]::text[]) <> '{}'::jsonb then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: patch contains unsupported fields';
    end if;
    if v_patch = '{}'::jsonb then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: at least one task field is required';
    end if;

    v_hash := public._molip_request_hash(
        'api_update_task',
        jsonb_build_object(
            'task_id', v_task_id,
            'patch', v_patch,
            'base_version', base_version
        )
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

    v_project_id := v_task.project_id;
    v_title := v_task.title;
    v_notes := v_task.notes;
    v_estimate := v_task.estimate_minutes;
    v_priority := v_task.priority;
    v_due_at := v_task.due_at;
    v_scheduled_date := v_task.scheduled_date;
    v_start_time := v_task.planned_start_time;
    v_end_time := v_task.planned_end_time;
    v_schedule_input_mode := v_task.schedule_input_mode;
    v_duration_minutes := v_task.duration_minutes;
    v_reminder_enabled := v_task.reminder_enabled;
    v_reminder_offset_minutes := v_task.reminder_offset_minutes;
    v_repeat_frequency := v_task.repeat_frequency;
    v_repeat_interval := v_task.repeat_interval;
    v_repeat_end_type := v_task.repeat_end_type;
    v_repeat_end_date := v_task.repeat_end_date;
    v_repeat_end_count := v_task.repeat_end_count;
    v_recurrence_series_id := v_task.recurrence_series_id;
    v_recurrence_sequence := v_task.recurrence_sequence;
    v_recurrence_anchor_date := v_task.recurrence_anchor_date;

    if v_patch ? 'project_id' then
        if jsonb_typeof(v_patch -> 'project_id') = 'null' then
            v_project_id := null;
        elsif jsonb_typeof(v_patch -> 'project_id') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: project_id must be a UUID or null';
        else
            begin
                v_project_id := (v_patch ->> 'project_id')::uuid;
            exception when invalid_text_representation then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: project_id must be a UUID or null';
            end;
        end if;
    end if;

    if v_project_id is not null and (
        v_project_id is distinct from v_task.project_id
        or v_patch ? 'project_id'
    ) then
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

    if v_patch ? 'title' then
        if jsonb_typeof(v_patch -> 'title') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: title must be a string';
        end if;
        v_title := btrim(v_patch ->> 'title');
        if char_length(v_title) not between 1 and 300 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: title must be between 1 and 300 characters';
        end if;
    end if;

    if v_patch ? 'notes' then
        if jsonb_typeof(v_patch -> 'notes') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: notes must be a string';
        end if;
        v_notes := v_patch ->> 'notes';
        if char_length(v_notes) > 5000 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: notes must be at most 5000 characters';
        end if;
    end if;

    if v_patch ? 'estimate_minutes' then
        if jsonb_typeof(v_patch -> 'estimate_minutes') <> 'number'
           or (v_patch ->> 'estimate_minutes') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: estimate_minutes must be an integer';
        end if;
        begin
            v_estimate := (v_patch ->> 'estimate_minutes')::integer;
        exception when numeric_value_out_of_range then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: estimate_minutes is out of range';
        end;
        if v_estimate not between 0 and 10080 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: estimate_minutes must be between 0 and 10080';
        end if;
    end if;

    if v_patch ? 'priority' then
        if jsonb_typeof(v_patch -> 'priority') <> 'number'
           or (v_patch ->> 'priority') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: priority must be an integer';
        end if;
        begin
            v_priority := (v_patch ->> 'priority')::smallint;
        exception when numeric_value_out_of_range then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: priority is out of range';
        end;
        if v_priority not between 0 and 4 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: priority must be between 0 and 4';
        end if;
    end if;

    if v_patch ? 'due_at' then
        if jsonb_typeof(v_patch -> 'due_at') = 'null' then
            v_due_at := null;
        elsif jsonb_typeof(v_patch -> 'due_at') <> 'string'
           or (v_patch ->> 'due_at') !~
              '^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt]([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{1,9})?([Zz]|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: due_at must be RFC3339 or null';
        else
            begin
                v_due_at := (v_patch ->> 'due_at')::timestamptz;
            exception when invalid_datetime_format or datetime_field_overflow then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: due_at must be RFC3339 or null';
            end;
        end if;
    end if;

    if v_patch ? 'scheduled_date' then
        if jsonb_typeof(v_patch -> 'scheduled_date') = 'null' then
            v_scheduled_date := null;
        elsif jsonb_typeof(v_patch -> 'scheduled_date') <> 'string'
           or (v_patch ->> 'scheduled_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: scheduled_date must use YYYY-MM-DD or null';
        else
            begin
                v_scheduled_date := (v_patch ->> 'scheduled_date')::date;
                if not isfinite(v_scheduled_date) then
                    raise datetime_field_overflow;
                end if;
            exception when invalid_datetime_format or datetime_field_overflow then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: scheduled_date must use YYYY-MM-DD or null';
            end;
        end if;
    end if;

    if v_patch ? 'schedule_input_mode' then
        if jsonb_typeof(v_patch -> 'schedule_input_mode') <> 'string'
           or (v_patch ->> 'schedule_input_mode') not in ('end_time', 'duration')
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: schedule_input_mode must be end_time or duration';
        end if;
        v_schedule_input_mode := v_patch ->> 'schedule_input_mode';
    elsif v_patch ? 'duration_minutes' then
        v_schedule_input_mode := 'duration';
    elsif v_patch ? 'end_time' then
        v_schedule_input_mode := 'end_time';
    end if;

    if v_patch ? 'start_time' then
        if jsonb_typeof(v_patch -> 'start_time') = 'null' then
            v_start_time := null;
            v_end_time := null;
            v_duration_minutes := null;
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
            v_duration_minutes := null;
        elsif jsonb_typeof(v_patch -> 'duration_minutes') <> 'number'
           or (v_patch ->> 'duration_minutes') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: duration_minutes must be an integer or null';
        else
            begin
                v_duration_minutes :=
                    (v_patch ->> 'duration_minutes')::integer;
            exception when numeric_value_out_of_range then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: duration_minutes is out of range';
            end;
            if v_duration_minutes not between 1 and 1439 then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: duration_minutes must be between 1 and 1439';
            end if;
        end if;
    end if;

    if v_start_time is null then
        v_end_time := null;
        v_duration_minutes := null;
    elsif v_schedule_input_mode = 'duration' then
        if v_duration_minutes is null then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: duration_minutes is required in duration mode';
        end if;
        v_end_time := v_start_time
            + make_interval(mins => v_duration_minutes);
        if v_end_time <= v_start_time then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: duration must end on the scheduled date';
        end if;
    elsif v_end_time is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: end_time is required in end_time mode';
    elsif v_end_time <= v_start_time then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: end_time must be later than start_time';
    end if;

    if v_patch ? 'reminder_enabled' then
        if jsonb_typeof(v_patch -> 'reminder_enabled') <> 'boolean' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: reminder_enabled must be boolean';
        end if;
        v_reminder_enabled := (v_patch ->> 'reminder_enabled')::boolean;
    end if;
    if v_patch ? 'reminder_offset_minutes' then
        if jsonb_typeof(v_patch -> 'reminder_offset_minutes') = 'null' then
            v_reminder_offset_minutes := null;
        elsif jsonb_typeof(v_patch -> 'reminder_offset_minutes') <> 'number'
           or (v_patch ->> 'reminder_offset_minutes') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: reminder_offset_minutes must be an integer or null';
        else
            begin
                v_reminder_offset_minutes :=
                    (v_patch ->> 'reminder_offset_minutes')::integer;
            exception when numeric_value_out_of_range then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: reminder_offset_minutes is out of range';
            end;
            if v_reminder_offset_minutes not between 0 and 525600 then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: reminder_offset_minutes must be between 0 and 525600';
            end if;
        end if;
    end if;
    if v_reminder_enabled and v_reminder_offset_minutes is null then
        v_reminder_offset_minutes := 0;
    elsif not v_reminder_enabled then
        v_reminder_offset_minutes := null;
    end if;
    if v_reminder_enabled
       and (v_scheduled_date is null or v_start_time is null)
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: reminders require a scheduled date and start time';
    end if;

    if v_task.recurrence_next_task_id is not null
       and v_patch ?| array[
           'repeat_frequency', 'repeat_interval', 'repeat_end_type',
           'repeat_end_date', 'repeat_end_count'
       ]
    then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONFLICT: Recurrence settings cannot change after the next occurrence exists';
    end if;

    if v_patch ? 'repeat_frequency' then
        if jsonb_typeof(v_patch -> 'repeat_frequency') <> 'string'
           or (v_patch ->> 'repeat_frequency') not in (
               'none', 'daily', 'weekly', 'monthly', 'yearly'
           )
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_frequency is invalid';
        end if;
        v_repeat_frequency := v_patch ->> 'repeat_frequency';
    end if;
    if v_patch ? 'repeat_interval' then
        if jsonb_typeof(v_patch -> 'repeat_interval') <> 'number'
           or (v_patch ->> 'repeat_interval') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_interval must be an integer';
        end if;
        begin
            v_repeat_interval := (v_patch ->> 'repeat_interval')::integer;
        exception when numeric_value_out_of_range then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_interval is out of range';
        end;
        if v_repeat_interval not between 1 and 365 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_interval must be between 1 and 365';
        end if;
    end if;
    if v_patch ? 'repeat_end_type' then
        if jsonb_typeof(v_patch -> 'repeat_end_type') <> 'string'
           or (v_patch ->> 'repeat_end_type') not in ('never', 'date', 'count')
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_end_type is invalid';
        end if;
        v_repeat_end_type := v_patch ->> 'repeat_end_type';
    end if;
    if v_patch ? 'repeat_end_date' then
        if jsonb_typeof(v_patch -> 'repeat_end_date') = 'null' then
            v_repeat_end_date := null;
        elsif jsonb_typeof(v_patch -> 'repeat_end_date') <> 'string'
           or (v_patch ->> 'repeat_end_date') !~
              '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_end_date must use YYYY-MM-DD or null';
        else
            begin
                v_repeat_end_date := (v_patch ->> 'repeat_end_date')::date;
                if not isfinite(v_repeat_end_date) then
                    raise datetime_field_overflow;
                end if;
            exception when invalid_datetime_format or datetime_field_overflow then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: repeat_end_date must use YYYY-MM-DD or null';
            end;
        end if;
    end if;
    if v_patch ? 'repeat_end_count' then
        if jsonb_typeof(v_patch -> 'repeat_end_count') = 'null' then
            v_repeat_end_count := null;
        elsif jsonb_typeof(v_patch -> 'repeat_end_count') <> 'number'
           or (v_patch ->> 'repeat_end_count') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeat_end_count must be an integer or null';
        else
            begin
                v_repeat_end_count :=
                    (v_patch ->> 'repeat_end_count')::integer;
            exception when numeric_value_out_of_range then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: repeat_end_count is out of range';
            end;
        end if;
    end if;

    if v_repeat_frequency = 'none' then
        v_repeat_interval := 1;
        v_repeat_end_type := 'never';
        v_repeat_end_date := null;
        v_repeat_end_count := null;
        v_recurrence_series_id := null;
        v_recurrence_sequence := 1;
        v_recurrence_anchor_date := null;
    else
        if v_scheduled_date is null then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: repeating tasks require a scheduled date';
        end if;
        if v_recurrence_series_id is null then
            v_recurrence_series_id := v_task_id;
            v_recurrence_sequence := 1;
        end if;
        if v_recurrence_sequence = 1
           and v_task.recurrence_next_task_id is null
        then
            v_recurrence_anchor_date := v_scheduled_date;
        end if;
        if v_repeat_end_type = 'never' then
            v_repeat_end_date := null;
            v_repeat_end_count := null;
        elsif v_repeat_end_type = 'date' then
            v_repeat_end_count := null;
            if v_repeat_end_date is null
               or v_repeat_end_date < v_scheduled_date
            then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: repeat_end_date must be on or after scheduled_date';
            end if;
        else
            v_repeat_end_date := null;
            if v_repeat_end_count is null
               or v_repeat_end_count not between 1 and 10000
            then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: repeat_end_count must be between 1 and 10000';
            end if;
        end if;
    end if;

    update public.tasks as task_row
       set project_id = v_project_id,
           title = v_title,
           notes = v_notes,
           estimate_minutes = v_estimate,
           priority = v_priority,
           due_at = v_due_at,
           scheduled_date = v_scheduled_date,
           planned_start_time = v_start_time,
           planned_end_time = v_end_time,
           schedule_input_mode = v_schedule_input_mode,
           reminder_enabled = v_reminder_enabled,
           reminder_offset_minutes = v_reminder_offset_minutes,
           repeat_frequency = v_repeat_frequency,
           repeat_interval = v_repeat_interval,
           repeat_end_type = v_repeat_end_type,
           repeat_end_date = v_repeat_end_date,
           repeat_end_count = v_repeat_end_count,
           recurrence_series_id = v_recurrence_series_id,
           recurrence_sequence = v_recurrence_sequence,
           recurrence_anchor_date = v_recurrence_anchor_date
     where task_row.id = v_task_id
       and task_row.user_id = v_user;

    v_now := clock_timestamp();
    v_response := public._molip_task_json(v_user, v_task_id, v_now);
    insert into public.idempotency_keys(
        user_id, key, method, path, request_hash, status_code, response_body
    )
    values (
        v_user, v_key, 'PATCH', 'api_update_task',
        v_hash, 200, v_response
    );
    return v_response;
end;
$$;

create or replace function public.api_set_task_completion(
    task_id uuid,
    completed boolean,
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
    v_task_id uuid := task_id;
    v_key text := key;
    v_hash bytea;
    v_task public.tasks%rowtype;
    v_now timestamptz;
    v_timezone text;
    v_next_id uuid;
    v_next_date date;
    v_next_due_date date;
    v_next_due_at timestamptz;
    v_due_local timestamp without time zone;
    v_create_next boolean := false;
    v_timer public.timers%rowtype;
    v_segment_end timestamptz;
    v_elapsed_milliseconds bigint := 0;
    v_response jsonb;
    v_existing record;
begin
    if v_task_id is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: task_id is required';
    end if;
    if completed is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: completed is required';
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

    v_hash := public._molip_request_hash(
        'api_set_task_completion',
        jsonb_build_object(
            'task_id', v_task_id,
            'completed', completed,
            'base_version', base_version
        )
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
           or v_existing.path <> 'api_set_task_completion'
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

    -- Repeating the same desired state is a no-op, even with a fresh key. This
    -- preserves completed_at and makes completion stable across retries.
    if completed = (v_task.completed_at is not null) then
        v_response := public._molip_task_json(
            v_user,
            v_task_id,
            clock_timestamp()
        );
    else
        if v_task.version <> base_version then
            raise exception using
                errcode = 'P0001',
                message = 'MOLIP_CONFLICT: Task version is stale';
        end if;

        v_now := clock_timestamp();
        if completed then
            select timer.*
              into v_timer
              from public.timers as timer
             where timer.user_id = v_user
               and timer.task_id = v_task_id
               and timer.status in ('running', 'paused')
             for update;
            if found then
                if v_timer.status = 'running' then
                    v_segment_end := greatest(
                        v_now,
                        v_timer.segment_started_at
                    );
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
                        v_task_id,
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
            end if;
        end if;

        if completed
           and v_task.repeat_frequency <> 'none'
           and v_task.recurrence_next_task_id is null
        then
            v_next_date := case v_task.repeat_frequency
                when 'daily' then
                    v_task.scheduled_date + v_task.repeat_interval
                when 'weekly' then
                    v_task.scheduled_date + (7 * v_task.repeat_interval)
                when 'monthly' then
                    (
                        v_task.recurrence_anchor_date
                        + make_interval(
                            months => (
                                v_task.repeat_interval
                                * v_task.recurrence_sequence
                            )
                        )
                    )::date
                when 'yearly' then
                    (
                        v_task.recurrence_anchor_date
                        + make_interval(
                            years => (
                                v_task.repeat_interval
                                * v_task.recurrence_sequence
                            )
                        )
                    )::date
                else null
            end;

            v_create_next := v_next_date is not null
                and v_next_date between
                    date '0001-01-01' and date '9999-12-31'
                and (
                    v_task.repeat_end_type <> 'date'
                    or v_next_date <= v_task.repeat_end_date
                )
                and (
                    v_task.repeat_end_type <> 'count'
                    or v_task.recurrence_sequence < v_task.repeat_end_count
                );

            if v_create_next then
                if v_task.due_at is not null then
                    select profile.timezone
                      into v_timezone
                      from public.profiles as profile
                     where profile.id = v_user;
                    v_due_local := v_task.due_at at time zone v_timezone;
                    v_next_due_date := v_next_date
                        + (v_due_local::date - v_task.scheduled_date);
                    v_next_due_at := (
                        v_next_due_date + v_due_local::time
                    ) at time zone v_timezone;
                    if v_next_due_date not between
                           date '0001-01-01' and date '9999-12-31'
                       or v_next_due_at < timestamptz '0001-01-01 00:00:00+00'
                       or v_next_due_at >= timestamptz '10000-01-01 00:00:00+00'
                    then
                        v_create_next := false;
                    end if;
                end if;

                if v_create_next then
                    v_next_id := extensions.gen_random_uuid();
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
                    recurrence_anchor_date
                )
                values (
                    v_next_id,
                    v_user,
                    v_task.project_id,
                    v_task.title,
                    v_task.notes,
                    v_task.estimate_minutes,
                    v_task.priority,
                    v_next_due_at,
                    v_next_date,
                    v_task.planned_start_time,
                    v_task.planned_end_time,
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
                    v_task.recurrence_anchor_date
                    );
                end if;
            end if;
        end if;

        update public.tasks as task_row
           set completed_at = case when completed then v_now else null end,
               recurrence_next_task_id = case
                   when completed and v_create_next then v_next_id
                   else task_row.recurrence_next_task_id
               end
         where task_row.id = v_task_id
           and task_row.user_id = v_user;
        v_response := public._molip_task_json(v_user, v_task_id, v_now);
    end if;

    insert into public.idempotency_keys(
        user_id, key, method, path, request_hash, status_code, response_body
    )
    values (
        v_user, v_key, 'POST', 'api_set_task_completion',
        v_hash, 200, v_response
    );
    return v_response;
end;
$$;

create or replace function public.api_delete_task(
    task_id uuid,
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
    v_key text := key;
    v_hash bytea;
    v_task public.tasks%rowtype;
    v_id uuid;
    v_response jsonb;
    v_existing record;
begin
    if task_id is null then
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

    v_hash := public._molip_request_hash(
        'api_delete_task',
        jsonb_build_object(
            'task_id', task_id,
            'base_version', base_version
        )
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
        if v_existing.method <> 'DELETE'
           or v_existing.path <> 'api_delete_task'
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
     where task_row.id = task_id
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

    update public.tasks as task_row
       set deleted_at = clock_timestamp()
     where task_row.id = task_id
       and task_row.user_id = v_user
       and task_row.deleted_at is null
    returning task_row.id into v_id;
    if not found then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: Task';
    end if;
    v_response := jsonb_build_object('id', v_id);
    insert into public.idempotency_keys(
        user_id, key, method, path, request_hash, status_code, response_body
    )
    values (
        v_user, v_key, 'DELETE', 'api_delete_task',
        v_hash, 204, v_response
    );
    return v_response;
end;
$$;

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
    v_timezone text;
    v_now timestamptz := clock_timestamp();
    v_q text;
    v_completed boolean;
    v_project_id uuid;
    v_priority smallint;
    v_today boolean := false;
    v_local_today date;
    v_today_start timestamptz;
    v_today_end timestamptz;
    v_due_after timestamptz;
    v_due_before timestamptz;
    v_boundary text;
    v_limit integer := 100;
    v_offset integer := 0;
    v_cursor text;
    v_cursor_payload jsonb;
    v_cursor_created_at timestamptz;
    v_cursor_id uuid;
    v_cursor_canonical text;
    v_has_cursor boolean := false;
    v_result jsonb;
begin
    if jsonb_typeof(v_filters) <> 'object' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: filters must be a JSON object';
    end if;
    if (v_filters - array[
        'q', 'completed', 'project_id', 'priority', 'today',
        'due_after', 'due_before', 'due_from', 'due_to', 'limit', 'cursor',
        'offset'
    ]::text[]) <> '{}'::jsonb then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: filters contain unsupported fields';
    end if;

    select profile.timezone
      into v_timezone
      from public.profiles as profile
     where profile.id = v_user;

    if v_filters ? 'q' and jsonb_typeof(v_filters -> 'q') <> 'null' then
        if jsonb_typeof(v_filters -> 'q') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: q must be a string';
        end if;
        v_q := btrim(v_filters ->> 'q');
        if char_length(v_q) > 200 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: q must be at most 200 characters';
        end if;
        if v_q = '' then
            v_q := null;
        end if;
    end if;

    if v_filters ? 'completed' and jsonb_typeof(v_filters -> 'completed') <> 'null' then
        if jsonb_typeof(v_filters -> 'completed') <> 'boolean' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: completed must be boolean';
        end if;
        v_completed := (v_filters ->> 'completed')::boolean;
    end if;

    if v_filters ? 'project_id' and jsonb_typeof(v_filters -> 'project_id') <> 'null' then
        if jsonb_typeof(v_filters -> 'project_id') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: project_id must be a UUID';
        end if;
        begin
            v_project_id := (v_filters ->> 'project_id')::uuid;
        exception when invalid_text_representation then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: project_id must be a UUID';
        end;
    end if;

    if v_filters ? 'priority' and jsonb_typeof(v_filters -> 'priority') <> 'null' then
        if jsonb_typeof(v_filters -> 'priority') <> 'number'
           or (v_filters ->> 'priority') !~ '^-?[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: priority must be an integer';
        end if;
        begin
            v_priority := (v_filters ->> 'priority')::smallint;
        exception when numeric_value_out_of_range then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: priority is out of range';
        end;
        if v_priority not between 0 and 4 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: priority must be between 0 and 4';
        end if;
    end if;

    if v_filters ? 'today' and jsonb_typeof(v_filters -> 'today') <> 'null' then
        if jsonb_typeof(v_filters -> 'today') <> 'boolean' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: today must be boolean';
        end if;
        v_today := (v_filters ->> 'today')::boolean;
    end if;

    if v_today then
        v_local_today := (v_now at time zone v_timezone)::date;
        v_today_start := v_local_today::timestamp at time zone v_timezone;
        v_today_end := (v_local_today + 1)::timestamp at time zone v_timezone;
    end if;

    if (v_filters ? 'due_after'
        and jsonb_typeof(v_filters -> 'due_after') not in ('string', 'null'))
       or (v_filters ? 'due_from'
        and jsonb_typeof(v_filters -> 'due_from') not in ('string', 'null'))
       or (v_filters ? 'due_before'
        and jsonb_typeof(v_filters -> 'due_before') not in ('string', 'null'))
       or (v_filters ? 'due_to'
        and jsonb_typeof(v_filters -> 'due_to') not in ('string', 'null'))
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: due filters must be strings';
    end if;

    v_boundary := coalesce(v_filters ->> 'due_after', v_filters ->> 'due_from');
    if v_boundary is not null then
        begin
            if v_boundary ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
                v_due_after := v_boundary::date::timestamp at time zone v_timezone;
            elsif v_boundary ~
                '^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt]([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{1,9})?([Zz]|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$'
            then
                v_due_after := v_boundary::timestamptz;
            else
                raise invalid_datetime_format;
            end if;
        exception when invalid_datetime_format or datetime_field_overflow then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: due_after must use YYYY-MM-DD or RFC3339';
        end;
    end if;

    v_boundary := coalesce(v_filters ->> 'due_before', v_filters ->> 'due_to');
    if v_boundary is not null then
        begin
            if v_boundary ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
                v_due_before := (v_boundary::date + 1)::timestamp at time zone v_timezone;
            elsif v_boundary ~
                '^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt]([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{1,9})?([Zz]|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$'
            then
                v_due_before := v_boundary::timestamptz;
            else
                raise invalid_datetime_format;
            end if;
        exception when invalid_datetime_format or datetime_field_overflow then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: due_before must use YYYY-MM-DD or RFC3339';
        end;
    end if;

    if v_filters ? 'limit' then
        if jsonb_typeof(v_filters -> 'limit') <> 'number'
           or (v_filters ->> 'limit') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: limit must be an integer';
        end if;
        begin
            v_limit := (v_filters ->> 'limit')::integer;
        exception when numeric_value_out_of_range then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: limit is out of range';
        end;
        if v_limit not between 1 and 100 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: limit must be between 1 and 100';
        end if;
    end if;

    if v_filters ? 'cursor' then
        if jsonb_typeof(v_filters -> 'cursor') <> 'string' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: cursor must be a string';
        end if;
        v_cursor := v_filters ->> 'cursor';
        if char_length(v_cursor) not between 1 and 512
           or v_cursor !~ '^[A-Za-z0-9_-]+$'
           or char_length(v_cursor) % 4 = 1
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: cursor is invalid';
        end if;

        begin
            v_cursor_payload := convert_from(
                decode(
                    translate(v_cursor, '-_', '+/')
                    || repeat(
                        '=',
                        ((4 - (char_length(v_cursor) % 4)) % 4)::integer
                    ),
                    'base64'
                ),
                'UTF8'
            )::jsonb;
        exception when others then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: cursor is invalid';
        end;

        if jsonb_typeof(v_cursor_payload) <> 'object'
           or not (v_cursor_payload ?& array['v', 'created_at', 'id'])
           or (
               v_cursor_payload
               - array['v', 'created_at', 'id']::text[]
           ) <> '{}'::jsonb
           or jsonb_typeof(v_cursor_payload -> 'v') <> 'number'
           or v_cursor_payload ->> 'v' <> '1'
           or jsonb_typeof(v_cursor_payload -> 'created_at') <> 'string'
           or (v_cursor_payload ->> 'created_at') !~
               '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{6}Z$'
           or jsonb_typeof(v_cursor_payload -> 'id') <> 'string'
           or (v_cursor_payload ->> 'id') !~
               '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: cursor is invalid';
        end if;

        begin
            v_cursor_created_at :=
                (v_cursor_payload ->> 'created_at')::timestamptz;
            v_cursor_id := (v_cursor_payload ->> 'id')::uuid;
        exception when invalid_text_representation
                       or invalid_datetime_format
                       or datetime_field_overflow
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: cursor is invalid';
        end;

        if to_char(
            v_cursor_created_at at time zone 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
        ) <> v_cursor_payload ->> 'created_at'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: cursor is invalid';
        end if;

        v_cursor_canonical := rtrim(
            translate(
                replace(
                    encode(
                        convert_to(
                            jsonb_build_object(
                                'v', 1,
                                'created_at',
                                    to_char(
                                        v_cursor_created_at at time zone 'UTC',
                                        'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
                                    ),
                                'id', v_cursor_id
                            )::text,
                            'UTF8'
                        ),
                        'base64'
                    ),
                    E'\n',
                    ''
                ),
                '+/',
                '-_'
            ),
            '='
        );
        if v_cursor_canonical <> v_cursor then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: cursor is invalid';
        end if;
        v_has_cursor := true;
    end if;

    if v_filters ? 'offset' then
        if v_has_cursor then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: cursor and offset cannot be combined';
        end if;
        if jsonb_typeof(v_filters -> 'offset') <> 'number'
           or (v_filters ->> 'offset') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: offset must be a nonnegative integer';
        end if;
        begin
            v_offset := (v_filters ->> 'offset')::integer;
        exception when numeric_value_out_of_range then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: offset is out of range';
        end;
        if v_offset > 1000000 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: offset must be at most 1000000';
        end if;
    end if;

    with raw_selected as materialized (
        select task_row.*
          from public.tasks as task_row
         where task_row.user_id = v_user
           and task_row.deleted_at is null
           and (
               v_q is null
               or (
                   coalesce(task_row.title, '') || ' ' ||
                   coalesce(task_row.notes, '')
               ) ilike '%' || v_q || '%'
           )
           and (
               v_completed is null
               or (v_completed and task_row.completed_at is not null)
               or (not v_completed and task_row.completed_at is null)
           )
           and (v_project_id is null or task_row.project_id = v_project_id)
           and (v_priority is null or task_row.priority = v_priority)
           and (
               not v_today
               or task_row.scheduled_date = v_local_today
               or (
                   task_row.due_at >= v_today_start
                   and task_row.due_at < v_today_end
               )
           )
           and (v_due_after is null or task_row.due_at >= v_due_after)
           and (v_due_before is null or task_row.due_at < v_due_before)
           and (
               not v_has_cursor
               or (task_row.created_at, task_row.id)
                    < (v_cursor_created_at, v_cursor_id)
           )
         order by
             task_row.created_at desc,
             task_row.id desc
         limit v_limit + 1
        offset v_offset
    ),
    selected as (
        select
            raw_selected.*,
            row_number() over (
                order by
                    raw_selected.created_at desc,
                    raw_selected.id desc
            ) as page_position
          from raw_selected
    ),
    page as materialized (
        select *
          from selected
         where selected.page_position <= v_limit
    ),
    timer_totals as (
        select
            timer.task_id,
            floor(
                sum(
                    timer.accumulated_milliseconds
                    + case
                        when timer.status = 'running' then greatest(
                            0,
                            floor(extract(epoch from (
                                v_now - timer.segment_started_at
                            )) * 1000)::bigint
                        )
                        else 0
                      end
                ) / 1000
            )::bigint as tracked_seconds
          from public.timers as timer
          join page on page.id = timer.task_id
         where timer.user_id = v_user
         group by timer.task_id
    ),
    items as (
        select
            page.page_position,
            jsonb_build_object(
                'id', page.id,
                'project_id', page.project_id,
                'title', page.title,
                'notes', page.notes,
                'estimate_minutes', page.estimate_minutes,
                'priority', page.priority,
                'due_at', page.due_at,
                'scheduled_date', page.scheduled_date,
                'start_time',
                    case
                        when page.planned_start_time is null then null
                        else to_char(
                            date '2000-01-01' + page.planned_start_time,
                            'HH24:MI'
                        )
                    end,
                'end_time',
                    case
                        when page.planned_end_time is null then null
                        else to_char(
                            date '2000-01-01' + page.planned_end_time,
                            'HH24:MI'
                        )
                    end,
                'schedule_input_mode', page.schedule_input_mode,
                'duration_minutes', page.duration_minutes,
                'reminder_enabled', page.reminder_enabled,
                'reminder_offset_minutes', page.reminder_offset_minutes,
                'repeat_frequency', page.repeat_frequency,
                'repeat_interval', page.repeat_interval,
                'repeat_end_type', page.repeat_end_type,
                'repeat_end_date', page.repeat_end_date,
                'repeat_end_count', page.repeat_end_count,
                'recurrence_series_id', page.recurrence_series_id,
                'recurrence_sequence', page.recurrence_sequence,
                'recurrence_anchor_date', page.recurrence_anchor_date,
                'next_occurrence_id', page.recurrence_next_task_id,
                'completed_at', page.completed_at,
                'version', page.version,
                'updated_at', page.updated_at,
                'tracked_seconds', coalesce(timer_totals.tracked_seconds, 0)
            ) as item
          from page
          left join timer_totals on timer_totals.task_id = page.id
    )
    select jsonb_build_object(
        'tasks',
            coalesce(
                (
                    select jsonb_agg(items.item order by items.page_position)
                      from items
                ),
                '[]'::jsonb
            ),
        'has_more',
            (select count(*) > v_limit from raw_selected),
        'next_cursor',
            case
                when (select count(*) > v_limit from raw_selected)
                then (
                    select rtrim(
                        translate(
                            replace(
                                encode(
                                    convert_to(
                                        jsonb_build_object(
                                            'v', 1,
                                            'created_at',
                                                to_char(
                                                    page.created_at
                                                        at time zone 'UTC',
                                                    'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
                                                ),
                                            'id', page.id
                                        )::text,
                                        'UTF8'
                                    ),
                                    'base64'
                                ),
                                E'\n',
                                ''
                            ),
                            '+/',
                            '-_'
                        ),
                        '='
                    )
                      from page
                     where page.page_position = v_limit
                )
                else null
            end,
        'next_offset',
            case
                when not v_has_cursor
                 and (select count(*) > v_limit from raw_selected)
                then v_offset + v_limit
                else null
            end
    )
      into v_result;

    return v_result;
end;
$$;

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
    v_timezone text;
    v_now timestamptz := clock_timestamp();
    v_date date := target_date;
    v_start_at timestamptz;
    v_end_at timestamptz;
    v_response jsonb;
begin
    select profile.timezone
      into v_timezone
      from public.profiles as profile
     where profile.id = v_user;

    v_date := coalesce(v_date, (v_now at time zone v_timezone)::date);
    if not isfinite(v_date) then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: target_date must be finite';
    end if;
    v_start_at := v_date::timestamp at time zone v_timezone;
    v_end_at := (v_date + 1)::timestamp at time zone v_timezone;

    with selected as materialized (
        select
            task_row.*,
            task_row.scheduled_date is null as due_only
          from public.tasks as task_row
         where task_row.user_id = v_user
           and task_row.deleted_at is null
           and (
               task_row.scheduled_date = v_date
               or (
                   task_row.scheduled_date is null
                   and task_row.due_at >= v_start_at - interval '1 day'
                   and task_row.due_at < v_end_at + interval '1 day'
                   and (task_row.due_at at time zone v_timezone)::date = v_date
               )
           )
    ),
    timer_totals as (
        select
            timer.task_id,
            floor(
                sum(
                    timer.accumulated_milliseconds
                    + case
                        when timer.status = 'running' then greatest(
                            0,
                            floor(extract(epoch from (
                                v_now - timer.segment_started_at
                            )) * 1000)::bigint
                        )
                        else 0
                      end
                ) / 1000
            )::bigint as tracked_seconds
          from public.timers as timer
          join selected on selected.id = timer.task_id
         where timer.user_id = v_user
         group by timer.task_id
    ),
    items as (
        select
            selected.id,
            selected.completed_at,
            selected.due_only,
            selected.priority,
            selected.created_at,
            jsonb_build_object(
                'id', selected.id,
                'project_id', selected.project_id,
                'title', selected.title,
                'notes', selected.notes,
                'estimate_minutes', selected.estimate_minutes,
                'priority', selected.priority,
                'due_at', selected.due_at,
                'scheduled_date', selected.scheduled_date,
                'start_time',
                    case
                        when selected.planned_start_time is null then null
                        else to_char(
                            date '2000-01-01' + selected.planned_start_time,
                            'HH24:MI'
                        )
                    end,
                'end_time',
                    case
                        when selected.planned_end_time is null then null
                        else to_char(
                            date '2000-01-01' + selected.planned_end_time,
                            'HH24:MI'
                        )
                    end,
                'schedule_input_mode', selected.schedule_input_mode,
                'duration_minutes', selected.duration_minutes,
                'reminder_enabled', selected.reminder_enabled,
                'reminder_offset_minutes', selected.reminder_offset_minutes,
                'repeat_frequency', selected.repeat_frequency,
                'repeat_interval', selected.repeat_interval,
                'repeat_end_type', selected.repeat_end_type,
                'repeat_end_date', selected.repeat_end_date,
                'repeat_end_count', selected.repeat_end_count,
                'recurrence_series_id', selected.recurrence_series_id,
                'recurrence_sequence', selected.recurrence_sequence,
                'recurrence_anchor_date', selected.recurrence_anchor_date,
                'next_occurrence_id', selected.recurrence_next_task_id,
                'completed_at', selected.completed_at,
                'version', selected.version,
                'updated_at', selected.updated_at,
                'tracked_seconds', coalesce(timer_totals.tracked_seconds, 0)
            ) as item
          from selected
          left join timer_totals on timer_totals.task_id = selected.id
    )
    select jsonb_build_object(
        'date', v_date,
        'timezone', v_timezone,
        'tasks', coalesce(
            jsonb_agg(
                items.item
                order by
                    (items.completed_at is not null),
                    items.due_only,
                    items.priority desc,
                    items.created_at desc,
                    items.id
            ),
            '[]'::jsonb
        )
    )
      into v_response
      from items;

    return v_response;
exception when datetime_field_overflow then
    raise exception using
        errcode = '22023',
        message = 'MOLIP_VALIDATION: target_date is out of range';
end;
$$;

-- Task mutations are RPC-only. Keeping SELECT supports RLS-protected reads and
-- existing diagnostics while preventing clients from forging completion or
-- optimistic-concurrency metadata through the Data API.
revoke update(
    project_id,
    title,
    notes,
    estimate_minutes,
    priority,
    due_at,
    scheduled_date,
    completed_at,
    deleted_at,
    planned_start_time,
    planned_end_time
) on public.tasks from authenticated;

revoke all on function public._molip_touch_task_version()
    from public, anon, authenticated;
revoke all on function public._molip_guard_timer_task_state()
    from public, anon, authenticated;
revoke all on function public._molip_create_task_legacy(jsonb, text)
    from public, anon, authenticated;
revoke all on function public.api_create_task(jsonb, text)
    from public, anon;
revoke all on function public.api_update_task(uuid, jsonb, bigint, text)
    from public, anon;
revoke all on function public.api_set_task_completion(uuid, boolean, bigint, text)
    from public, anon;
revoke all on function public.api_delete_task(uuid, bigint, text)
    from public, anon;

grant execute on function public.api_update_task(uuid, jsonb, bigint, text)
    to authenticated;
grant execute on function public.api_create_task(jsonb, text)
    to authenticated;
grant execute on function public.api_set_task_completion(uuid, boolean, bigint, text)
    to authenticated;
grant execute on function public.api_delete_task(uuid, bigint, text)
    to authenticated;
