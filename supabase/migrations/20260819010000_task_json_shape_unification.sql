-- Unify the public task JSON shape and cut the first-screen load to one RPC.
--
-- Until now the list and date RPCs built their own JSON and silently dropped the
-- roadmap columns that single-task, mutation, and carry-over responses include,
-- so a roadmap task lost its stage in the client entity cache after a list or
-- day load. One row-to-JSON function now serves every task-returning RPC. The
-- date RPC is rewritten as a single body instead of the rename-and-wrap chain,
-- the dead wrappers are dropped, two foreign keys gain the indexes their delete
-- and purge paths need, and api_bootstrap composes the reads of the Today screen.

begin;

create or replace function public._molip_task_row_json(
    task_row public.tasks,
    p_tracked_seconds bigint
)
returns jsonb
language sql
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
        'tracked_seconds', coalesce(p_tracked_seconds, 0)
    );
$$;

comment on function public._molip_task_row_json(public.tasks, bigint) is
    'Single source of the public task representation. Every task-returning RPC must build items through this function.';

revoke all on function public._molip_task_row_json(public.tasks, bigint)
    from public, anon, authenticated;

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
    select public._molip_task_row_json(
        task_row,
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

    if v_filters ? 'completed'
       and jsonb_typeof(v_filters -> 'completed') <> 'null'
    then
        if jsonb_typeof(v_filters -> 'completed') <> 'boolean' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: completed must be boolean';
        end if;
        v_completed := (v_filters ->> 'completed')::boolean;
    end if;

    if v_filters ? 'project_id'
       and jsonb_typeof(v_filters -> 'project_id') <> 'null'
    then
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

    if v_filters ? 'priority'
       and jsonb_typeof(v_filters -> 'priority') <> 'null'
    then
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

    if v_filters ? 'today'
       and jsonb_typeof(v_filters -> 'today') <> 'null'
    then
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

    v_boundary := coalesce(
        v_filters ->> 'due_after',
        v_filters ->> 'due_from'
    );
    if v_boundary is not null then
        begin
            if v_boundary ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
                v_due_after :=
                    v_boundary::date::timestamp at time zone v_timezone;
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
                message =
                    'MOLIP_VALIDATION: due_after must use YYYY-MM-DD or RFC3339';
        end;
    end if;

    v_boundary := coalesce(
        v_filters ->> 'due_before',
        v_filters ->> 'due_to'
    );
    if v_boundary is not null then
        begin
            if v_boundary ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
                v_due_before :=
                    (v_boundary::date + 1)::timestamp at time zone v_timezone;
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
                message =
                    'MOLIP_VALIDATION: due_before must use YYYY-MM-DD or RFC3339';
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
                                        v_cursor_created_at
                                            at time zone 'UTC',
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
                message =
                    'MOLIP_VALIDATION: cursor and offset cannot be combined';
        end if;
        if jsonb_typeof(v_filters -> 'offset') <> 'number'
           or (v_filters ->> 'offset') !~ '^[0-9]+$'
        then
            raise exception using
                errcode = '22023',
                message =
                    'MOLIP_VALIDATION: offset must be a nonnegative integer';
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
                message =
                    'MOLIP_VALIDATION: offset must be at most 1000000';
        end if;
    end if;

    with raw_selected as materialized (
        select
            task_row.*,
            task_row as task_record
          from public.tasks as task_row
         where task_row.user_id = v_user
           and task_row.deleted_at is null
           and (
               v_q is null
               or (
                   coalesce(task_row.title, '') || ' '
                   || coalesce(task_row.notes, '')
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
               or (
                   task_row.scheduled_date = v_local_today - 1
                   and task_row.planned_end_day_offset = 1
                   and task_row.completed_at is null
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
            public._molip_task_row_json(
                page.task_record,
                coalesce(timer_totals.tracked_seconds, 0)
            ) as item
          from page
          left join timer_totals on timer_totals.task_id = page.id
    )
    select jsonb_build_object(
        'tasks',
            coalesce(
                (
                    select jsonb_agg(
                        items.item
                        order by items.page_position
                    )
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
            task_row as task_record,
            task_row.id,
            task_row.completed_at,
            task_row.priority,
            task_row.created_at,
            task_row.planned_end_time,
            task_row.scheduled_date is null as due_only,
            false as carryover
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
        union all
        -- An unfinished overnight task from the previous civil date still
        -- belongs to this day. Its predicate is disjoint from the one above.
        select
            task_row as task_record,
            task_row.id,
            task_row.completed_at,
            task_row.priority,
            task_row.created_at,
            task_row.planned_end_time,
            false as due_only,
            true as carryover
          from public.tasks as task_row
         where task_row.user_id = v_user
           and task_row.deleted_at is null
           and task_row.completed_at is null
           and task_row.scheduled_date = v_date - 1
           and task_row.planned_end_day_offset = 1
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
            selected.priority,
            selected.created_at,
            selected.planned_end_time,
            selected.due_only,
            selected.carryover,
            public._molip_task_row_json(
                selected.task_record,
                coalesce(timer_totals.tracked_seconds, 0)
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
                    items.carryover desc,
                    case when items.carryover then items.planned_end_time end,
                    case when items.carryover then items.created_at end,
                    case
                        when not items.carryover
                        then (items.completed_at is not null)
                    end,
                    case when not items.carryover then items.due_only end,
                    case when not items.carryover then items.priority end desc,
                    case when not items.carryover then items.created_at end
                        desc,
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

-- The wrappers below were only reachable through the functions replaced above.
drop function if exists public._molip_api_tasks_for_date_before_overnight(date);
drop function if exists public._molip_api_list_tasks_before_overnight(jsonb);
drop function if exists public._molip_enrich_task_offsets(uuid, jsonb);

-- Referential-integrity checks on task deletion and the hourly purge scan the
-- referencing side of these foreign keys.
create index if not exists tasks_recurrence_next_owner_idx
    on public.tasks (recurrence_next_task_id, user_id)
    where recurrence_next_task_id is not null;
create index if not exists tasks_roadmap_stage_lookup_idx
    on public.tasks (roadmap_stage_id)
    where roadmap_stage_id is not null;

create or replace function public.api_bootstrap(
    target_date date default null,
    filters jsonb default '{}'::jsonb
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
    v_projects jsonb;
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

    select coalesce(
        jsonb_agg(
            jsonb_build_object(
                'id', project.id,
                'name', project.name,
                'color', project.color
            )
            order by project.created_at, project.id
        ),
        '[]'::jsonb
    )
      into v_projects
      from public.projects as project
     where project.user_id = v_user;

    -- The first screen needs projects, the timer, the active task list, and the
    -- yesterday/today/tomorrow plans. Composing the existing RPCs keeps every
    -- filter, ordering, and shape contract identical to the individual routes
    -- while the client pays one round trip instead of seven.
    return jsonb_build_object(
        'date', v_date,
        'timezone', v_timezone,
        'projects', v_projects,
        'timer', public.api_timer_current(),
        'tasks', public.api_list_tasks(coalesce(filters, '{}'::jsonb)),
        'days', jsonb_build_array(
            public.api_tasks_for_date(v_date - 1),
            public.api_tasks_for_date(v_date),
            public.api_tasks_for_date(v_date + 1)
        )
    );
exception when datetime_field_overflow then
    raise exception using
        errcode = '22023',
        message = 'MOLIP_VALIDATION: target_date is out of range';
end;
$$;

comment on function public.api_bootstrap(date, jsonb) is
    'One-shot first-screen read: projects, timer snapshot, filtered task page, and the three-day plan window around target_date.';

revoke all on function public.api_bootstrap(date, jsonb)
    from public, anon;
grant execute on function public.api_bootstrap(date, jsonb)
    to authenticated;

commit;
