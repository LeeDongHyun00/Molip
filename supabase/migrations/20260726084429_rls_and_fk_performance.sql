-- Supabase MCP recorded this migration as version 20260726084429.
-- Optimize user-scoped RLS evaluation and add complete covering indexes for
-- composite foreign keys. These changes preserve the existing authorization
-- semantics while avoiding per-row auth.uid() evaluation at scale.

create index if not exists tasks_project_owner_fk_idx
    on public.tasks(project_id, user_id);

create index if not exists timers_task_owner_fk_idx
    on public.timers(task_id, user_id);

create index if not exists timer_segments_task_owner_fk_idx
    on public.timer_segments(task_id, user_id);

create index if not exists timer_segments_timer_owner_fk_idx
    on public.timer_segments(timer_id, user_id, task_id);

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
for select to authenticated
using (id = (select auth.uid()));

drop policy if exists projects_select_own on public.projects;
create policy projects_select_own on public.projects
for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists projects_update_own on public.projects;
create policy projects_update_own on public.projects
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists projects_delete_own on public.projects;
create policy projects_delete_own on public.projects
for delete to authenticated
using (user_id = (select auth.uid()));

drop policy if exists tasks_select_own on public.tasks;
create policy tasks_select_own on public.tasks
for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists tasks_update_own on public.tasks;
create policy tasks_update_own on public.tasks
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists timers_select_own on public.timers;
create policy timers_select_own on public.timers
for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists timer_segments_select_own on public.timer_segments;
create policy timer_segments_select_own on public.timer_segments
for select to authenticated
using (user_id = (select auth.uid()));
