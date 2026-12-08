-- Product metrics for the operator, as aggregate figures only.
--
-- Do not run it against production data before the revised privacy policy
-- takes effect on 2027-01-18: the policy in force until then says stored data
-- is not used to analyze usage. The date is scheduledLegalRevision in
-- src/legalRevisionNotice.ts; if that moves, update it here and in
-- docs/OPERATIONS.md.
--
-- Once the revised policy is in effect, run it in the Supabase SQL editor
-- (read-only). It reads data the service already stores and returns counts
-- and sums, never a user ID, email, or task content: the revised privacy
-- policy promises aggregate figures that cannot identify a person, and
-- nothing is collected for this. Do not add per-user columns, LIMITed
-- samples, or exports of rows here. Definitions are in docs/OPERATIONS.md.
-- CI runs this file against the migrated schema of a local test database;
-- the date above only applies to production data.
--
-- "Active" means the person created or completed a task, or focused, in the
-- window. Background jobs (recurrence, carry-over) touch updated_at, so it is
-- deliberately not used.

with windows(label, since) as (
    values
        ('last_7_days', now() - interval '7 days'),
        ('last_30_days', now() - interval '30 days'),
        ('all_time', '-infinity'::timestamptz)
),
activity(user_id, at) as (
    select user_id, created_at from public.tasks
    union all
    select user_id, completed_at from public.tasks where completed_at is not null
    union all
    select user_id, started_at from public.timer_segments
),
metrics(metric, label, value) as (
    select 'accounts_created', w.label,
           (select count(*) from public.profiles p where p.created_at >= w.since)::numeric
      from windows w
    union all
    select 'active_users', w.label,
           (select count(distinct a.user_id) from activity a where a.at >= w.since)::numeric
      from windows w
    union all
    select 'tasks_created', w.label,
           (select count(*) from public.tasks t where t.created_at >= w.since)::numeric
      from windows w
    union all
    select 'tasks_completed', w.label,
           (select count(*) from public.tasks t
             where t.completed_at is not null and t.completed_at >= w.since)::numeric
      from windows w
    union all
    select 'focus_sessions', w.label,
           (select count(*) from public.timers tm where tm.started_at >= w.since)::numeric
      from windows w
    union all
    select 'focus_hours', w.label,
           (select round(coalesce(sum(extract(epoch from (s.ended_at - s.started_at))), 0)
                         / 3600.0, 1)
              from public.timer_segments s where s.started_at >= w.since)
      from windows w
    union all
    select 'plan_generations', w.label,
           (select count(*) from public.plan_generation_requests g
             where g.status = 'completed' and g.created_at >= w.since)::numeric
      from windows w
    union all
    select 'plan_input_tokens', w.label,
           (select coalesce(sum(g.input_tokens), 0) from public.plan_generation_requests g
             where g.status = 'completed' and g.created_at >= w.since)::numeric
      from windows w
    union all
    select 'plan_output_tokens', w.label,
           (select coalesce(sum(g.output_tokens), 0) from public.plan_generation_requests g
             where g.status = 'completed' and g.created_at >= w.since)::numeric
      from windows w
)
select metric,
       max(value) filter (where label = 'last_7_days') as last_7_days,
       max(value) filter (where label = 'last_30_days') as last_30_days,
       max(value) filter (where label = 'all_time') as all_time
  from metrics
 group by metric
 order by array_position(
     array[
         'accounts_created', 'active_users', 'tasks_created', 'tasks_completed',
         'focus_sessions', 'focus_hours', 'plan_generations', 'plan_input_tokens',
         'plan_output_tokens'
     ],
     metric
 );
