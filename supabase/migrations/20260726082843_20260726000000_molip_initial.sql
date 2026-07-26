-- Supabase MCP recorded this migration as version 20260726082843.
-- Molip's Supabase schema.
--
-- Authentication is owned by Supabase Auth (`auth.users`). Every application
-- row carries the authenticated user's UUID and every public table has RLS.
-- Mutating RPCs are SECURITY DEFINER only so that their validation, locking,
-- idempotency, and timer bookkeeping cannot be bypassed.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    timezone text not null default 'UTC',
    created_at timestamptz not null default clock_timestamp(),
    updated_at timestamptz not null default clock_timestamp(),
    constraint profiles_timezone_length check (char_length(timezone) between 1 and 64)
);

create table public.projects (
    id uuid primary key default extensions.gen_random_uuid(),
    user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
    name text not null,
    color text,
    created_at timestamptz not null default clock_timestamp(),
    updated_at timestamptz not null default clock_timestamp(),
    constraint projects_name_length check (char_length(name) between 1 and 120),
    constraint projects_name_trimmed check (name = btrim(name)),
    constraint projects_color_format check (color is null or color ~ '^#[0-9A-Fa-f]{6}$'),
    constraint projects_owner_key unique (id, user_id)
);

create index projects_user_id_idx on public.projects(user_id);

create table public.tasks (
    id uuid primary key default extensions.gen_random_uuid(),
    user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
    project_id uuid,
    title text not null,
    notes text not null default '',
    estimate_minutes integer not null default 0,
    priority smallint not null default 2,
    due_at timestamptz,
    scheduled_date date,
    completed_at timestamptz,
    deleted_at timestamptz,
    created_at timestamptz not null default clock_timestamp(),
    updated_at timestamptz not null default clock_timestamp(),
    constraint tasks_title_length check (char_length(title) between 1 and 300),
    constraint tasks_title_trimmed check (title = btrim(title)),
    constraint tasks_notes_length check (char_length(notes) <= 5000),
    constraint tasks_estimate_range check (estimate_minutes between 0 and 10080),
    constraint tasks_priority_range check (priority between 0 and 4),
    constraint tasks_owner_key unique (id, user_id),
    constraint tasks_project_owner_fk foreign key (project_id, user_id)
        references public.projects(id, user_id)
);

create index tasks_user_active_idx
    on public.tasks(user_id, updated_at desc)
    where deleted_at is null;
create index tasks_project_idx
    on public.tasks(project_id)
    where deleted_at is null;
create index tasks_scheduled_date_idx
    on public.tasks(user_id, scheduled_date)
    where deleted_at is null;
create index tasks_due_at_idx
    on public.tasks(user_id, due_at)
    where deleted_at is null;
create index tasks_search_idx
    on public.tasks using gin (
        to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(notes, ''))
    )
    where deleted_at is null;

create table public.timers (
    id uuid primary key default extensions.gen_random_uuid(),
    user_id uuid not null references public.profiles(id) on delete cascade,
    task_id uuid not null,
    status text not null,
    started_at timestamptz not null,
    segment_started_at timestamptz,
    accumulated_milliseconds bigint not null default 0,
    stopped_at timestamptz,
    created_at timestamptz not null default clock_timestamp(),
    updated_at timestamptz not null default clock_timestamp(),
    constraint timers_task_owner_fk foreign key (task_id, user_id)
        references public.tasks(id, user_id),
    constraint timers_owner_task_key unique (id, user_id, task_id),
    constraint timers_accumulated_nonnegative check (accumulated_milliseconds >= 0),
    constraint timers_status_check check (status in ('running', 'paused', 'stopped')),
    constraint timers_state_check check (
        (status = 'running' and segment_started_at is not null and stopped_at is null)
        or (status = 'paused' and segment_started_at is null and stopped_at is null)
        or (status = 'stopped' and segment_started_at is null and stopped_at is not null)
    )
);

create unique index timers_one_active_per_user_idx
    on public.timers(user_id)
    where status in ('running', 'paused');
create index timers_task_idx on public.timers(task_id);
create index timers_user_started_idx on public.timers(user_id, started_at desc);

create table public.timer_segments (
    id uuid primary key default extensions.gen_random_uuid(),
    timer_id uuid not null,
    user_id uuid not null references public.profiles(id) on delete cascade,
    task_id uuid not null,
    started_at timestamptz not null,
    ended_at timestamptz not null,
    created_at timestamptz not null default clock_timestamp(),
    constraint timer_segments_task_owner_fk foreign key (task_id, user_id)
        references public.tasks(id, user_id),
    constraint timer_segments_timer_owner_fk foreign key (timer_id, user_id, task_id)
        references public.timers(id, user_id, task_id) on delete cascade,
    constraint timer_segments_positive check (ended_at >= started_at)
);

create index timer_segments_report_idx
    on public.timer_segments(user_id, started_at, ended_at);
create index timer_segments_task_idx on public.timer_segments(task_id);

create table public.idempotency_keys (
    user_id uuid not null references public.profiles(id) on delete cascade,
    key text not null,
    method text not null,
    path text not null,
    request_hash bytea not null,
    status_code smallint not null,
    response_body jsonb not null,
    created_at timestamptz not null default clock_timestamp(),
    expires_at timestamptz not null default (clock_timestamp() + interval '24 hours'),
    primary key (user_id, key),
    constraint idempotency_key_length check (char_length(key) between 8 and 200),
    constraint idempotency_hash_length check (octet_length(request_hash) = 32),
    constraint idempotency_status_range check (status_code between 100 and 599)
);

create index idempotency_expires_idx on public.idempotency_keys(expires_at);

-- Timestamp and integrity triggers used by direct RLS-protected CRUD.

create or replace function public._molip_touch_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
    new.updated_at := clock_timestamp();
    return new;
end;
$$;

create trigger molip_profiles_touch_updated_at
before update on public.profiles
for each row execute function public._molip_touch_updated_at();

create trigger molip_projects_touch_updated_at
before update on public.projects
for each row execute function public._molip_touch_updated_at();

create trigger molip_tasks_touch_updated_at
before update on public.tasks
for each row execute function public._molip_touch_updated_at();

-- A composite owner FK cannot use ordinary ON DELETE SET NULL because user_id
-- must remain non-null. Detach only project_id before the project is removed.
create or replace function public._molip_detach_project_tasks()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    update public.tasks
       set project_id = null
     where project_id = old.id
       and user_id = old.user_id;
    return old;
end;
$$;

create trigger molip_projects_detach_tasks
before delete on public.projects
for each row execute function public._molip_detach_project_tasks();

-- Direct soft-delete and timer RPCs use the same per-user lock. The statement
-- trigger takes it before PostgreSQL locks task rows, preserving lock order.
create or replace function public._molip_lock_current_profile()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := auth.uid();
begin
    if v_user is not null then
        perform 1 from public.profiles as p where p.id = v_user for update;
    end if;
    return null;
end;
$$;

create trigger molip_tasks_lock_before_soft_delete
before update of deleted_at on public.tasks
for each statement execute function public._molip_lock_current_profile();

create or replace function public._molip_guard_task_soft_delete()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
    if old.deleted_at is null and new.deleted_at is not null
       and exists (
           select 1
             from public.timers as tm
            where tm.user_id = old.user_id
              and tm.task_id = old.id
              and tm.status in ('running', 'paused')
       )
    then
        raise exception using
            errcode = '23505',
            message = 'MOLIP_CONFLICT: Stop the active timer before deleting this task';
    end if;
    return new;
end;
$$;

create trigger molip_tasks_guard_soft_delete
before update of deleted_at on public.tasks
for each row execute function public._molip_guard_task_soft_delete();

-- Supabase Auth profile provisioning. Invalid or absent metadata cannot make
-- signup fail; it falls back to UTC and can later be changed through the RPC.
create or replace function public._molip_handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_timezone text := coalesce(new.raw_user_meta_data ->> 'timezone', 'UTC');
begin
    if char_length(v_timezone) not between 1 and 64
       or not exists (
           select 1 from pg_catalog.pg_timezone_names as zones
            where zones.name = v_timezone
       )
    then
        v_timezone := 'UTC';
    end if;

    insert into public.profiles(id, timezone)
    values (new.id, v_timezone)
    on conflict (id) do nothing;
    return new;
end;
$$;

drop trigger if exists molip_create_profile on auth.users;
create trigger molip_create_profile
after insert on auth.users
for each row execute function public._molip_handle_new_auth_user();

insert into public.profiles(id, timezone)
select
    users.id,
    case
        when char_length(coalesce(users.raw_user_meta_data ->> 'timezone', '')) between 1 and 64
         and exists (
             select 1
               from pg_catalog.pg_timezone_names as zones
              where zones.name = users.raw_user_meta_data ->> 'timezone'
         )
        then users.raw_user_meta_data ->> 'timezone'
        else 'UTC'
    end
from auth.users as users
on conflict (id) do nothing;

-- Row-level isolation. SECURITY DEFINER RPCs still resolve auth.uid() and
-- explicitly scope every query; direct project/task CRUD is also policy-bound.

alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.tasks enable row level security;
alter table public.timers enable row level security;
alter table public.timer_segments enable row level security;
alter table public.idempotency_keys enable row level security;

create policy profiles_select_own on public.profiles
for select to authenticated
using (id = auth.uid());

create policy projects_select_own on public.projects
for select to authenticated
using (user_id = auth.uid());

create policy projects_update_own on public.projects
for update to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

create policy projects_delete_own on public.projects
for delete to authenticated
using (user_id = auth.uid());

create policy tasks_select_own on public.tasks
for select to authenticated
using (user_id = auth.uid());

create policy tasks_update_own on public.tasks
for update to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

create policy timers_select_own on public.timers
for select to authenticated
using (user_id = auth.uid());

create policy timer_segments_select_own on public.timer_segments
for select to authenticated
using (user_id = auth.uid());

-- Internal helpers.

create or replace function public._molip_require_user()
returns uuid
language plpgsql
security definer
stable
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := auth.uid();
begin
    if v_user is null then
        raise exception using
            errcode = '28000',
            message = 'MOLIP_AUTH: Authentication is required';
    end if;

    if not exists (select 1 from public.profiles as p where p.id = v_user) then
        raise exception using
            errcode = '28000',
            message = 'MOLIP_AUTH: Authenticated profile is unavailable';
    end if;
    return v_user;
end;
$$;

create or replace function public._molip_request_hash(path text, body jsonb)
returns bytea
language sql
immutable
set search_path = pg_catalog, public, extensions
as $$
    select extensions.digest(
        convert_to(
            jsonb_build_object('path', path, 'body', coalesce(body, 'null'::jsonb))::text,
            'UTF8'
        ),
        'sha256'
    );
$$;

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
        'completed_at', task_row.completed_at,
        'tracked_seconds',
            coalesce((
                select floor(
                    sum(
                        timer.accumulated_milliseconds
                        + case
                            when timer.status = 'running' then greatest(
                                0,
                                floor(extract(epoch from (p_now - timer.segment_started_at)) * 1000)::bigint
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

create or replace function public._molip_timer_snapshot(
    p_user uuid,
    p_now timestamptz
)
returns jsonb
language sql
security definer
stable
set search_path = pg_catalog, public
as $$
    with active as (
        select
            timer.id,
            timer.task_id,
            timer.status,
            timer.started_at,
            timer.segment_started_at,
            timer.accumulated_milliseconds
        from public.timers as timer
        where timer.user_id = p_user
          and timer.status in ('running', 'paused')
        limit 1
    )
    select jsonb_build_object(
        'timer',
            case
                when active.id is null then 'null'::jsonb
                else jsonb_build_object(
                    'id', active.id,
                    'task_id', active.task_id,
                    'status', active.status,
                    'started_at', active.started_at,
                    'segment_started_at', active.segment_started_at,
                    'accumulated_seconds', active.accumulated_milliseconds / 1000
                )
            end,
        'server_now', p_now,
        'elapsed_seconds',
            case
                when active.id is null then 0
                else (
                    active.accumulated_milliseconds
                    + case
                        when active.status = 'running' then greatest(
                            0,
                            floor(extract(epoch from (p_now - active.segment_started_at)) * 1000)::bigint
                        )
                        else 0
                      end
                ) / 1000
            end
    )
    from (select 1) as singleton
    left join active on true;
$$;

create or replace function public._molip_report_json(
    p_user uuid,
    p_start timestamptz,
    p_end timestamptz,
    p_label text,
    p_date date,
    p_now timestamptz
)
returns jsonb
language sql
security definer
stable
set search_path = pg_catalog, public
as $$
    with intervals as (
        select segment.task_id, segment.started_at, segment.ended_at
          from public.timer_segments as segment
         where segment.user_id = p_user
           and segment.ended_at > p_start
           and segment.started_at < p_end
        union all
        select
            timer.task_id,
            timer.segment_started_at,
            least(p_now, p_end)
          from public.timers as timer
         where timer.user_id = p_user
           and timer.status = 'running'
           and timer.segment_started_at < p_end
           and p_now > p_start
    ),
    clipped as (
        select
            intervals.task_id,
            greatest(intervals.started_at, p_start) as clipped_start,
            least(intervals.ended_at, p_end) as clipped_end
        from intervals
    ),
    report_tasks as (
        select
            task_row.id as task_id,
            task_row.title,
            floor(sum(extract(epoch from (clipped.clipped_end - clipped.clipped_start))))::bigint
                as seconds
        from clipped
        join public.tasks as task_row
          on task_row.id = clipped.task_id
         and task_row.user_id = p_user
        where clipped.clipped_end > clipped.clipped_start
        group by task_row.id, task_row.title
    ),
    task_summary as (
        select
            coalesce(sum(report_tasks.seconds), 0)::bigint as total_seconds,
            coalesce(
                jsonb_agg(
                    jsonb_build_object(
                        'task_id', report_tasks.task_id,
                        'title', report_tasks.title,
                        'seconds', report_tasks.seconds
                    )
                    order by report_tasks.seconds desc, report_tasks.task_id
                ),
                '[]'::jsonb
            ) as tasks
        from report_tasks
    ),
    completion_summary as (
        select count(*)::bigint as completed_tasks
        from public.tasks as task_row
        where task_row.user_id = p_user
          and task_row.completed_at >= p_start
          and task_row.completed_at < p_end
    )
    select
        jsonb_build_object(p_label, p_date)
        || jsonb_build_object(
            'total_seconds', task_summary.total_seconds,
            'completed_tasks', completion_summary.completed_tasks,
            'tasks', task_summary.tasks
        )
    from task_summary
    cross join completion_summary;
$$;

-- Public RPCs called by the Supabase Edge Function.

create or replace function public.api_create_project(
    name text,
    color text,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
    v_user uuid := public._molip_require_user();
    v_name text := btrim(name);
    v_key text := key;
    v_hash bytea;
    v_id uuid;
    v_response jsonb;
    v_existing record;
begin
    if v_key is null or char_length(v_key) not between 8 and 200 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be between 8 and 200 characters';
    end if;
    if v_name is null or char_length(v_name) not between 1 and 120 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: project name must be between 1 and 120 characters';
    end if;
    if color is not null and color !~ '^#[0-9A-Fa-f]{6}$' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: color must use #RRGGBB format';
    end if;

    v_hash := public._molip_request_hash(
        'api_create_project',
        jsonb_build_object('name', name, 'color', color)
    );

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
           or v_existing.path <> 'api_create_project'
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
    end if;

    v_id := extensions.gen_random_uuid();
    insert into public.projects(id, user_id, name, color)
    values (v_id, v_user, v_name, color);

    v_response := jsonb_build_object(
        'id', v_id,
        'name', v_name,
        'color', color
    );

    insert into public.idempotency_keys(
        user_id, key, method, path, request_hash, status_code, response_body
    )
    values (
        v_user, v_key, 'POST', 'api_create_project', v_hash, 201, v_response
    );
    return v_response;
end;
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
        'due_at', 'scheduled_date'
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

    if v_payload ? 'project_id' and jsonb_typeof(v_payload -> 'project_id') <> 'null' then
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

    if v_payload ? 'due_at' and jsonb_typeof(v_payload -> 'due_at') <> 'null' then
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
        due_at, scheduled_date
    )
    values (
        v_id, v_user, v_project_id, v_title, v_notes, v_estimate, v_priority,
        v_due_at, v_scheduled_date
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
    v_result jsonb;
begin
    if jsonb_typeof(v_filters) <> 'object' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: filters must be a JSON object';
    end if;
    if (v_filters - array[
        'q', 'completed', 'project_id', 'priority', 'today',
        'due_after', 'due_before', 'due_from', 'due_to', 'limit', 'offset'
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

    if v_filters ? 'offset' then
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
    end if;

    with selected as (
        select
            task_row.id,
            task_row.completed_at,
            task_row.scheduled_date,
            task_row.priority,
            task_row.created_at,
            public._molip_task_json(v_user, task_row.id, v_now) as item
        from public.tasks as task_row
        where task_row.user_id = v_user
          and task_row.deleted_at is null
          and (
              v_q is null
              or task_row.title ilike '%' || v_q || '%'
              or task_row.notes ilike '%' || v_q || '%'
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
        order by
            (task_row.completed_at is not null),
            task_row.scheduled_date nulls last,
            task_row.priority desc,
            task_row.created_at desc,
            task_row.id
        limit v_limit
        offset v_offset
    )
    select jsonb_build_object(
        'tasks',
        coalesce(
            jsonb_agg(
                selected.item
                order by
                    (selected.completed_at is not null),
                    selected.scheduled_date nulls last,
                    selected.priority desc,
                    selected.created_at desc,
                    selected.id
            ),
            '[]'::jsonb
        )
    )
      into v_result
      from selected;

    return v_result;
end;
$$;

create or replace function public.api_get_task(id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_response jsonb;
begin
    v_response := public._molip_task_json(v_user, id, clock_timestamp());
    if v_response is null then
        raise exception using
            errcode = 'P0002',
            message = 'MOLIP_NOT_FOUND: Task';
    end if;
    return v_response;
end;
$$;

create or replace function public.api_timer_current()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
begin
    return public._molip_timer_snapshot(v_user, clock_timestamp());
end;
$$;

create or replace function public.api_timer_action(
    action text,
    task_id uuid,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
    v_user uuid := public._molip_require_user();
    v_action text := lower(btrim(action));
    v_task_id uuid := task_id;
    v_key text := key;
    v_path text;
    v_hash bytea;
    v_now timestamptz;
    v_segment_end timestamptz;
    v_elapsed_milliseconds bigint;
    v_final_elapsed_milliseconds bigint;
    v_response jsonb;
    v_existing record;
    v_timer public.timers%rowtype;
begin
    if v_action is null or v_action not in ('start', 'pause', 'resume', 'stop') then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: action must be start, pause, resume, or stop';
    end if;
    if v_key is null or char_length(v_key) not between 8 and 200 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be between 8 and 200 characters';
    end if;
    if v_action = 'start' and v_task_id is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: task_id is required to start a timer';
    end if;

    v_path := 'api_timer_action:' || v_action;
    v_hash := public._molip_request_hash(
        v_path,
        jsonb_build_object('task_id', v_task_id)
    );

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
           or v_existing.path <> v_path
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
    end if;

    v_now := clock_timestamp();

    if v_action = 'start' then
        perform 1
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

        if exists (
            select 1
              from public.timers as timer
             where timer.user_id = v_user
               and timer.status in ('running', 'paused')
        )
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: This user already has an active timer';
        end if;

        begin
            insert into public.timers(
                id, user_id, task_id, status, started_at, segment_started_at
            )
            values (
                extensions.gen_random_uuid(), v_user, v_task_id,
                'running', v_now, v_now
            );
        exception when unique_violation then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: This user already has an active timer';
        end;

    elsif v_action = 'pause' then
        select timer.*
          into v_timer
          from public.timers as timer
         where timer.user_id = v_user
           and timer.status in ('running', 'paused')
         for update;
        if not found then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: There is no active timer to pause';
        end if;
        if v_timer.status <> 'running' then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: The active timer is already paused';
        end if;

        v_segment_end := greatest(v_now, v_timer.segment_started_at);
        v_elapsed_milliseconds := greatest(
            0,
            floor(extract(epoch from (v_segment_end - v_timer.segment_started_at)) * 1000)::bigint
        );
        insert into public.timer_segments(
            id, timer_id, user_id, task_id, started_at, ended_at
        )
        values (
            extensions.gen_random_uuid(), v_timer.id, v_user, v_timer.task_id,
            v_timer.segment_started_at, v_segment_end
        );
        update public.timers as timer
           set status = 'paused',
               segment_started_at = null,
               accumulated_milliseconds =
                   timer.accumulated_milliseconds + v_elapsed_milliseconds,
               updated_at = v_now
         where timer.id = v_timer.id
           and timer.user_id = v_user;

    elsif v_action = 'resume' then
        select timer.*
          into v_timer
          from public.timers as timer
         where timer.user_id = v_user
           and timer.status in ('running', 'paused')
         for update;
        if not found then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: There is no active timer to resume';
        end if;
        if v_timer.status <> 'paused' then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: The active timer is already running';
        end if;

        update public.timers as timer
           set status = 'running',
               segment_started_at = v_now,
               updated_at = v_now
         where timer.id = v_timer.id
           and timer.user_id = v_user;

    else
        select timer.*
          into v_timer
          from public.timers as timer
         where timer.user_id = v_user
           and timer.status in ('running', 'paused')
         for update;
        if not found then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: There is no active timer to stop';
        end if;

        v_elapsed_milliseconds := 0;
        if v_timer.status = 'running' then
            v_segment_end := greatest(v_now, v_timer.segment_started_at);
            v_elapsed_milliseconds := greatest(
                0,
                floor(extract(epoch from (v_segment_end - v_timer.segment_started_at)) * 1000)::bigint
            );
            insert into public.timer_segments(
                id, timer_id, user_id, task_id, started_at, ended_at
            )
            values (
                extensions.gen_random_uuid(), v_timer.id, v_user, v_timer.task_id,
                v_timer.segment_started_at, v_segment_end
            );
        end if;

        update public.timers as timer
           set status = 'stopped',
               segment_started_at = null,
               accumulated_milliseconds =
                   timer.accumulated_milliseconds + v_elapsed_milliseconds,
               stopped_at = v_now,
               updated_at = v_now
         where timer.id = v_timer.id
           and timer.user_id = v_user;
        v_final_elapsed_milliseconds :=
            v_timer.accumulated_milliseconds + v_elapsed_milliseconds;
    end if;

    if v_action = 'stop' then
        v_response := jsonb_build_object(
            'timer', 'null'::jsonb,
            'server_now', v_now,
            'elapsed_seconds', v_final_elapsed_milliseconds / 1000
        );
    else
        v_response := public._molip_timer_snapshot(v_user, v_now);
    end if;
    insert into public.idempotency_keys(
        user_id, key, method, path, request_hash, status_code, response_body
    )
    values (v_user, v_key, 'POST', v_path, v_hash, 200, v_response);
    return v_response;
end;
$$;

create or replace function public.api_daily_report(
    date date default null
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
    v_date date := date;
    v_start timestamptz;
    v_end timestamptz;
begin
    select profile.timezone
      into v_timezone
      from public.profiles as profile
     where profile.id = v_user;
    v_date := coalesce(v_date, (v_now at time zone v_timezone)::date);
    v_start := v_date::timestamp at time zone v_timezone;
    v_end := (v_date + 1)::timestamp at time zone v_timezone;

    return public._molip_report_json(
        v_user, v_start, v_end, 'date', v_date, v_now
    );
exception when datetime_field_overflow then
    raise exception using
        errcode = '22023',
        message = 'MOLIP_VALIDATION: date is out of range';
end;
$$;

create or replace function public.api_weekly_report(
    week_start date default null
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
    v_week_start date := week_start;
    v_local_today date;
    v_start timestamptz;
    v_end timestamptz;
begin
    select profile.timezone
      into v_timezone
      from public.profiles as profile
     where profile.id = v_user;
    if v_week_start is null then
        v_local_today := (v_now at time zone v_timezone)::date;
        v_week_start := v_local_today - (extract(isodow from v_local_today)::integer - 1);
    end if;
    if extract(isodow from v_week_start) <> 1 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: week_start must be a Monday';
    end if;

    v_start := v_week_start::timestamp at time zone v_timezone;
    v_end := (v_week_start + 7)::timestamp at time zone v_timezone;
    return public._molip_report_json(
        v_user, v_start, v_end, 'week_start', v_week_start, v_now
    );
exception when datetime_field_overflow then
    raise exception using
        errcode = '22023',
        message = 'MOLIP_VALIDATION: week_start is out of range';
end;
$$;

create or replace function public.api_update_timezone(
    timezone text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_timezone text := timezone;
    v_email text;
begin
    if v_timezone is null
       or char_length(v_timezone) not between 1 and 64
       or not exists (
           select 1
             from pg_catalog.pg_timezone_names as zones
            where zones.name = v_timezone
       )
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: timezone must be a valid IANA timezone';
    end if;

    update public.profiles as profile
       set timezone = v_timezone
     where profile.id = v_user;

    select coalesce(users.email, '')
      into v_email
      from auth.users as users
     where users.id = v_user;

    return jsonb_build_object(
        'id', v_user,
        'email', v_email,
        'timezone', v_timezone
    );
end;
$$;

-- Least privilege: anonymous users have no table or RPC access. Authenticated
-- clients can read their own rows and perform only the direct CRUD used by the
-- Edge Function; timer/idempotency writes remain RPC-only.

revoke create on schema public from public, anon, authenticated;
grant usage on schema public to anon, authenticated;

revoke all on table
    public.profiles,
    public.projects,
    public.tasks,
    public.timers,
    public.timer_segments,
    public.idempotency_keys
from anon, authenticated;

grant select on table
    public.profiles,
    public.projects,
    public.tasks,
    public.timers,
    public.timer_segments
to authenticated;

grant update(name, color), delete on public.projects to authenticated;
grant update(
    project_id,
    title,
    notes,
    estimate_minutes,
    priority,
    due_at,
    scheduled_date,
    completed_at,
    deleted_at
) on public.tasks to authenticated;

revoke all on function public._molip_touch_updated_at() from public, anon, authenticated;
revoke all on function public._molip_detach_project_tasks() from public, anon, authenticated;
revoke all on function public._molip_lock_current_profile() from public, anon, authenticated;
revoke all on function public._molip_guard_task_soft_delete() from public, anon, authenticated;
revoke all on function public._molip_handle_new_auth_user() from public, anon, authenticated;
revoke all on function public._molip_require_user() from public, anon, authenticated;
revoke all on function public._molip_request_hash(text, jsonb) from public, anon, authenticated;
revoke all on function public._molip_task_json(uuid, uuid, timestamptz)
    from public, anon, authenticated;
revoke all on function public._molip_timer_snapshot(uuid, timestamptz)
    from public, anon, authenticated;
revoke all on function public._molip_report_json(
    uuid, timestamptz, timestamptz, text, date, timestamptz
) from public, anon, authenticated;

revoke all on function public.api_create_project(text, text, text)
    from public, anon;
revoke all on function public.api_create_task(jsonb, text)
    from public, anon;
revoke all on function public.api_list_tasks(jsonb)
    from public, anon;
revoke all on function public.api_get_task(uuid)
    from public, anon;
revoke all on function public.api_timer_current()
    from public, anon;
revoke all on function public.api_timer_action(text, uuid, text)
    from public, anon;
revoke all on function public.api_daily_report(date)
    from public, anon;
revoke all on function public.api_weekly_report(date)
    from public, anon;
revoke all on function public.api_update_timezone(text)
    from public, anon;

grant execute on function public.api_create_project(text, text, text)
    to authenticated;
grant execute on function public.api_create_task(jsonb, text)
    to authenticated;
grant execute on function public.api_list_tasks(jsonb)
    to authenticated;
grant execute on function public.api_get_task(uuid)
    to authenticated;
grant execute on function public.api_timer_current()
    to authenticated;
grant execute on function public.api_timer_action(text, uuid, text)
    to authenticated;
grant execute on function public.api_daily_report(date)
    to authenticated;
grant execute on function public.api_weekly_report(date)
    to authenticated;
grant execute on function public.api_update_timezone(text)
    to authenticated;
