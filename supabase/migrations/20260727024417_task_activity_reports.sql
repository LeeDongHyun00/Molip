-- Calendar-oriented task reporting.
--
-- A task belongs to its explicit scheduled_date when present. Tasks without a
-- scheduled date fall back to the account-local calendar date of due_at. This
-- gives each task at most one calendar date and keeps report totals equal to
-- the sum of their daily buckets.

create or replace function public.api_task_activity_report(
    report_period text,
    anchor_date date default null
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
    v_period text := lower(btrim(report_period));
    v_anchor date := anchor_date;
    v_start date;
    v_end date;
    v_start_at timestamptz;
    v_end_at timestamptz;
    v_response jsonb;
begin
    if v_period is null or v_period not in ('day', 'week', 'month') then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: report_period must be day, week, or month';
    end if;

    select profile.timezone
      into v_timezone
      from public.profiles as profile
     where profile.id = v_user;

    v_anchor := coalesce(v_anchor, (v_now at time zone v_timezone)::date);
    if not isfinite(v_anchor) then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: anchor_date must be finite';
    end if;

    if v_period = 'day' then
        v_start := v_anchor;
        v_end := v_start + 1;
    elsif v_period = 'week' then
        v_start := v_anchor - (extract(isodow from v_anchor)::integer - 1);
        v_end := v_start + 7;
    else
        v_start := date_trunc('month', v_anchor::timestamp)::date;
        v_end := (v_start + interval '1 month')::date;
    end if;

    v_start_at := v_start::timestamp at time zone v_timezone;
    v_end_at := v_end::timestamp at time zone v_timezone;

    with planned_tasks as (
        select
            task_row.scheduled_date as task_date,
            task_row.completed_at
        from public.tasks as task_row
        where task_row.user_id = v_user
          and task_row.deleted_at is null
          and task_row.scheduled_date >= v_start
          and task_row.scheduled_date < v_end

        union all

        select
            (task_row.due_at at time zone v_timezone)::date as task_date,
            task_row.completed_at
        from public.tasks as task_row
        where task_row.user_id = v_user
          and task_row.deleted_at is null
          and task_row.scheduled_date is null
          -- The widened UTC range remains indexable. The exact civil-date
          -- predicates cover zones whose DST fallback repeats local midnight.
          and task_row.due_at >= v_start_at - interval '1 day'
          and task_row.due_at < v_end_at + interval '1 day'
          and (task_row.due_at at time zone v_timezone)::date >= v_start
          and (task_row.due_at at time zone v_timezone)::date < v_end
    ),
    task_counts as (
        select
            planned_tasks.task_date,
            count(*)::bigint as total_tasks,
            count(*) filter (
                where planned_tasks.completed_at is not null
            )::bigint as completed_tasks,
            count(*) filter (
                where planned_tasks.completed_at is null
            )::bigint as incomplete_tasks
        from planned_tasks
        group by planned_tasks.task_date
    ),
    calendar_days as (
        select generated.day::date as task_date
        from pg_catalog.generate_series(
            v_start::timestamp,
            (v_end - 1)::timestamp,
            interval '1 day'
        ) as generated(day)
    ),
    day_counts as (
        select
            calendar_days.task_date,
            coalesce(task_counts.total_tasks, 0)::bigint as total_tasks,
            coalesce(task_counts.completed_tasks, 0)::bigint as completed_tasks,
            coalesce(task_counts.incomplete_tasks, 0)::bigint as incomplete_tasks
        from calendar_days
        left join task_counts using (task_date)
    )
    select jsonb_build_object(
        'period', v_period,
        'anchor', v_anchor,
        'start_date', v_start,
        'end_date_exclusive', v_end,
        'timezone', v_timezone,
        'summary', jsonb_build_object(
            'total_tasks', coalesce(sum(day_counts.total_tasks), 0)::bigint,
            'completed_tasks', coalesce(sum(day_counts.completed_tasks), 0)::bigint,
            'incomplete_tasks', coalesce(sum(day_counts.incomplete_tasks), 0)::bigint
        ),
        'days', coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'date', day_counts.task_date,
                    'total_tasks', day_counts.total_tasks,
                    'completed_tasks', day_counts.completed_tasks,
                    'incomplete_tasks', day_counts.incomplete_tasks
                )
                order by day_counts.task_date
            ),
            '[]'::jsonb
        )
    )
      into v_response
      from day_counts;

    return v_response;
exception when datetime_field_overflow then
    raise exception using
        errcode = '22023',
        message = 'MOLIP_VALIDATION: anchor_date is out of range';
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

    with selected as (
        select
            task_row.id,
            task_row.completed_at,
            task_row.scheduled_date is null as due_only,
            task_row.priority,
            task_row.created_at,
            public._molip_task_json(v_user, task_row.id, v_now) as item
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
    )
    select jsonb_build_object(
        'date', v_date,
        'timezone', v_timezone,
        'tasks', coalesce(
            jsonb_agg(
                selected.item
                order by
                    (selected.completed_at is not null),
                    selected.due_only,
                    selected.priority desc,
                    selected.created_at desc,
                    selected.id
            ),
            '[]'::jsonb
        )
    )
      into v_response
      from selected;

    return v_response;
exception when datetime_field_overflow then
    raise exception using
        errcode = '22023',
        message = 'MOLIP_VALIDATION: target_date is out of range';
end;
$$;

revoke all on function public.api_task_activity_report(text, date)
    from public, anon;
revoke all on function public.api_tasks_for_date(date)
    from public, anon;

grant execute on function public.api_task_activity_report(text, date)
    to authenticated;
grant execute on function public.api_tasks_for_date(date)
    to authenticated;
