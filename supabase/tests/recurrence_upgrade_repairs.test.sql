begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions, pg_catalog;
select * from no_plan();

insert into auth.users(id, email, raw_user_meta_data)
values (
    '77777777-7777-4777-8777-777777777777',
    'recurrence-repairs@example.com',
    '{"timezone":"Asia/Seoul"}'::jsonb
);

-- A production row created before one-successor lookahead has no linked next
-- occurrence and carries the new marker's default false value after upgrade.
insert into public.tasks(
    id,
    user_id,
    title,
    scheduled_date,
    planned_start_time,
    planned_end_time,
    schedule_input_mode,
    repeat_frequency,
    repeat_interval,
    repeat_end_type,
    repeat_end_count,
    recurrence_series_id,
    recurrence_sequence,
    recurrence_anchor_date
)
values (
    '77777777-7777-4777-8777-777777777701',
    '77777777-7777-4777-8777-777777777777',
    'Legacy recurrence without lookahead',
    date '2034-01-10',
    time '09:00',
    time '10:00',
    'end_time',
    'daily',
    1,
    'count',
    3,
    '77777777-7777-4777-8777-777777777701',
    1,
    date '2034-01-10'
);

select is(
    public._molip_backfill_recurrence_lookahead(),
    1::bigint,
    'the upgrade backfills one successor for an unfinished legacy recurrence'
);

select set_config(
    'molip.test_repair_backfilled_id',
    (
        select recurrence_next_task_id::text
          from public.tasks
         where id = '77777777-7777-4777-8777-777777777701'
    ),
    true
);

select ok(
    current_setting('molip.test_repair_backfilled_id', true) is not null,
    'the legacy recurrence root is linked to its generated successor'
);

select is(
    (
        select scheduled_date
          from public.tasks
         where id = current_setting(
             'molip.test_repair_backfilled_id'
         )::uuid
    ),
    date '2034-01-11',
    'the backfilled successor uses the next civil recurrence date'
);

select ok(
    (
        select recurrence_materialized
          from public.tasks
         where id = current_setting(
             'molip.test_repair_backfilled_id'
         )::uuid
    ),
    'the backfilled successor is marked as an untouched system preview'
);

select is(
    public._molip_backfill_recurrence_lookahead(),
    0::bigint,
    're-running the upgrade backfill is idempotent'
);

select is(
    (
        select count(*)
          from public.tasks
         where recurrence_series_id =
             '77777777-7777-4777-8777-777777777701'
    ),
    2::bigint,
    'an idempotent backfill does not duplicate the successor'
);

select ok(
    not has_function_privilege(
        'authenticated',
        'public._molip_backfill_recurrence_lookahead()',
        'EXECUTE'
    ),
    'the upgrade-only backfill helper is not client executable'
);

select set_config(
    'request.jwt.claim.sub',
    '77777777-7777-4777-8777-777777777777',
    true
);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;

select lives_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Overnight preview completed out of order',
                'scheduled_date', '2035-02-10',
                'start_time', '23:30',
                'schedule_input_mode', 'duration',
                'duration_minutes', 90,
                'repeat_frequency', 'daily',
                'repeat_end_type', 'count',
                'repeat_end_count', 4
            ),
            'overnight-preview-create-key'
        )
    $$,
    'an overnight recurrence starts with one generated preview'
);

select set_config(
    'molip.test_overnight_root_id',
    (
        select id::text
          from public.tasks
         where title = 'Overnight preview completed out of order'
           and recurrence_sequence = 1
    ),
    true
);
select set_config(
    'molip.test_overnight_preview_id',
    (
        select recurrence_next_task_id::text
          from public.tasks
         where id = current_setting('molip.test_overnight_root_id')::uuid
    ),
    true
);
select set_config(
    'molip.test_overnight_preview_version',
    (
        select version::text
          from public.tasks
         where id = current_setting(
             'molip.test_overnight_preview_id'
         )::uuid
    ),
    true
);

select lives_ok(
    $$
        select public.api_set_task_completion(
            current_setting('molip.test_overnight_preview_id')::uuid,
            true,
            current_setting(
                'molip.test_overnight_preview_version'
            )::bigint,
            'overnight-preview-early-complete-key'
        )
    $$,
    'an overnight materialized preview can complete before its predecessor'
);

select ok(
    (
        select completed_at is null
          from public.tasks
         where id = current_setting('molip.test_overnight_root_id')::uuid
    ),
    'out-of-order preview completion leaves the predecessor unfinished'
);

select is(
    (
        select planned_end_day_offset
          from public.tasks
         where title = 'Overnight preview completed out of order'
           and recurrence_sequence = 3
    ),
    1::smallint,
    'the legacy completion INSERT inherits the overnight day offset'
);

select is(
    (
        select duration_minutes
          from public.tasks
         where title = 'Overnight preview completed out of order'
           and recurrence_sequence = 3
    ),
    90,
    'the compatibility normalization retains the overnight duration'
);

select ok(
    (
        select recurrence_materialized
          from public.tasks
         where title = 'Overnight preview completed out of order'
           and recurrence_sequence = 4
    ),
    'out-of-order completion still maintains one generated preview ahead'
);

select is(
    (
        select count(*)
          from public.tasks
         where title = 'Overnight preview completed out of order'
    ),
    4::bigint,
    'out-of-order completion extends the bounded series exactly once'
);

select lives_ok(
    $$
        select public.api_set_task_completion(
            current_setting('molip.test_overnight_preview_id')::uuid,
            true,
            current_setting(
                'molip.test_overnight_preview_version'
            )::bigint,
            'overnight-preview-early-complete-key'
        )
    $$,
    'the out-of-order completion idempotency key can be replayed'
);

select is(
    (
        select count(*)
          from public.tasks
         where title = 'Overnight preview completed out of order'
    ),
    4::bigint,
    'an out-of-order completion replay creates no duplicate occurrence'
);

select lives_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Linked preview delete guard',
                'scheduled_date', '2036-03-20',
                'repeat_frequency', 'daily',
                'repeat_end_type', 'count',
                'repeat_end_count', 3
            ),
            'linked-preview-create-key'
        )
    $$,
    'a recurrence for the linked-delete guard is created'
);

select set_config(
    'molip.test_delete_guard_root_id',
    (
        select id::text
          from public.tasks
         where title = 'Linked preview delete guard'
           and recurrence_sequence = 1
    ),
    true
);
select set_config(
    'molip.test_delete_guard_preview_id',
    (
        select recurrence_next_task_id::text
          from public.tasks
         where id =
             current_setting('molip.test_delete_guard_root_id')::uuid
    ),
    true
);

select throws_ok(
    $$
        select public.api_delete_task(
            current_setting('molip.test_delete_guard_preview_id')::uuid,
            (
                select version
                  from public.tasks
                 where id = current_setting(
                     'molip.test_delete_guard_preview_id'
                 )::uuid
            ),
            'linked-preview-delete-key'
        )
    $$,
    '23505',
    'MOLIP_CONFLICT: A linked recurrence occurrence cannot be deleted',
    'a live predecessor link prevents deleting its successor'
);

select ok(
    (
        select deleted_at is null
          from public.tasks
         where id = current_setting(
             'molip.test_delete_guard_preview_id'
         )::uuid
    ),
    'a rejected linked-successor delete leaves the preview intact'
);

select lives_ok(
    $$
        select public.api_update_task(
            current_setting('molip.test_delete_guard_root_id')::uuid,
            '{"repeat_end_count":1}'::jsonb,
            (
                select version
                  from public.tasks
                 where id = current_setting(
                     'molip.test_delete_guard_root_id'
                 )::uuid
            ),
            'linked-preview-retire-key'
        )
    $$,
    'lookahead maintenance may retire its own untouched linked preview'
);

select is(
    (
        select recurrence_next_task_id
          from public.tasks
         where id =
             current_setting('molip.test_delete_guard_root_id')::uuid
    ),
    null::uuid,
    'internal preview retirement clears the predecessor link'
);

select lives_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Root deletion terminates recurrence',
                'scheduled_date', '2037-04-10',
                'repeat_frequency', 'daily',
                'repeat_end_type', 'count',
                'repeat_end_count', 3
            ),
            'root-series-delete-create-key'
        )
    $$,
    'a recurrence root with an untouched preview is created'
);

select set_config(
    'molip.test_root_delete_id',
    (
        select id::text
          from public.tasks
         where title = 'Root deletion terminates recurrence'
           and recurrence_sequence = 1
    ),
    true
);
select set_config(
    'molip.test_root_delete_preview_id',
    (
        select recurrence_next_task_id::text
          from public.tasks
         where id = current_setting('molip.test_root_delete_id')::uuid
    ),
    true
);
select set_config(
    'molip.test_root_delete_version',
    (
        select version::text
          from public.tasks
         where id = current_setting('molip.test_root_delete_id')::uuid
    ),
    true
);

select lives_ok(
    $$
        select public.api_delete_task(
            current_setting('molip.test_root_delete_id')::uuid,
            current_setting('molip.test_root_delete_version')::bigint,
            'root-series-delete-key'
        )
    $$,
    'deleting an active recurrence root terminates its untouched series'
);

select ok(
    (
        select deleted_at is not null
               and recurrence_next_task_id is null
          from public.tasks
         where id = current_setting('molip.test_root_delete_id')::uuid
    ),
    'root deletion soft-deletes the root and clears its outgoing link'
);

select ok(
    (
        select deleted_at is not null
               and not recurrence_materialized
          from public.tasks
         where id =
             current_setting('molip.test_root_delete_preview_id')::uuid
    ),
    'root deletion retires the untouched future preview'
);

select lives_ok(
    $$
        select public.api_delete_task(
            current_setting('molip.test_root_delete_id')::uuid,
            current_setting('molip.test_root_delete_version')::bigint,
            'root-series-delete-key'
        )
    $$,
    'a root series deletion replays through the original idempotency key'
);

select lives_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Promoted deletion terminates recurrence',
                'scheduled_date', '2038-05-20',
                'repeat_frequency', 'daily',
                'repeat_end_type', 'count',
                'repeat_end_count', 4
            ),
            'promoted-series-delete-create-key'
        )
    $$,
    'a recurrence is created for promoted-active deletion'
);

select set_config(
    'molip.test_promoted_delete_root_id',
    (
        select id::text
          from public.tasks
         where title = 'Promoted deletion terminates recurrence'
           and recurrence_sequence = 1
    ),
    true
);

select lives_ok(
    $$
        select public.api_set_task_completion(
            current_setting('molip.test_promoted_delete_root_id')::uuid,
            true,
            (
                select version
                  from public.tasks
                 where id = current_setting(
                     'molip.test_promoted_delete_root_id'
                 )::uuid
            ),
            'promoted-series-root-complete-key'
        )
    $$,
    'completion promotes the second occurrence to the active series head'
);

select set_config(
    'molip.test_promoted_delete_active_id',
    (
        select recurrence_next_task_id::text
          from public.tasks
         where id =
             current_setting('molip.test_promoted_delete_root_id')::uuid
    ),
    true
);
select set_config(
    'molip.test_promoted_delete_future_id',
    (
        select recurrence_next_task_id::text
          from public.tasks
         where id = current_setting(
             'molip.test_promoted_delete_active_id'
         )::uuid
    ),
    true
);
select set_config(
    'molip.test_promoted_delete_version',
    (
        select version::text
          from public.tasks
         where id = current_setting(
             'molip.test_promoted_delete_active_id'
         )::uuid
    ),
    true
);

select lives_ok(
    $$
        select public.api_delete_task(
            current_setting('molip.test_promoted_delete_active_id')::uuid,
            current_setting('molip.test_promoted_delete_version')::bigint,
            'promoted-series-delete-key'
        )
    $$,
    'deleting a promoted active occurrence terminates the remaining series'
);

select is(
    (
        select recurrence_next_task_id
          from public.tasks
         where id =
             current_setting('molip.test_promoted_delete_root_id')::uuid
    ),
    null::uuid,
    'promoted deletion clears the completed predecessor link'
);

select ok(
    (
        select deleted_at is not null
               and recurrence_next_task_id is null
          from public.tasks
         where id = current_setting(
             'molip.test_promoted_delete_active_id'
         )::uuid
    ),
    'promoted deletion soft-deletes the active occurrence without a stale link'
);

select ok(
    (
        select deleted_at is not null
          from public.tasks
         where id = current_setting(
             'molip.test_promoted_delete_future_id'
         )::uuid
    ),
    'promoted deletion retires its untouched generated future occurrence'
);

select lives_ok(
    $$
        select public.api_delete_task(
            current_setting('molip.test_promoted_delete_active_id')::uuid,
            current_setting('molip.test_promoted_delete_version')::bigint,
            'promoted-series-delete-key'
        )
    $$,
    'a promoted series deletion remains idempotent after link repair'
);

select lives_ok(
    $$
        select public.api_create_task(
            jsonb_build_object(
                'title', 'Touched future deletion protection',
                'scheduled_date', '2039-06-15',
                'repeat_frequency', 'daily',
                'repeat_end_type', 'count',
                'repeat_end_count', 3
            ),
            'touched-future-delete-create-key'
        )
    $$,
    'a recurrence is created for user-touched future protection'
);

select set_config(
    'molip.test_touched_future_root_id',
    (
        select id::text
          from public.tasks
         where title = 'Touched future deletion protection'
           and recurrence_sequence = 1
    ),
    true
);
select set_config(
    'molip.test_touched_future_id',
    (
        select recurrence_next_task_id::text
          from public.tasks
         where id =
             current_setting('molip.test_touched_future_root_id')::uuid
    ),
    true
);

select lives_ok(
    $$
        select public.api_update_task(
            current_setting('molip.test_touched_future_id')::uuid,
            '{"title":"Touched future deletion protection edited"}'::jsonb,
            (
                select version
                  from public.tasks
                 where id =
                     current_setting('molip.test_touched_future_id')::uuid
            ),
            'touched-future-edit-key'
        )
    $$,
    'editing the generated future occurrence makes it user-owned'
);

select throws_ok(
    $$
        select public.api_delete_task(
            current_setting('molip.test_touched_future_root_id')::uuid,
            (
                select version
                  from public.tasks
                 where id = current_setting(
                     'molip.test_touched_future_root_id'
                 )::uuid
            ),
            'touched-future-root-delete-key'
        )
    $$,
    '23505',
    'MOLIP_CONFLICT: A future recurrence occurrence was edited and cannot be deleted implicitly',
    'series termination never silently removes a user-touched future occurrence'
);

select ok(
    (
        select deleted_at is null
          from public.tasks
         where id =
             current_setting('molip.test_touched_future_root_id')::uuid
    )
    and (
        select deleted_at is null
          from public.tasks
         where id = current_setting('molip.test_touched_future_id')::uuid
    ),
    'a rejected user-touched termination leaves both occurrences intact'
);

reset role;

select ok(
    (
        select deleted_at is not null
          from public.tasks
         where id = current_setting(
             'molip.test_delete_guard_preview_id'
         )::uuid
    ),
    'internal preview retirement soft-deletes the obsolete successor'
);

select * from finish();
rollback;
