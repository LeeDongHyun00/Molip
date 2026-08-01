-- Roadmap chronology and stage-bound task scheduling.
--
-- The browser communicates these bounds proactively, while these triggers are
-- the canonical enforcement point for every current and future client.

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

    if new.scheduled_date is not null
       and v_stage.start_date is not null
       and new.scheduled_date < v_stage.start_date
    then
        raise exception using
            errcode = '23514',
            message = 'MOLIP_VALIDATION: roadmap task must start within its stage period';
    end if;
    if new.scheduled_date is not null
       and v_stage.target_date is not null
       and new.scheduled_date + coalesce(new.planned_end_day_offset, 0)
           > v_stage.target_date
    then
        raise exception using
            errcode = '23514',
            message = 'MOLIP_VALIDATION: roadmap task must end within its stage period';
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

drop trigger if exists molip_tasks_validate_roadmap_stage on public.tasks;
create trigger molip_tasks_validate_roadmap_stage
before insert or update of
    project_id,
    roadmap_stage_id,
    roadmap_position,
    scheduled_date,
    planned_end_day_offset
on public.tasks
for each row execute function public._molip_validate_task_roadmap_stage();

create or replace function public._molip_validate_roadmap_stage_task_periods()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    if exists (
        select 1
          from public.tasks as task_row
         where task_row.user_id = new.user_id
           and task_row.roadmap_stage_id = new.id
           and task_row.deleted_at is null
           and task_row.scheduled_date is not null
           and (
               (new.start_date is not null
                and task_row.scheduled_date < new.start_date)
               or
               (new.target_date is not null
                and task_row.scheduled_date
                    + coalesce(task_row.planned_end_day_offset, 0)
                    > new.target_date)
           )
    ) then
        raise exception using
            errcode = '23514',
            message = 'MOLIP_VALIDATION: stage period must contain every scheduled roadmap task';
    end if;
    return new;
end;
$$;

drop trigger if exists molip_roadmap_stage_validate_task_periods
    on public.roadmap_stages;
create trigger molip_roadmap_stage_validate_task_periods
before update of start_date, target_date on public.roadmap_stages
for each row execute function public._molip_validate_roadmap_stage_task_periods();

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
                ) order by
                    stage.start_date nulls last,
                    stage.target_date nulls last,
                    stage.position,
                    stage.created_at,
                    stage.id
            )
              from public.roadmap_stages as stage
             where stage.user_id = v_user
               and stage.project_id = v_project_id
        ), '[]'::jsonb),
        'tasks', coalesce((
            select jsonb_agg(
                public._molip_task_json(v_user, task_row.id, v_now)
                order by
                    stage.start_date nulls last,
                    stage.target_date nulls last,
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

create or replace function public.api_today_roadmaps(
    target_date date
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_target_date date := target_date;
    v_now timestamptz := clock_timestamp();
    v_response jsonb;
begin
    if v_target_date is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: target_date is required';
    end if;
    if not isfinite(v_target_date)
       or v_target_date not between date '0001-01-01' and date '9999-12-31'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: target_date must use years 0001 through 9999';
    end if;

    select jsonb_build_object(
        'roadmaps', coalesce(
            jsonb_agg(
                jsonb_build_object(
                    'project', jsonb_build_object(
                        'id', active_project.id,
                        'name', active_project.name,
                        'color', active_project.color
                    ),
                    'stages', (
                        select coalesce(
                            jsonb_agg(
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
                                ) order by
                                    stage.start_date nulls last,
                                    stage.target_date nulls last,
                                    stage.position,
                                    stage.created_at,
                                    stage.id
                            ),
                            '[]'::jsonb
                        )
                          from public.roadmap_stages as stage
                         where stage.user_id = v_user
                           and stage.project_id = active_project.id
                           and stage.start_date <= v_target_date
                           and stage.target_date >= v_target_date
                    ),
                    'tasks', (
                        select coalesce(
                            jsonb_agg(
                                public._molip_task_json(
                                    v_user,
                                    task_row.id,
                                    v_now
                                ) order by
                                    stage.start_date nulls last,
                                    stage.target_date nulls last,
                                    stage.position,
                                    task_row.roadmap_position nulls last,
                                    task_row.created_at,
                                    task_row.id
                            ),
                            '[]'::jsonb
                        )
                          from public.tasks as task_row
                          join public.roadmap_stages as stage
                            on stage.id = task_row.roadmap_stage_id
                           and stage.user_id = v_user
                           and stage.project_id = active_project.id
                           and stage.start_date <= v_target_date
                           and stage.target_date >= v_target_date
                         where task_row.user_id = v_user
                           and task_row.project_id = active_project.id
                           and task_row.deleted_at is null
                    )
                ) order by active_project.created_at, active_project.id
            ),
            '[]'::jsonb
        )
    )
      into v_response
      from (
          select project.id, project.name, project.color, project.created_at
            from public.projects as project
           where project.user_id = v_user
             and exists (
                 select 1
                   from public.roadmap_stages as stage
                  where stage.user_id = v_user
                    and stage.project_id = project.id
                    and stage.start_date <= v_target_date
                    and stage.target_date >= v_target_date
             )
      ) as active_project;

    return v_response;
end;
$$;

revoke all on function public.api_roadmap_snapshot(uuid) from public, anon;
grant execute on function public.api_roadmap_snapshot(uuid) to authenticated;
revoke all on function public.api_today_roadmaps(date) from public, anon;
grant execute on function public.api_today_roadmaps(date) to authenticated;

comment on function public._molip_validate_task_roadmap_stage() is
    'Canonical roadmap ownership, ordering, and stage-period validation for tasks.';
