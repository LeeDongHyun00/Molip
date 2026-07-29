-- Preserve the user's click-time timer boundaries when commands wait in the
-- client queue or in transit. The existing replay-only v1 and revisioned v2
-- RPCs remain unchanged for staged deployment compatibility.

begin;

create or replace function public.api_timer_action_v3(
    action text,
    task_id uuid,
    expected_timer_id uuid,
    base_revision bigint,
    effective_at timestamptz,
    effective_elapsed_seconds bigint,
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
    v_expected_timer_id uuid := expected_timer_id;
    v_base_revision bigint := base_revision;
    v_effective_at timestamptz := effective_at;
    v_effective_boundary timestamptz;
    v_effective_elapsed_seconds bigint := effective_elapsed_seconds;
    v_key text := key;
    v_path text;
    v_hash bytea;
    v_now timestamptz;
    v_previous_boundary timestamptz;
    v_bucket_lower_milliseconds numeric;
    v_bucket_upper_milliseconds numeric;
    v_available_total_milliseconds numeric;
    v_raw_total_milliseconds numeric;
    v_normalized_lower_milliseconds numeric;
    v_normalized_upper_milliseconds numeric;
    v_normalized_total_milliseconds numeric;
    v_bucket_distance_milliseconds numeric;
    v_segment_elapsed_milliseconds bigint;
    v_semantic_elapsed_milliseconds bigint;
    v_expected_elapsed_seconds bigint;
    v_final_elapsed_milliseconds bigint;
    v_response jsonb;
    v_existing record;
    v_timer public.timers%rowtype;
    v_state public.focus_states%rowtype;
begin
    if v_action is null
       or v_action not in ('start', 'pause', 'resume', 'stop')
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: action must be start, pause, resume, or stop';
    end if;
    if v_key is null
       or char_length(v_key) not between 8 and 200
       or v_key !~ '^[!-~]+$'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: key must be 8 to 200 visible ASCII characters';
    end if;
    if v_base_revision is null
       or v_base_revision not between 0 and 9007199254740991
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: base_revision must be a nonnegative safe integer';
    end if;
    if v_effective_at is null or not isfinite(v_effective_at) then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: effective_at must be a finite timestamp';
    end if;
    if v_effective_elapsed_seconds is null
       or v_effective_elapsed_seconds not between 0 and 9007199254740991
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: effective_elapsed_seconds must be a nonnegative safe integer';
    end if;
    if v_action = 'start' then
        if v_task_id is null then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: task_id is required to start a timer';
        end if;
        if v_expected_timer_id is not null then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: expected_timer_id must be null to start a timer';
        end if;
        if v_effective_elapsed_seconds <> 0 then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: effective_elapsed_seconds must be zero to start a timer';
        end if;
    elsif v_expected_timer_id is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: expected_timer_id is required for this timer action';
    end if;

    -- A v3 key is never interchangeable with either historical wire format.
    -- Hash the instant as an exact epoch number so session TimeZone changes,
    -- equivalent RFC3339 offsets, and extreme finite timestamps cannot change
    -- idempotency semantics or overflow a bigint cast.
    v_path := 'api_timer_action_v3:' || v_action;
    v_hash := public._molip_request_hash(
        v_path,
        jsonb_build_object(
            'task_id', v_task_id,
            'expected_timer_id', v_expected_timer_id,
            'base_revision', v_base_revision,
            'effective_at_epoch_seconds',
                extract(epoch from v_effective_at),
            'effective_elapsed_seconds', v_effective_elapsed_seconds
        )
    );

    -- Use the same global lock order as every existing timer mutation.
    perform 1
      from public.profiles as profile
     where profile.id = v_user
     for update;

    insert into public.focus_states(user_id)
    values (v_user)
    on conflict (user_id) do nothing;

    select state.*
      into v_state
      from public.focus_states as state
     where state.user_id = v_user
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
           or v_existing.path <> v_path
           or v_existing.request_hash <> v_hash
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: key was already used for a different request';
        end if;
        return v_existing.response_body;
    end if;

    -- Replays are checked first so an old response-lost request can still
    -- return its exact stored response. Fresh commands have a narrow future
    -- tolerance for clock estimation and a bounded offline queue lifetime.
    v_now := clock_timestamp();
    if v_effective_at > v_now + interval '5 seconds'
       or v_effective_at < v_now - interval '5 minutes'
    then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: effective_at is outside the accepted command window';
    end if;
    -- Keep the original instant for idempotency and window validation, but use
    -- one clamped semantic boundary for elapsed validation and persistence.
    v_effective_boundary := least(v_effective_at, v_now);

    if v_state.revision <> v_base_revision
       or v_state.current_timer_id is distinct from v_expected_timer_id
    then
        raise exception using
            errcode = 'P0001',
            message = 'MOLIP_CONFLICT: Focus state is stale',
            detail = jsonb_build_object(
                'current',
                public._molip_timer_snapshot(v_user, v_now)
            )::text;
    end if;

    -- The table trigger currently recognizes this capability value. v3 keeps
    -- the same compare-and-swap safety boundary and only changes timekeeping.
    perform pg_catalog.set_config(
        'molip.timer_write_protocol',
        'revisioned-v2',
        true
    );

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
              from public.tasks as task_row
             where task_row.id = v_task_id
               and task_row.user_id = v_user
               and task_row.completed_at is not null
        )
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: Completed tasks cannot start a timer';
        end if;
        select max(timer.stopped_at)
          into v_previous_boundary
          from public.timers as timer
         where timer.user_id = v_user
           and timer.status = 'stopped';
        if v_effective_boundary < v_previous_boundary then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: effective_at precedes the previous timer stop';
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
                message = 'MOLIP_CONFLICT: This user already has an active timer',
                detail = jsonb_build_object(
                    'current',
                    public._molip_timer_snapshot(v_user, v_now)
                )::text;
        end if;

        begin
            insert into public.timers(
                id,
                user_id,
                task_id,
                status,
                started_at,
                segment_started_at
            )
            values (
                extensions.gen_random_uuid(),
                v_user,
                v_task_id,
                'running',
                v_effective_boundary,
                v_effective_boundary
            );
        exception when unique_violation then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: This user already has an active timer',
                detail = jsonb_build_object(
                    'current',
                    public._molip_timer_snapshot(v_user, v_now)
                )::text;
        end;
    else
        select timer.*
          into v_timer
          from public.timers as timer
         where timer.id = v_expected_timer_id
           and timer.user_id = v_user
           and timer.status in ('running', 'paused')
         for update;
        if not found then
            raise exception using
                errcode = 'P0001',
                message = 'MOLIP_CONFLICT: Focus state is stale',
                detail = jsonb_build_object(
                    'current',
                    public._molip_timer_snapshot(v_user, v_now)
                )::text;
        end if;

        if v_action = 'pause' then
            if v_timer.status <> 'running' then
                raise exception using
                    errcode = 'P0001',
                    message = 'MOLIP_CONFLICT: The active timer is already paused',
                    detail = jsonb_build_object(
                        'current',
                        public._molip_timer_snapshot(v_user, v_now)
                    )::text;
            end if;
            if v_effective_boundary < v_timer.segment_started_at then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: effective_at precedes the running segment';
            end if;

            -- The displayed elapsed second defines a closed millisecond
            -- bucket. Intersect it with time that could have elapsed by the
            -- processing instant, then clamp the timestamp-derived total into
            -- that interval. Validation, accounting, and the segment boundary
            -- therefore always use the same normalized total.
            v_bucket_lower_milliseconds :=
                v_effective_elapsed_seconds::numeric * 1000;
            v_bucket_upper_milliseconds :=
                (v_effective_elapsed_seconds::numeric + 1) * 1000 - 1;
            v_available_total_milliseconds :=
                v_timer.accumulated_milliseconds::numeric
                + greatest(
                    0,
                    floor(extract(epoch from (
                        v_now - v_timer.segment_started_at
                    )) * 1000)
                );
            v_raw_total_milliseconds :=
                v_timer.accumulated_milliseconds::numeric
                + floor(extract(epoch from (
                    v_effective_at - v_timer.segment_started_at
                )) * 1000);
            v_normalized_lower_milliseconds := greatest(
                v_timer.accumulated_milliseconds::numeric,
                v_bucket_lower_milliseconds
            );
            v_normalized_upper_milliseconds := least(
                v_bucket_upper_milliseconds,
                v_available_total_milliseconds
            );
            if v_normalized_lower_milliseconds
               > v_normalized_upper_milliseconds
            then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: effective_elapsed_seconds does not match effective_at';
            end if;
            v_bucket_distance_milliseconds := case
                when v_raw_total_milliseconds
                     < v_bucket_lower_milliseconds
                    then v_bucket_lower_milliseconds
                        - v_raw_total_milliseconds
                when v_raw_total_milliseconds
                     > v_bucket_upper_milliseconds
                    then v_raw_total_milliseconds
                        - v_bucket_upper_milliseconds
                else 0
            end;
            if v_bucket_distance_milliseconds > 6000 then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: effective_elapsed_seconds does not match effective_at';
            end if;
            v_normalized_total_milliseconds := greatest(
                v_normalized_lower_milliseconds,
                least(
                    v_raw_total_milliseconds,
                    v_normalized_upper_milliseconds
                )
            );
            v_semantic_elapsed_milliseconds :=
                v_normalized_total_milliseconds::bigint;
            v_segment_elapsed_milliseconds :=
                v_semantic_elapsed_milliseconds
                - v_timer.accumulated_milliseconds;
            v_effective_boundary :=
                v_timer.segment_started_at
                + (
                    v_segment_elapsed_milliseconds::double precision
                    * interval '1 millisecond'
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
                v_timer.task_id,
                v_timer.segment_started_at,
                v_effective_boundary
            );
            update public.timers as timer
               set status = 'paused',
                   segment_started_at = null,
                   accumulated_milliseconds =
                       v_semantic_elapsed_milliseconds,
                   updated_at = v_now
             where timer.id = v_timer.id
               and timer.user_id = v_user;

        elsif v_action = 'resume' then
            if v_timer.status <> 'paused' then
                raise exception using
                    errcode = 'P0001',
                    message = 'MOLIP_CONFLICT: The active timer is already running',
                    detail = jsonb_build_object(
                        'current',
                        public._molip_timer_snapshot(v_user, v_now)
                    )::text;
            end if;

            v_expected_elapsed_seconds :=
                v_timer.accumulated_milliseconds / 1000;
            if v_effective_elapsed_seconds <> v_expected_elapsed_seconds then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: effective_elapsed_seconds does not match the paused timer';
            end if;
            select coalesce(max(segment.ended_at), v_timer.started_at)
              into v_previous_boundary
              from public.timer_segments as segment
             where segment.timer_id = v_timer.id
               and segment.user_id = v_user;
            if v_effective_boundary < v_previous_boundary then
                raise exception using
                    errcode = '22023',
                    message = 'MOLIP_VALIDATION: effective_at precedes the previous timer boundary';
            end if;

            update public.timers as timer
               set status = 'running',
                   segment_started_at = v_effective_boundary,
                   updated_at = v_now
             where timer.id = v_timer.id
               and timer.user_id = v_user;

        else
            if v_timer.status = 'running' then
                if v_effective_boundary < v_timer.segment_started_at then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: effective_at precedes the running segment';
                end if;

                v_bucket_lower_milliseconds :=
                    v_effective_elapsed_seconds::numeric * 1000;
                v_bucket_upper_milliseconds :=
                    (v_effective_elapsed_seconds::numeric + 1) * 1000 - 1;
                v_available_total_milliseconds :=
                    v_timer.accumulated_milliseconds::numeric
                    + greatest(
                        0,
                        floor(extract(epoch from (
                            v_now - v_timer.segment_started_at
                        )) * 1000)
                    );
                v_raw_total_milliseconds :=
                    v_timer.accumulated_milliseconds::numeric
                    + floor(extract(epoch from (
                        v_effective_at - v_timer.segment_started_at
                    )) * 1000);
                v_normalized_lower_milliseconds := greatest(
                    v_timer.accumulated_milliseconds::numeric,
                    v_bucket_lower_milliseconds
                );
                v_normalized_upper_milliseconds := least(
                    v_bucket_upper_milliseconds,
                    v_available_total_milliseconds
                );
                if v_normalized_lower_milliseconds
                   > v_normalized_upper_milliseconds
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: effective_elapsed_seconds does not match effective_at';
                end if;
                v_bucket_distance_milliseconds := case
                    when v_raw_total_milliseconds
                         < v_bucket_lower_milliseconds
                        then v_bucket_lower_milliseconds
                            - v_raw_total_milliseconds
                    when v_raw_total_milliseconds
                         > v_bucket_upper_milliseconds
                        then v_raw_total_milliseconds
                            - v_bucket_upper_milliseconds
                    else 0
                end;
                if v_bucket_distance_milliseconds > 6000 then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: effective_elapsed_seconds does not match effective_at';
                end if;
                v_normalized_total_milliseconds := greatest(
                    v_normalized_lower_milliseconds,
                    least(
                        v_raw_total_milliseconds,
                        v_normalized_upper_milliseconds
                    )
                );
                v_final_elapsed_milliseconds :=
                    v_normalized_total_milliseconds::bigint;
                v_segment_elapsed_milliseconds :=
                    v_final_elapsed_milliseconds
                    - v_timer.accumulated_milliseconds;
                v_effective_boundary :=
                    v_timer.segment_started_at
                    + (
                        v_segment_elapsed_milliseconds::double precision
                        * interval '1 millisecond'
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
                    v_timer.task_id,
                    v_timer.segment_started_at,
                    v_effective_boundary
                );
            else
                v_final_elapsed_milliseconds :=
                    v_timer.accumulated_milliseconds;
                v_expected_elapsed_seconds :=
                    v_final_elapsed_milliseconds / 1000;
                if v_effective_elapsed_seconds
                   <> v_expected_elapsed_seconds
                then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: effective_elapsed_seconds does not match the paused timer';
                end if;
                select coalesce(max(segment.ended_at), v_timer.started_at)
                  into v_previous_boundary
                  from public.timer_segments as segment
                 where segment.timer_id = v_timer.id
                   and segment.user_id = v_user;
                if v_effective_boundary < v_previous_boundary then
                    raise exception using
                        errcode = '22023',
                        message = 'MOLIP_VALIDATION: effective_at precedes the previous timer boundary';
                end if;
            end if;

            update public.timers as timer
               set status = 'stopped',
                   segment_started_at = null,
                   accumulated_milliseconds =
                       v_final_elapsed_milliseconds,
                   stopped_at = v_effective_boundary,
                   updated_at = v_now
             where timer.id = v_timer.id
               and timer.user_id = v_user;
        end if;
    end if;

    v_response := public._molip_timer_snapshot(v_user, v_now);
    if v_action = 'stop' then
        v_response := jsonb_set(
            v_response,
            '{elapsed_seconds}',
            to_jsonb(v_final_elapsed_milliseconds / 1000)
        );
    end if;

    insert into public.idempotency_keys(
        user_id,
        key,
        method,
        path,
        request_hash,
        status_code,
        response_body
    )
    values (
        v_user,
        v_key,
        'POST',
        v_path,
        v_hash,
        200,
        v_response
    );
    return v_response;
end;
$$;

revoke all on function public.api_timer_action_v3(
    text,
    uuid,
    uuid,
    bigint,
    timestamptz,
    bigint,
    text
) from public, anon;
grant execute on function public.api_timer_action_v3(
    text,
    uuid,
    uuid,
    bigint,
    timestamptz,
    bigint,
    text
) to authenticated;

comment on function public.api_timer_action_v3(
    text,
    uuid,
    uuid,
    bigint,
    timestamptz,
    bigint,
    text
) is
    'Revisioned timer RPC that records click-time semantic boundaries and validates the client elapsed projection.';

notify pgrst, 'reload schema';

commit;
