-- Keep the timer write capability visible on the final public completion RPC.
-- The delegated implementation also sets it, but the outer recurrence
-- lookahead wrapper is the security boundary inspected by schema tests.

create or replace function public.api_set_task_completion(
    task_id uuid,
    completed boolean,
    base_version bigint,
    key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_user uuid := public._molip_require_user();
    v_response jsonb;
    v_next_id uuid;
begin
    perform pg_catalog.set_config(
        'molip.timer_write_protocol',
        'revisioned-v2',
        true
    );
    v_response :=
        public._molip_api_set_task_completion_before_lookahead(
            task_id,
            completed,
            base_version,
            key
        );

    if completed and v_response ->> 'completed_at' is not null then
        begin
            v_next_id := nullif(
                v_response ->> 'next_occurrence_id',
                ''
            )::uuid;
        exception when invalid_text_representation then
            v_next_id := null;
        end;
        if v_next_id is not null then
            update public.tasks as task_row
               set recurrence_materialized = false
             where task_row.id = v_next_id
               and task_row.user_id = v_user
               and task_row.recurrence_materialized;
            perform public._molip_sync_task_successor(
                v_user,
                v_next_id
            );
        end if;
    end if;

    return public._molip_task_json(
        v_user,
        task_id,
        clock_timestamp()
    );
end;
$$;

revoke all on function public.api_set_task_completion(
    uuid,
    boolean,
    bigint,
    text
) from public, anon;
grant execute on function public.api_set_task_completion(
    uuid,
    boolean,
    bigint,
    text
) to authenticated;
