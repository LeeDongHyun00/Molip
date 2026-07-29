-- Give recurrence deletion an explicit, lossless meaning.
--
-- A generated occurrence whose predecessor is still incomplete remains a
-- protected preview. Deleting a root or an occurrence promoted by a completed
-- predecessor ends that active series: completed predecessor links are
-- cleared and one untouched generated successor is retired atomically.
-- User-touched future occurrences are never removed implicitly.

create or replace function public._molip_guard_task_soft_delete()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_predecessor record;
    v_successor public.tasks%rowtype;
    v_internal_preview_retirement boolean;
    v_safe_successor boolean := false;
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
        -- cleared. Return immediately so the maintenance update is not
        -- mistaken for a user-requested series termination.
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
        if v_internal_preview_retirement then
            return new;
        end if;

        -- Lock every live predecessor after the profile and target locks taken
        -- by the public mutation path. An incomplete predecessor means OLD is
        -- still a visible lookahead preview, not the active series head.
        for v_predecessor in
            select predecessor.id, predecessor.completed_at
              from public.tasks as predecessor
             where predecessor.user_id = old.user_id
               and predecessor.recurrence_next_task_id = old.id
               and predecessor.deleted_at is null
             order by predecessor.id
             for update
        loop
            if v_predecessor.completed_at is null then
                raise exception using
                    errcode = '23505',
                    message = 'MOLIP_CONFLICT: A linked recurrence occurrence cannot be deleted';
            end if;
        end loop;

        if old.recurrence_next_task_id is not null then
            select successor.*
              into v_successor
              from public.tasks as successor
             where successor.id = old.recurrence_next_task_id
               and successor.user_id = old.user_id
             for update;

            if found and v_successor.deleted_at is null then
                v_safe_successor :=
                    v_successor.completed_at is null
                    and v_successor.recurrence_materialized
                    and v_successor.recurrence_next_task_id is null
                    and not exists (
                        select 1
                          from public.timers as timer
                         where timer.user_id = old.user_id
                           and timer.task_id = v_successor.id
                    );
                if not v_safe_successor then
                    raise exception using
                        errcode = '23505',
                        message = 'MOLIP_CONFLICT: A future recurrence occurrence was edited and cannot be deleted implicitly';
                end if;

                -- This exact transition is recognized by the internal
                -- retirement branch above. It preserves a tombstone for audit
                -- and idempotency while removing the untouched future item.
                update public.tasks as successor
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
                 where successor.id = v_successor.id
                   and successor.user_id = old.user_id
                   and successor.deleted_at is null;
            end if;

            -- The row being soft-deleted is already locked by the originating
            -- UPDATE, so clearing its outgoing link through NEW is atomic and
            -- does not recurse through another UPDATE.
            new.recurrence_next_task_id := null;
        end if;

        -- At this point every live predecessor is completed. The deleted
        -- active occurrence no longer remains as a stale next-occurrence link.
        update public.tasks as predecessor
           set recurrence_next_task_id = null
         where predecessor.user_id = old.user_id
           and predecessor.recurrence_next_task_id = old.id
           and predecessor.deleted_at is null
           and predecessor.completed_at is not null;
    end if;
    return new;
end;
$$;

revoke all on function public._molip_guard_task_soft_delete()
    from public, anon, authenticated;

comment on function public._molip_guard_task_soft_delete() is
    'Protects unpromoted recurrence previews and atomically terminates an active series only when its remaining generated successor is untouched.';
