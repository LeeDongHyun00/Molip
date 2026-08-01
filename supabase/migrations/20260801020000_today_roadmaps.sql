-- One canonical Today projection for every owned roadmap that overlaps a date.
-- The response is assembled in one database snapshot, so callers never render
-- a silent partial result when one project request fails.

create index roadmap_stages_owner_period_idx
    on public.roadmap_stages(user_id, start_date, target_date, project_id)
    where start_date is not null and target_date is not null;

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
                                ) order by stage.position, stage.id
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

revoke all on function public.api_today_roadmaps(date) from public, anon;
grant execute on function public.api_today_roadmaps(date) to authenticated;
