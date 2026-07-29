-- Repair upgrade-only recurrence gaps.
--
-- The pre-lookahead completion implementation still creates an occurrence
-- when a generated preview is completed before its predecessor. That legacy
-- INSERT predates planned_end_day_offset, so this trigger compatibility branch
-- recognizes only that internal successor shape and restores the predecessor's
-- overnight offset. Existing unfinished recurrence heads are then given the
-- same one-successor lookahead as newly created tasks.

begin;

create or replace function public._molip_derive_task_schedule()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
    v_duration integer;
begin
    if tg_op = 'INSERT'
       and coalesce(
           current_setting('molip.timer_write_protocol', true),
           ''
       ) = 'revisioned-v2'
       and new.planned_start_time is not null
       and new.planned_end_time is not null
       and new.planned_end_time < new.planned_start_time
       and new.planned_end_day_offset = 0
       and new.repeat_frequency <> 'none'
       and new.recurrence_series_id is not null
       and new.recurrence_sequence > 1
       and new.recurrence_next_task_id is null
       and not new.recurrence_materialized
       and exists (
           select 1
             from public.tasks as predecessor
            where predecessor.user_id = new.user_id
              and predecessor.recurrence_series_id =
                  new.recurrence_series_id
              and predecessor.recurrence_sequence + 1 =
                  new.recurrence_sequence
              and predecessor.deleted_at is null
              and predecessor.completed_at is null
              and predecessor.recurrence_next_task_id is null
              and predecessor.planned_end_day_offset = 1
              and predecessor.planned_start_time is not distinct from
                  new.planned_start_time
              and predecessor.planned_end_time is not distinct from
                  new.planned_end_time
              and predecessor.schedule_input_mode is not distinct from
                  new.schedule_input_mode
              and predecessor.repeat_frequency is not distinct from
                  new.repeat_frequency
              and predecessor.repeat_interval is not distinct from
                  new.repeat_interval
              and predecessor.repeat_end_type is not distinct from
                  new.repeat_end_type
              and predecessor.repeat_end_date is not distinct from
                  new.repeat_end_date
              and predecessor.repeat_end_count is not distinct from
                  new.repeat_end_count
              and predecessor.recurrence_anchor_date is not distinct from
                  new.recurrence_anchor_date
              and public._molip_next_recurrence_date(predecessor) =
                  new.scheduled_date
       )
    then
        new.planned_end_day_offset := 1;
    end if;

    if (new.planned_start_time is null) <>
       (new.planned_end_time is null)
    then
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

create or replace function public._molip_backfill_recurrence_lookahead()
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    candidate record;
    v_next_id uuid;
    v_backfilled bigint := 0;
begin
    for candidate in
        select task_row.user_id, task_row.id
          from public.tasks as task_row
         where task_row.deleted_at is null
           and task_row.completed_at is null
           and task_row.repeat_frequency <> 'none'
           and task_row.recurrence_next_task_id is null
           and not task_row.recurrence_materialized
         order by
            task_row.user_id,
            task_row.recurrence_series_id,
            task_row.recurrence_sequence,
            task_row.id
    loop
        v_next_id := public._molip_sync_task_successor(
            candidate.user_id,
            candidate.id
        );
        if v_next_id is not null then
            v_backfilled := v_backfilled + 1;
        end if;
    end loop;
    return v_backfilled;
end;
$$;

create or replace function public._molip_guard_task_soft_delete()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_internal_preview_retirement boolean;
begin
    if old.deleted_at is null and new.deleted_at is not null
       and exists (
           select 1
             from public.timers as timer
            where timer.user_id = old.user_id
              and timer.task_id = old.id
              and timer.status in ('running', 'paused')
       )
    then
        raise exception using
            errcode = '23505',
            message = 'MOLIP_CONFLICT: Stop the active timer before deleting this task';
    end if;

    if old.deleted_at is null and new.deleted_at is not null then
        -- Lookahead maintenance retires an untouched preview by atomically
        -- neutralizing its recurrence identity before the predecessor link is
        -- cleared. No client-facing delete has this complete transition shape.
        v_internal_preview_retirement :=
            old.recurrence_materialized
            and new.repeat_frequency = 'none'
            and new.repeat_interval = 1
            and new.repeat_end_type = 'never'
            and new.repeat_end_date is null
            and new.repeat_end_count is null
            and new.recurrence_series_id is null
            and new.recurrence_sequence = 1
            and new.recurrence_anchor_date is null
            and new.recurrence_next_task_id is null
            and not new.recurrence_materialized;

        if not v_internal_preview_retirement
           and exists (
               select 1
                 from public.tasks as predecessor
                where predecessor.user_id = old.user_id
                  and predecessor.recurrence_next_task_id = old.id
                  and predecessor.deleted_at is null
           )
        then
            raise exception using
                errcode = '23505',
                message = 'MOLIP_CONFLICT: A linked recurrence occurrence cannot be deleted';
        end if;
    end if;
    return new;
end;
$$;

revoke all on function public._molip_derive_task_schedule()
    from public, anon, authenticated;
revoke all on function public._molip_backfill_recurrence_lookahead()
    from public, anon, authenticated;
revoke all on function public._molip_guard_task_soft_delete()
    from public, anon, authenticated;

-- Match the application's profile -> task lock order and fail fast instead of
-- allowing a release migration to queue live writes indefinitely.
set local lock_timeout = '5s';
lock table public.profiles in exclusive mode;
lock table public.tasks in exclusive mode;

select public._molip_backfill_recurrence_lookahead();

commit;
