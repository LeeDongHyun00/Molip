-- Web Push reminders, part 2: the scheduler. Once an operator switches
-- dispatch on, pg_cron runs _molip_push_dispatch_tick() every minute: it
-- applies the Edge Function's answers to earlier batches, claims the next
-- batch (20261207100000_push_reminders.sql) and posts it with pg_net. The
-- Edge Function's address and shared secret live only in Vault, as
-- molip_push_dispatch_url and molip_push_dispatch_secret.
--
-- Ships dark: this migration schedules only the hourly retention job. The
-- per-minute job exists between _molip_set_push_dispatch(true) and
-- _molip_set_push_dispatch(false), and the tick writes nothing and sends
-- nothing while dispatch is off or either Vault secret is missing.

create extension if not exists pg_net with schema extensions;

-- Returns the dispatch address and secret, or nulls unless both exist and look
-- right: an https URL ending in the internal dispatch route, and a secret of at
-- least 43 base64url characters (32 random bytes), which also keeps line
-- breaks out of the request header.
create or replace function public._molip_push_dispatch_target(
    out target_url text,
    out target_secret text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
    select secret.decrypted_secret
      into target_url
      from vault.decrypted_secrets as secret
     where secret.name = 'molip_push_dispatch_url';
    select secret.decrypted_secret
      into target_secret
      from vault.decrypted_secrets as secret
     where secret.name = 'molip_push_dispatch_secret';
    if target_url is null
       or target_url !~ '^https://[^/?#[:space:]]+(/[^?#[:space:]]*)?/internal/push/dispatch$'
       or target_secret is null
       or target_secret !~ '^[A-Za-z0-9_-]{43,}$'
    then
        target_url := null;
        target_secret := null;
    end if;
end;
$$;

-- One run applies every answered or overdue batch, then posts at most one new
-- batch. pg_cron never starts a job while its previous run is still going.
create or replace function public._molip_push_dispatch_tick()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_now timestamptz := clock_timestamp();
    v_enabled boolean;
    v_batch_limit integer;
    v_url text;
    v_secret text;
    v_batch record;
    v_response record;
    v_settled integer := 0;
    v_body jsonb;
    v_request_id bigint;
begin
    select setting.dispatch_enabled, setting.batch_limit
      into v_enabled, v_batch_limit
      from public.push_reminder_settings as setting
     where setting.id;
    if v_enabled is distinct from true then
        return jsonb_build_object('status', 'disabled');
    end if;

    select target.target_url, target.target_secret
      into v_url, v_secret
      from public._molip_push_dispatch_target() as target;
    if v_url is null or v_secret is null then
        return jsonb_build_object('status', 'unconfigured');
    end if;

    for v_batch in
        select batch.id, batch.net_request_id, batch.created_at
          from public.push_dispatch_batches as batch
         where batch.status = 'posted'
         order by batch.created_at, batch.id
    loop
        select response.status_code,
               response.content,
               response.timed_out,
               response.error_msg
          into v_response
          from net._http_response as response
         where response.id = v_batch.net_request_id;
        if found then
            perform public._molip_push_apply_results(
                v_batch.id,
                v_response.status_code,
                v_response.content,
                coalesce(v_response.timed_out, false)
                    or v_response.error_msg is not null,
                v_now
            );
            v_settled := v_settled + 1;
        elsif v_batch.created_at <= v_now - interval '3 minutes' then
            -- pg_net gives up after 30 seconds, so a batch still without a
            -- response after three minutes will never get one.
            perform public._molip_push_apply_results(
                v_batch.id,
                null,
                null,
                true,
                v_now
            );
            v_settled := v_settled + 1;
        end if;
    end loop;

    v_body := public._molip_push_claim_batch(v_now, v_batch_limit);
    if v_body is null then
        return jsonb_build_object('status', 'idle', 'settled', v_settled);
    end if;

    -- The Edge Function stops starting pushes after 20 seconds, well inside
    -- this limit, so a timeout here means the answer was lost, not that
    -- messages are still going out.
    v_request_id := net.http_post(
        url := v_url,
        body := v_body,
        headers := jsonb_build_object(
            'content-type', 'application/json',
            'x-molip-dispatch-secret', v_secret
        ),
        timeout_milliseconds := 30000
    );
    update public.push_dispatch_batches as batch
       set net_request_id = v_request_id
     where batch.id = (v_body ->> 'batch_id')::uuid;

    return jsonb_build_object(
        'status', 'posted',
        'settled', v_settled,
        'messages', jsonb_array_length(v_body -> 'messages')
    );
end;
$$;

-- The operator's switch, run in the SQL editor:
--   select public._molip_set_push_dispatch(true);  -- after both Vault secrets exist
--   select public._molip_set_push_dispatch(false);
-- pg_cron replaces a job of the same name, so repeated calls keep one job.
create or replace function public._molip_set_push_dispatch(p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_url text;
    v_secret text;
begin
    if p_enabled is null then
        raise exception using
            errcode = '22023',
            message = 'MOLIP_VALIDATION: enabled must be true or false';
    end if;
    if p_enabled then
        select target.target_url, target.target_secret
          into v_url, v_secret
          from public._molip_push_dispatch_target() as target;
        if v_url is null or v_secret is null then
            raise exception using
                errcode = '22023',
                message = 'MOLIP_VALIDATION: create valid Vault secrets molip_push_dispatch_url and molip_push_dispatch_secret first';
        end if;
    end if;

    insert into public.push_reminder_settings(id, dispatch_enabled)
    values (true, p_enabled)
    on conflict (id) do update
        set dispatch_enabled = excluded.dispatch_enabled,
            updated_at = clock_timestamp();

    if p_enabled then
        perform cron.schedule(
            'molip-push-dispatch',
            '* * * * *',
            'select public._molip_push_dispatch_tick();'
        );
    elsif exists (
        select 1
          from cron.job as job
         where job.jobname = 'molip-push-dispatch'
    ) then
        perform cron.unschedule('molip-push-dispatch');
    end if;

    return jsonb_build_object(
        'dispatch_enabled', p_enabled,
        'scheduled', exists (
            select 1
              from cron.job as job
             where job.jobname = 'molip-push-dispatch'
        )
    );
end;
$$;

-- The per-minute job would add 1,440 rows a day to pg_cron's run history.
-- Runs of the tick older than a day are removed, matched by command so the
-- history of an unscheduled job goes too.
create or replace function public._molip_purge_push_cron_history()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_deleted bigint := 0;
begin
    -- pg_cron runs both statements of the hourly retention command in one
    -- transaction. Any error here (for example a privilege the hosted
    -- database withholds on cron.job_run_details) is caught, so it cannot
    -- roll back the feature data purge that ran just before.
    begin
        delete from cron.job_run_details as details
         where details.runid in (
             select old.runid
               from cron.job_run_details as old
              where old.command = 'select public._molip_push_dispatch_tick();'
                and coalesce(old.end_time, old.start_time)
                    < clock_timestamp() - interval '1 day'
              order by old.runid
              limit 50000
         );
        get diagnostics v_deleted = row_count;
    exception
        when others then
            raise warning 'molip: push cron history was not purged (SQLSTATE %)', sqlstate;
            return jsonb_build_object('job_run_details', 0, 'skipped', sqlstate);
    end;
    return jsonb_build_object('job_run_details', v_deleted);
end;
$$;

revoke all on function public._molip_push_dispatch_target()
    from public, anon, authenticated, service_role;
revoke all on function public._molip_push_dispatch_tick()
    from public, anon, authenticated, service_role;
revoke all on function public._molip_set_push_dispatch(boolean)
    from public, anon, authenticated, service_role;
revoke all on function public._molip_purge_push_cron_history()
    from public, anon, authenticated, service_role;

comment on function public._molip_push_dispatch_tick() is
    'Per-minute push dispatch: applies answered batches, then posts at most one new batch through pg_net. A no-op while dispatch is off.';
comment on function public._molip_set_push_dispatch(boolean) is
    'Operator switch for push reminder dispatch: schedules or removes the molip-push-dispatch job.';
comment on function public._molip_purge_push_cron_history() is
    'Best-effort removal of molip-push-dispatch run history older than one day.';

-- Named schedules are replaced in place, so rerunning cannot add a second job.
-- Pushes are not scheduled here; see _molip_set_push_dispatch.
select cron.schedule(
    'molip-feature-data-retention',
    '47 * * * *',
    $command$select public._molip_purge_expired_feature_data(); select public._molip_purge_push_cron_history();$command$
);
