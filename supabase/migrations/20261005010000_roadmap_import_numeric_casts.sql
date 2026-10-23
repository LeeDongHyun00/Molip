-- Roadmap importers validate estimate_minutes and priority as JSON numbers with
-- no fractional part, so 30.0 passes validation. The insert then re-parsed the
-- text with ::integer/::smallint, which rejects "30.0" with 22P02 and surfaced
-- as a 500 for direct RPC callers. Cast through numeric instead. The function
-- bodies are otherwise identical to 20260802010000 and 20260930010000;
-- CREATE OR REPLACE keeps the existing grants.

create or replace function public.api_import_gpt_roadmap(
    payload jsonb,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
    v_user uuid := auth.uid();
    v_client_id text := auth.jwt() ->> 'client_id';
    v_provider text := auth.jwt() #>> '{app_metadata,provider}';
    v_providers jsonb := auth.jwt() #> '{app_metadata,providers}';
    v_payload jsonb := payload;
    v_key text := key;
    v_hash bytea;
    v_existing record;
    v_project jsonb;
    v_project_id uuid;
    v_project_name text;
    v_project_color text;
    v_stages jsonb;
    v_stage jsonb;
    v_stage_id uuid;
    v_stage_count integer;
    v_stage_title text;
    v_stage_description text;
    v_stage_start_date date;
    v_stage_target_date date;
    v_tasks jsonb;
    v_task jsonb;
    v_stage_task_count integer;
    v_task_count integer := 0;
    v_task_title text;
    v_task_notes text;
    v_task_estimate integer;
    v_task_priority smallint;
    v_task_scheduled_date date;
    v_number numeric;
    v_response jsonb;
begin
    -- This function intentionally does not call _molip_require_user(): that
    -- helper rejects every action-client identity. Rebuild the narrow identity
    -- boundary here and require an explicitly registered broker client.
    if v_user is null or v_client_id is null then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_FORBIDDEN: A registered OAuth action client is required';
    end if;
    if v_provider is distinct from 'google'
       or v_providers is distinct from '["google"]'::jsonb
    then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_FORBIDDEN: A Google-only Molip account is required';
    end if;
    if not exists (
        select 1
          from public.oauth_action_clients as action_client
         where action_client.client_id = v_client_id
           and action_client.enabled
    ) then
        raise exception using
            errcode = '42501',
            message = 'MOLIP_FORBIDDEN: OAuth action client is not allowed';
    end if;
    if not exists (
        select 1 from public.profiles as profile where profile.id = v_user
    ) then
        raise exception using
            errcode = '28000',
            message = 'MOLIP_AUTH: Authenticated profile is unavailable';
    end if;
    if not exists (
        select 1
          from public.account_consents as consent
         where consent.user_id = v_user
           and consent.terms_version = '2026-08-02'
           and consent.privacy_version = '2026-08-02'
    ) then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONSENT_REQUIRED: Current legal documents must be accepted';
    end if;

    if v_key is null
       or char_length(v_key) not between 8 and 200
       or v_key !~ '^[!-~]+$'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be 8 to 200 visible ASCII characters';
    end if;
    if v_payload is null
       or jsonb_typeof(v_payload) <> 'object'
       or (v_payload - array['project', 'stages']::text[]) <> '{}'::jsonb
       or not (v_payload ? 'project')
       or not (v_payload ? 'stages')
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: payload must contain only project and stages';
    end if;
    if octet_length(v_payload::text) > 65536 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: payload must not exceed 64 KiB';
    end if;

    v_project := v_payload -> 'project';
    if jsonb_typeof(v_project) <> 'object'
       or (v_project - array['name', 'color']::text[]) <> '{}'::jsonb
       or not (v_project ? 'name')
       or jsonb_typeof(v_project -> 'name') <> 'string'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: invalid project payload';
    end if;
    v_project_name := btrim(v_project ->> 'name');
    if char_length(v_project_name) not between 1 and 120 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: project name must be between 1 and 120 characters';
    end if;
    if v_project ? 'color' then
        if jsonb_typeof(v_project -> 'color') not in ('string', 'null') then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: project color must be #RRGGBB or null';
        end if;
        if jsonb_typeof(v_project -> 'color') = 'string' then
            v_project_color := v_project ->> 'color';
            if v_project_color !~ '^#[0-9A-Fa-f]{6}$' then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: project color must use #RRGGBB format';
            end if;
        end if;
    end if;

    v_stages := v_payload -> 'stages';
    if jsonb_typeof(v_stages) <> 'array' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: stages must be an array';
    end if;
    v_stage_count := jsonb_array_length(v_stages);
    if v_stage_count not between 1 and 12 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: stages must contain 1 to 12 items';
    end if;

    -- Validate the complete graph before the first content row is written.
    for v_stage_index in 0..v_stage_count - 1 loop
        v_stage := v_stages -> v_stage_index;
        if jsonb_typeof(v_stage) <> 'object'
           or (v_stage - array[
               'title', 'description', 'start_date', 'target_date', 'tasks'
           ]::text[]) <> '{}'::jsonb
           or not (v_stage ? 'title')
           or not (v_stage ? 'tasks')
           or jsonb_typeof(v_stage -> 'title') <> 'string'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: invalid roadmap stage payload';
        end if;
        v_stage_title := btrim(v_stage ->> 'title');
        if char_length(v_stage_title) not between 1 and 120 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: stage title must be between 1 and 120 characters';
        end if;
        if v_stage ? 'description' then
            if jsonb_typeof(v_stage -> 'description') <> 'string'
               or char_length(v_stage ->> 'description') > 1000
            then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: stage description must be a string of at most 1000 characters';
            end if;
        end if;

        v_stage_start_date := null;
        v_stage_target_date := null;
        if v_stage ? 'start_date' then
            if jsonb_typeof(v_stage -> 'start_date') not in ('string', 'null') then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: stage start_date must be a date or null';
            end if;
            if jsonb_typeof(v_stage -> 'start_date') = 'string' then
                if (v_stage ->> 'start_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage start_date must use YYYY-MM-DD';
                end if;
                begin
                    v_stage_start_date := (v_stage ->> 'start_date')::date;
                exception when invalid_datetime_format or datetime_field_overflow then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage start_date is invalid';
                end;
                if not isfinite(v_stage_start_date)
                   or v_stage_start_date not between date '0001-01-01' and date '9999-12-31'
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage start_date is outside the supported range';
                end if;
            end if;
        end if;
        if v_stage ? 'target_date' then
            if jsonb_typeof(v_stage -> 'target_date') not in ('string', 'null') then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: stage target_date must be a date or null';
            end if;
            if jsonb_typeof(v_stage -> 'target_date') = 'string' then
                if (v_stage ->> 'target_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage target_date must use YYYY-MM-DD';
                end if;
                begin
                    v_stage_target_date := (v_stage ->> 'target_date')::date;
                exception when invalid_datetime_format or datetime_field_overflow then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage target_date is invalid';
                end;
                if not isfinite(v_stage_target_date)
                   or v_stage_target_date not between date '0001-01-01' and date '9999-12-31'
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage target_date is outside the supported range';
                end if;
            end if;
        end if;
        if v_stage_start_date is not null
           and v_stage_target_date is not null
           and v_stage_start_date > v_stage_target_date
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: stage start_date must not follow target_date';
        end if;

        v_tasks := v_stage -> 'tasks';
        if jsonb_typeof(v_tasks) <> 'array' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: stage tasks must be an array';
        end if;
        v_stage_task_count := jsonb_array_length(v_tasks);
        if v_stage_task_count not between 1 and 25 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: each stage must contain 1 to 25 tasks';
        end if;
        v_task_count := v_task_count + v_stage_task_count;
        if v_task_count > 100 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: roadmap must contain at most 100 tasks';
        end if;

        for v_task_index in 0..v_stage_task_count - 1 loop
            v_task := v_tasks -> v_task_index;
            if jsonb_typeof(v_task) <> 'object'
               or (v_task - array[
                   'title', 'notes', 'estimate_minutes', 'priority',
                   'scheduled_date'
               ]::text[]) <> '{}'::jsonb
               or not (v_task ? 'title')
               or jsonb_typeof(v_task -> 'title') <> 'string'
            then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: invalid roadmap task payload';
            end if;
            v_task_title := btrim(v_task ->> 'title');
            if char_length(v_task_title) not between 1 and 300 then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: task title must be between 1 and 300 characters';
            end if;
            if v_task ? 'notes' then
                if jsonb_typeof(v_task -> 'notes') <> 'string'
                   or char_length(v_task ->> 'notes') > 5000
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: task notes must be a string of at most 5000 characters';
                end if;
            end if;
            if v_task ? 'estimate_minutes' then
                if jsonb_typeof(v_task -> 'estimate_minutes') <> 'number' then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: estimate_minutes must be an integer';
                end if;
                v_number := (v_task ->> 'estimate_minutes')::numeric;
                if v_number <> trunc(v_number)
                   or v_number not between 0 and 10080
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: estimate_minutes must be an integer between 0 and 10080';
                end if;
            end if;
            if v_task ? 'priority' then
                if jsonb_typeof(v_task -> 'priority') <> 'number' then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: priority must be an integer';
                end if;
                v_number := (v_task ->> 'priority')::numeric;
                if v_number <> trunc(v_number) or v_number not between 0 and 4 then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: priority must be an integer between 0 and 4';
                end if;
            end if;

            v_task_scheduled_date := null;
            if v_task ? 'scheduled_date' then
                if jsonb_typeof(v_task -> 'scheduled_date') not in ('string', 'null') then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: scheduled_date must be a date or null';
                end if;
                if jsonb_typeof(v_task -> 'scheduled_date') = 'string' then
                    if (v_task ->> 'scheduled_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: scheduled_date must use YYYY-MM-DD';
                    end if;
                    begin
                        v_task_scheduled_date := (v_task ->> 'scheduled_date')::date;
                    exception when invalid_datetime_format or datetime_field_overflow then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: scheduled_date is invalid';
                    end;
                    if not isfinite(v_task_scheduled_date)
                       or v_task_scheduled_date not between date '0001-01-01' and date '9999-12-31'
                    then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: scheduled_date is outside the supported range';
                    end if;
                    if v_stage_start_date is not null
                       and v_task_scheduled_date < v_stage_start_date
                    then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: roadmap task must start within its stage period';
                    end if;
                    if v_stage_target_date is not null
                       and v_task_scheduled_date > v_stage_target_date
                    then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: roadmap task must end within its stage period';
                    end if;
                end if;
            end if;
        end loop;
    end loop;

    v_hash := public._molip_request_hash('api_import_gpt_roadmap', v_payload);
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
           or v_existing.path <> 'api_import_gpt_roadmap'
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        if v_existing.response_body ->> '_molip_replay_state' in (
            'project_deleted',
            'resource_unavailable'
        ) then
            raise exception using
                errcode = 'P0002',
                message = 'MOLIP_NOT_FOUND: Project';
        end if;
        return v_existing.response_body;
    end if;

    if (
        select count(*)
          from public.idempotency_keys as item
         where item.user_id = v_user
           and item.path = 'api_import_gpt_roadmap'
           and item.created_at > clock_timestamp() - interval '1 hour'
    ) >= 10 then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_RATE_LIMIT: At most 10 roadmap imports are allowed per hour';
    end if;

    insert into public.projects(user_id, name, color)
    values (v_user, v_project_name, v_project_color)
    returning id into v_project_id;

    for v_stage_index in 0..v_stage_count - 1 loop
        v_stage := v_stages -> v_stage_index;
        v_stage_title := btrim(v_stage ->> 'title');
        v_stage_description := coalesce(v_stage ->> 'description', '');
        v_stage_start_date := case
            when jsonb_typeof(v_stage -> 'start_date') = 'string'
            then (v_stage ->> 'start_date')::date
            else null
        end;
        v_stage_target_date := case
            when jsonb_typeof(v_stage -> 'target_date') = 'string'
            then (v_stage ->> 'target_date')::date
            else null
        end;

        insert into public.roadmap_stages(
            user_id,
            project_id,
            title,
            description,
            start_date,
            target_date,
            position
        ) values (
            v_user,
            v_project_id,
            v_stage_title,
            v_stage_description,
            v_stage_start_date,
            v_stage_target_date,
            (v_stage_index + 1) * 1024
        ) returning id into v_stage_id;

        v_tasks := v_stage -> 'tasks';
        v_stage_task_count := jsonb_array_length(v_tasks);
        for v_task_index in 0..v_stage_task_count - 1 loop
            v_task := v_tasks -> v_task_index;
            v_task_title := btrim(v_task ->> 'title');
            v_task_notes := coalesce(v_task ->> 'notes', '');
            v_task_estimate := coalesce(
                (v_task ->> 'estimate_minutes')::numeric::integer,
                0
            );
            v_task_priority := coalesce(
                (v_task ->> 'priority')::numeric::smallint,
                2
            );
            v_task_scheduled_date := case
                when jsonb_typeof(v_task -> 'scheduled_date') = 'string'
                then (v_task ->> 'scheduled_date')::date
                else null
            end;

            insert into public.tasks(
                user_id,
                project_id,
                roadmap_stage_id,
                roadmap_position,
                title,
                notes,
                estimate_minutes,
                priority,
                scheduled_date
            ) values (
                v_user,
                v_project_id,
                v_stage_id,
                (v_task_index + 1) * 1024,
                v_task_title,
                v_task_notes,
                v_task_estimate,
                v_task_priority,
                v_task_scheduled_date
            );
        end loop;
    end loop;

    v_response := jsonb_build_object(
        'project', jsonb_build_object(
            'id', v_project_id,
            'name', v_project_name,
            'color', v_project_color
        ),
        'created', jsonb_build_object(
            'stages', v_stage_count,
            'tasks', v_task_count
        )
    );
    insert into public.idempotency_keys(
        user_id,
        key,
        method,
        path,
        request_hash,
        status_code,
        response_body,
        resource_kind,
        resource_id
    ) values (
        v_user,
        v_key,
        'POST',
        'api_import_gpt_roadmap',
        v_hash,
        201,
        v_response,
        'project',
        v_project_id
    );
    return v_response;
end;
$$;

create or replace function public.api_import_browser_roadmap(
    payload jsonb,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
    v_user uuid := public._molip_require_google_web_user();
    v_payload jsonb := payload;
    v_key text := key;
    v_hash bytea;
    v_existing record;
    v_project jsonb;
    v_project_id uuid;
    v_project_name text;
    v_project_color text;
    v_stages jsonb;
    v_stage jsonb;
    v_stage_id uuid;
    v_stage_count integer;
    v_stage_title text;
    v_stage_description text;
    v_stage_start_date date;
    v_stage_target_date date;
    v_tasks jsonb;
    v_task jsonb;
    v_stage_task_count integer;
    v_task_count integer := 0;
    v_task_title text;
    v_task_notes text;
    v_task_estimate integer;
    v_task_priority smallint;
    v_task_scheduled_date date;
    v_number numeric;
    v_response jsonb;
begin
    perform public.api_require_current_consent();

    if v_key is null
       or char_length(v_key) not between 8 and 200
       or v_key !~ '^[!-~]+$'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be 8 to 200 visible ASCII characters';
    end if;
    if v_payload is null
       or jsonb_typeof(v_payload) <> 'object'
       or (v_payload - array['project', 'stages']::text[]) <> '{}'::jsonb
       or not (v_payload ? 'project')
       or not (v_payload ? 'stages')
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: payload must contain only project and stages';
    end if;
    if octet_length(v_payload::text) > 65536 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: payload must not exceed 64 KiB';
    end if;

    v_project := v_payload -> 'project';
    if jsonb_typeof(v_project) <> 'object'
       or (v_project - array['name', 'color']::text[]) <> '{}'::jsonb
       or not (v_project ? 'name')
       or jsonb_typeof(v_project -> 'name') <> 'string'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: invalid project payload';
    end if;
    v_project_name := btrim(v_project ->> 'name');
    if char_length(v_project_name) not between 1 and 120 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: project name must be between 1 and 120 characters';
    end if;
    if v_project ? 'color' then
        if jsonb_typeof(v_project -> 'color') not in ('string', 'null') then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: project color must be #RRGGBB or null';
        end if;
        if jsonb_typeof(v_project -> 'color') = 'string' then
            v_project_color := v_project ->> 'color';
            if v_project_color !~ '^#[0-9A-Fa-f]{6}$' then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: project color must use #RRGGBB format';
            end if;
        end if;
    end if;

    v_stages := v_payload -> 'stages';
    if jsonb_typeof(v_stages) <> 'array' then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: stages must be an array';
    end if;
    v_stage_count := jsonb_array_length(v_stages);
    if v_stage_count not between 1 and 12 then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: stages must contain 1 to 12 items';
    end if;

    -- Validate the complete graph before the first content row is written.
    for v_stage_index in 0..v_stage_count - 1 loop
        v_stage := v_stages -> v_stage_index;
        if jsonb_typeof(v_stage) <> 'object'
           or (v_stage - array[
               'title', 'description', 'start_date', 'target_date', 'tasks'
           ]::text[]) <> '{}'::jsonb
           or not (v_stage ? 'title')
           or not (v_stage ? 'tasks')
           or jsonb_typeof(v_stage -> 'title') <> 'string'
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: invalid roadmap stage payload';
        end if;
        v_stage_title := btrim(v_stage ->> 'title');
        if char_length(v_stage_title) not between 1 and 120 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: stage title must be between 1 and 120 characters';
        end if;
        if v_stage ? 'description' then
            if jsonb_typeof(v_stage -> 'description') <> 'string'
               or char_length(v_stage ->> 'description') > 1000
            then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: stage description must be a string of at most 1000 characters';
            end if;
        end if;

        v_stage_start_date := null;
        v_stage_target_date := null;
        if v_stage ? 'start_date' then
            if jsonb_typeof(v_stage -> 'start_date') not in ('string', 'null') then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: stage start_date must be a date or null';
            end if;
            if jsonb_typeof(v_stage -> 'start_date') = 'string' then
                if (v_stage ->> 'start_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage start_date must use YYYY-MM-DD';
                end if;
                begin
                    v_stage_start_date := (v_stage ->> 'start_date')::date;
                exception when invalid_datetime_format or datetime_field_overflow then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage start_date is invalid';
                end;
                if not isfinite(v_stage_start_date)
                   or v_stage_start_date not between date '0001-01-01' and date '9999-12-31'
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage start_date is outside the supported range';
                end if;
            end if;
        end if;
        if v_stage ? 'target_date' then
            if jsonb_typeof(v_stage -> 'target_date') not in ('string', 'null') then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: stage target_date must be a date or null';
            end if;
            if jsonb_typeof(v_stage -> 'target_date') = 'string' then
                if (v_stage ->> 'target_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage target_date must use YYYY-MM-DD';
                end if;
                begin
                    v_stage_target_date := (v_stage ->> 'target_date')::date;
                exception when invalid_datetime_format or datetime_field_overflow then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage target_date is invalid';
                end;
                if not isfinite(v_stage_target_date)
                   or v_stage_target_date not between date '0001-01-01' and date '9999-12-31'
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: stage target_date is outside the supported range';
                end if;
            end if;
        end if;
        if v_stage_start_date is not null
           and v_stage_target_date is not null
           and v_stage_start_date > v_stage_target_date
        then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: stage start_date must not follow target_date';
        end if;

        v_tasks := v_stage -> 'tasks';
        if jsonb_typeof(v_tasks) <> 'array' then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: stage tasks must be an array';
        end if;
        v_stage_task_count := jsonb_array_length(v_tasks);
        if v_stage_task_count not between 1 and 25 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: each stage must contain 1 to 25 tasks';
        end if;
        v_task_count := v_task_count + v_stage_task_count;
        if v_task_count > 100 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: roadmap must contain at most 100 tasks';
        end if;

        for v_task_index in 0..v_stage_task_count - 1 loop
            v_task := v_tasks -> v_task_index;
            if jsonb_typeof(v_task) <> 'object'
               or (v_task - array[
                   'title', 'notes', 'estimate_minutes', 'priority',
                   'scheduled_date'
               ]::text[]) <> '{}'::jsonb
               or not (v_task ? 'title')
               or jsonb_typeof(v_task -> 'title') <> 'string'
            then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: invalid roadmap task payload';
            end if;
            v_task_title := btrim(v_task ->> 'title');
            if char_length(v_task_title) not between 1 and 300 then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: task title must be between 1 and 300 characters';
            end if;
            if v_task ? 'notes' then
                if jsonb_typeof(v_task -> 'notes') <> 'string'
                   or char_length(v_task ->> 'notes') > 5000
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: task notes must be a string of at most 5000 characters';
                end if;
            end if;
            if v_task ? 'estimate_minutes' then
                if jsonb_typeof(v_task -> 'estimate_minutes') <> 'number' then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: estimate_minutes must be an integer';
                end if;
                v_number := (v_task ->> 'estimate_minutes')::numeric;
                if v_number <> trunc(v_number)
                   or v_number not between 0 and 10080
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: estimate_minutes must be an integer between 0 and 10080';
                end if;
            end if;
            if v_task ? 'priority' then
                if jsonb_typeof(v_task -> 'priority') <> 'number' then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: priority must be an integer';
                end if;
                v_number := (v_task ->> 'priority')::numeric;
                if v_number <> trunc(v_number) or v_number not between 0 and 4 then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: priority must be an integer between 0 and 4';
                end if;
            end if;

            v_task_scheduled_date := null;
            if v_task ? 'scheduled_date' then
                if jsonb_typeof(v_task -> 'scheduled_date') not in ('string', 'null') then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: scheduled_date must be a date or null';
                end if;
                if jsonb_typeof(v_task -> 'scheduled_date') = 'string' then
                    if (v_task ->> 'scheduled_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: scheduled_date must use YYYY-MM-DD';
                    end if;
                    begin
                        v_task_scheduled_date := (v_task ->> 'scheduled_date')::date;
                    exception when invalid_datetime_format or datetime_field_overflow then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: scheduled_date is invalid';
                    end;
                    if not isfinite(v_task_scheduled_date)
                       or v_task_scheduled_date not between date '0001-01-01' and date '9999-12-31'
                    then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: scheduled_date is outside the supported range';
                    end if;
                    if v_stage_start_date is not null
                       and v_task_scheduled_date < v_stage_start_date
                    then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: roadmap task must start within its stage period';
                    end if;
                    if v_stage_target_date is not null
                       and v_task_scheduled_date > v_stage_target_date
                    then
                        raise exception using
                            errcode = '22023',
                            message = 'MOLIP_VALIDATION: roadmap task must end within its stage period';
                    end if;
                end if;
            end if;
        end loop;
    end loop;

    v_hash := public._molip_request_hash('api_import_browser_roadmap', v_payload);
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
           or v_existing.path <> 'api_import_browser_roadmap'
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        if v_existing.response_body ->> '_molip_replay_state' in (
            'project_deleted',
            'resource_unavailable'
        ) then
            raise exception using
                errcode = 'P0002',
                message = 'MOLIP_NOT_FOUND: Project';
        end if;
        return v_existing.response_body;
    end if;

    if (
        select count(*)
          from public.idempotency_keys as item
         where item.user_id = v_user
           and item.path = 'api_import_browser_roadmap'
           and item.created_at > clock_timestamp() - interval '1 hour'
    ) >= 10 then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_RATE_LIMIT: At most 10 roadmap imports are allowed per hour';
    end if;

    insert into public.projects(user_id, name, color)
    values (v_user, v_project_name, v_project_color)
    returning id into v_project_id;

    for v_stage_index in 0..v_stage_count - 1 loop
        v_stage := v_stages -> v_stage_index;
        v_stage_title := btrim(v_stage ->> 'title');
        v_stage_description := coalesce(v_stage ->> 'description', '');
        v_stage_start_date := case
            when jsonb_typeof(v_stage -> 'start_date') = 'string'
            then (v_stage ->> 'start_date')::date
            else null
        end;
        v_stage_target_date := case
            when jsonb_typeof(v_stage -> 'target_date') = 'string'
            then (v_stage ->> 'target_date')::date
            else null
        end;

        insert into public.roadmap_stages(
            user_id,
            project_id,
            title,
            description,
            start_date,
            target_date,
            position
        ) values (
            v_user,
            v_project_id,
            v_stage_title,
            v_stage_description,
            v_stage_start_date,
            v_stage_target_date,
            (v_stage_index + 1) * 1024
        ) returning id into v_stage_id;

        v_tasks := v_stage -> 'tasks';
        v_stage_task_count := jsonb_array_length(v_tasks);
        for v_task_index in 0..v_stage_task_count - 1 loop
            v_task := v_tasks -> v_task_index;
            v_task_title := btrim(v_task ->> 'title');
            v_task_notes := coalesce(v_task ->> 'notes', '');
            v_task_estimate := coalesce(
                (v_task ->> 'estimate_minutes')::numeric::integer,
                0
            );
            v_task_priority := coalesce(
                (v_task ->> 'priority')::numeric::smallint,
                2
            );
            v_task_scheduled_date := case
                when jsonb_typeof(v_task -> 'scheduled_date') = 'string'
                then (v_task ->> 'scheduled_date')::date
                else null
            end;

            insert into public.tasks(
                user_id,
                project_id,
                roadmap_stage_id,
                roadmap_position,
                title,
                notes,
                estimate_minutes,
                priority,
                scheduled_date
            ) values (
                v_user,
                v_project_id,
                v_stage_id,
                (v_task_index + 1) * 1024,
                v_task_title,
                v_task_notes,
                v_task_estimate,
                v_task_priority,
                v_task_scheduled_date
            );
        end loop;
    end loop;

    v_response := jsonb_build_object(
        'project', jsonb_build_object(
            'id', v_project_id,
            'name', v_project_name,
            'color', v_project_color
        ),
        'created', jsonb_build_object(
            'stages', v_stage_count,
            'tasks', v_task_count
        )
    );
    insert into public.idempotency_keys(
        user_id,
        key,
        method,
        path,
        request_hash,
        status_code,
        response_body,
        resource_kind,
        resource_id
    ) values (
        v_user,
        v_key,
        'POST',
        'api_import_browser_roadmap',
        v_hash,
        201,
        v_response,
        'project',
        v_project_id
    );
    return v_response;
end;
$$;
