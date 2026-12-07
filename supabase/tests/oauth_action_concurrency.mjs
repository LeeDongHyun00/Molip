import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const container = process.env.MOLIP_TEST_DB_CONTAINER ?? "supabase_db_molip";
const timeoutMs = Number(process.env.MOLIP_CONCURRENCY_TIMEOUT_MS ?? 10_000);

if (!/^supabase_db_[A-Za-z0-9_.-]+$/.test(container)) {
  throw new Error(
    "MOLIP_TEST_DB_CONTAINER must name a local Supabase database container",
  );
}

const fixtures = Object.freeze({
  clientId: "molip-concurrency-client",
  clientSecret: "molip_secret_concurrency_012345678901234567890123456789",
  redirectUri:
    "https://chat.openai.com/aip/g-concurrency-test/oauth/callback",
  refreshToken: "molip_rt_concurrency_012345678901234567890123456789",
  saveAccessToken: "molip_at_concurrency_012345678901234567890123456789",
  exchangeFirstCode:
    "molip_code_concurrency_exchange_first_01234567890123456789",
  exchangeSecondCode:
    "molip_code_concurrency_exchange_second_0123456789012345678",
  refreshUser: "d0111111-1111-4111-8111-111111111111",
  exchangeUser: "d0222222-2222-4222-8222-222222222222",
  saveUser: "d0333333-3333-4333-8333-333333333333",
  claimFirstUser: "d0444444-4444-4444-8444-444444444444",
  claimSecondUser: "d0555555-5555-4555-8555-555555555555",
  exchangeFirstAuthorization: "e0111111-1111-4111-8111-111111111111",
  exchangeSecondAuthorization: "e0222222-2222-4222-8222-222222222222",
  claimAuthorization: "e0333333-3333-4333-8333-333333333333",
});

const sessions = new Set();

function psqlArgs(onErrorStop = true) {
  return [
    "exec",
    "-i",
    container,
    "psql",
    "-X",
    "-qAt",
    "-v",
    `ON_ERROR_STOP=${onErrorStop ? "1" : "0"}`,
    "-U",
    "postgres",
    "-d",
    "postgres",
  ];
}

function sql(sqlText) {
  const result = spawnSync("docker", psqlArgs(), {
    encoding: "utf8",
    input: `${sqlText.trim()}\n`,
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      [
        `psql exited with status ${result.status}`,
        result.stdout?.trim(),
        result.stderr?.trim(),
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  return result.stdout.trim();
}

class PsqlSession {
  constructor(applicationName) {
    this.applicationName = applicationName;
    this.stdout = "";
    this.stderr = "";
    this.cursor = 0;
    this.sequence = 0;
    this.waiters = new Set();
    this.child = spawn("docker", psqlArgs(false), {
      stdio: ["pipe", "pipe", "pipe"],
    });
    sessions.add(this);

    this.child.stdout.setEncoding("utf8");
    this.child.stderr.setEncoding("utf8");
    this.child.stdout.on("data", (chunk) => {
      this.stdout += chunk;
      this.#notify();
    });
    this.child.stderr.on("data", (chunk) => {
      this.stderr += chunk;
      this.#notify();
    });
    this.child.on("exit", () => this.#notify());
  }

  #notify() {
    for (const wake of this.waiters) wake();
    this.waiters.clear();
  }

  async start() {
    const output = await this.run(
      `select set_config('application_name', '${this.applicationName}', false)`,
    );
    assert.equal(output, this.applicationName);
    return this;
  }

  async run(statement) {
    assert.equal(
      this.child.exitCode,
      null,
      `${this.applicationName} psql session has already exited`,
    );
    const marker = `__MOLIP_${process.pid}_${this.sequence++}__`;
    const start = this.cursor;
    this.child.stdin.write(`${statement.trim()};\n\\echo ${marker}\n`);

    const deadline = Date.now() + timeoutMs;
    while (!this.stdout.includes(marker, start)) {
      if (this.child.exitCode !== null) {
        throw new Error(
          `${this.applicationName} exited before ${marker}\n${this.stderr}`,
        );
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(
          `${this.applicationName} timed out waiting for ${marker}\n${this.stderr}`,
        );
      }
      await Promise.race([
        new Promise((resolve) => this.waiters.add(resolve)),
        delay(Math.min(remaining, 100)),
      ]);
    }

    const end = this.stdout.indexOf(marker, start);
    const output = this.stdout.slice(start, end).trim();
    this.cursor = end + marker.length;
    return output;
  }

  async close() {
    if (this.child.exitCode === null) {
      this.child.stdin.end("\\quit\n");
      await Promise.race([
        new Promise((resolve) => this.child.once("exit", resolve)),
        delay(1_000),
      ]);
    }
    if (this.child.exitCode === null) this.child.kill("SIGKILL");
    sessions.delete(this);
  }
}

function parseResult(output) {
  const lines = output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  assert.ok(lines.length > 0, "expected a JSON result from the database");
  return JSON.parse(lines.at(-1));
}

function activity(applicationName) {
  const value = sql(`
    select jsonb_build_object(
      'state', activity.state,
      'wait_event_type', activity.wait_event_type,
      'wait_event', activity.wait_event
    )
      from pg_catalog.pg_stat_activity as activity
     where activity.datname = current_database()
       and activity.application_name = '${applicationName}'
  `);
  return value ? JSON.parse(value) : null;
}

async function waitForDatabaseLock(applicationName) {
  const deadline = Date.now() + timeoutMs;
  let lastActivity = null;
  while (Date.now() < deadline) {
    lastActivity = activity(applicationName);
    if (
      lastActivity?.state === "active" &&
      lastActivity?.wait_event_type === "Lock"
    ) {
      return lastActivity;
    }
    await delay(50);
  }
  throw new Error(
    `${applicationName} never entered a database Lock wait; last activity: ${JSON.stringify(lastActivity)}`,
  );
}

async function lockedRace(name, firstStatement, secondStatement) {
  const first = await new PsqlSession(`${name}_first`).start();
  const second = await new PsqlSession(`${name}_second`).start();
  try {
    const firstResult = parseResult(
      await first.run(`begin; select ${firstStatement}`),
    );
    const secondPending = second
      .run(`begin; select ${secondStatement}`)
      .then(parseResult);

    const lock = await waitForDatabaseLock(second.applicationName);
    assert.equal(lock.wait_event_type, "Lock");

    await first.run("commit");
    const secondResult = await secondPending;
    await second.run("commit");
    return { firstResult, secondResult, lock };
  } finally {
    await Promise.allSettled([
      first.run("rollback").catch(() => {}),
      second.run("rollback").catch(() => {}),
    ]);
    await Promise.all([first.close(), second.close()]);
  }
}

function setup() {
  sql(`
    begin;

    drop schema if exists molip_concurrency_test cascade;
    delete from public.oauth_action_endpoint_clients
     where client_id = '${fixtures.clientId}';
    delete from public.oauth_action_clients
     where client_id = '${fixtures.clientId}';
    delete from auth.users
     where id in (
       '${fixtures.refreshUser}',
       '${fixtures.exchangeUser}',
       '${fixtures.saveUser}',
       '${fixtures.claimFirstUser}',
       '${fixtures.claimSecondUser}'
     );

    insert into auth.users(id, email, raw_app_meta_data)
    values
      (
        '${fixtures.refreshUser}',
        'concurrency-refresh@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
      ),
      (
        '${fixtures.exchangeUser}',
        'concurrency-exchange@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
      ),
      (
        '${fixtures.saveUser}',
        'concurrency-save@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
      ),
      (
        '${fixtures.claimFirstUser}',
        'concurrency-claim-first@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
      ),
      (
        '${fixtures.claimSecondUser}',
        'concurrency-claim-second@example.com',
        '{"provider":"google","providers":["google"]}'::jsonb
      );

    insert into public.account_consents(
      user_id,
      terms_version,
      privacy_version,
      locale,
      age_confirmed_14_plus,
      terms_accepted,
      privacy_acknowledged
    ) values (
      '${fixtures.saveUser}',
      public._molip_current_legal_version(),
      public._molip_current_legal_version(),
      'en',
      true,
      true,
      true
    );

    insert into public.oauth_action_clients(
      client_id,
      client_secret_hash,
      client_name,
      redirect_uri
    ) values (
      '${fixtures.clientId}',
      public._molip_oauth_hash('${fixtures.clientSecret}'),
      'Molip concurrency test client',
      '${fixtures.redirectUri}'
    );

    insert into public.oauth_action_endpoint_clients(endpoint, client_id)
    values ('gpt.roadmaps.create', '${fixtures.clientId}')
    on conflict (endpoint) do update
      set client_id = excluded.client_id;

    with refresh_grant as (
      insert into public.oauth_action_grants(user_id, client_id)
      values ('${fixtures.refreshUser}', '${fixtures.clientId}')
      returning grant_id, expires_at
    ), refresh_access as (
      insert into public.oauth_action_access_tokens(
        token_hash,
        grant_id,
        expires_at
      )
      select
        public._molip_oauth_hash('molip_at_concurrency_refresh_initial'),
        refresh_grant.grant_id,
        clock_timestamp() + interval '1 hour'
      from refresh_grant
    )
    insert into public.oauth_action_refresh_tokens(
      token_hash,
      grant_id,
      expires_at
    )
    select
      public._molip_oauth_hash('${fixtures.refreshToken}'),
      refresh_grant.grant_id,
      refresh_grant.expires_at
    from refresh_grant;

    with save_grant as (
      insert into public.oauth_action_grants(user_id, client_id)
      values ('${fixtures.saveUser}', '${fixtures.clientId}')
      returning grant_id
    )
    insert into public.oauth_action_access_tokens(
      token_hash,
      grant_id,
      expires_at
    )
    select
      public._molip_oauth_hash('${fixtures.saveAccessToken}'),
      save_grant.grant_id,
      clock_timestamp() + interval '1 hour'
    from save_grant;

    insert into public.oauth_action_authorizations(
      authorization_id,
      client_id,
      redirect_uri,
      state,
      scope,
      user_id,
      status,
      authorization_code_hash,
      decided_at,
      code_expires_at
    ) values (
      '${fixtures.exchangeFirstAuthorization}',
      '${fixtures.clientId}',
      '${fixtures.redirectUri}',
      'exchange-first-state',
      'roadmap.write',
      '${fixtures.exchangeUser}',
      'approved',
      public._molip_oauth_hash('${fixtures.exchangeFirstCode}'),
      clock_timestamp(),
      clock_timestamp() + interval '5 minutes'
    );

    insert into public.oauth_action_authorizations(
      authorization_id,
      client_id,
      redirect_uri,
      state,
      scope
    ) values (
      '${fixtures.claimAuthorization}',
      '${fixtures.clientId}',
      '${fixtures.redirectUri}',
      'claim-race-state',
      'roadmap.write'
    );

    create schema molip_concurrency_test;

    create function molip_concurrency_test.refresh()
    returns jsonb
    language plpgsql
    set search_path = pg_catalog, public
    as \$function\$
    begin
      return jsonb_build_object(
        'kind', 'ok',
        'body', public.api_oauth_refresh_access_token(
          '${fixtures.clientId}',
          '${fixtures.clientSecret}',
          '${fixtures.refreshToken}',
          'roadmap.write'
        )
      );
    exception when others then
      return jsonb_build_object(
        'kind', 'error',
        'sqlstate', sqlstate,
        'message', sqlerrm
      );
    end;
    \$function\$;

    create function molip_concurrency_test.exchange(code text)
    returns jsonb
    language plpgsql
    set search_path = pg_catalog, public
    as \$function\$
    begin
      return jsonb_build_object(
        'kind', 'ok',
        'body', public.api_oauth_exchange_authorization_code(
          '${fixtures.clientId}',
          '${fixtures.clientSecret}',
          code,
          '${fixtures.redirectUri}',
          null
        )
      );
    exception when others then
      return jsonb_build_object(
        'kind', 'error',
        'sqlstate', sqlstate,
        'message', sqlerrm
      );
    end;
    \$function\$;

    create function molip_concurrency_test.disconnect(target_user uuid)
    returns jsonb
    language plpgsql
    set search_path = pg_catalog, public
    as \$function\$
    begin
      perform set_config(
        'request.jwt.claims',
        jsonb_build_object(
          'sub', target_user,
          'role', 'authenticated',
          'app_metadata', jsonb_build_object(
            'provider', 'google',
            'providers', jsonb_build_array('google')
          )
        )::text,
        true
      );
      return jsonb_build_object(
        'kind', 'ok',
        'body', public.api_oauth_revoke_action_grant(
          '${fixtures.clientId}'
        )
      );
    exception when others then
      return jsonb_build_object(
        'kind', 'error',
        'sqlstate', sqlstate,
        'message', sqlerrm
      );
    end;
    \$function\$;

    create function molip_concurrency_test.save()
    returns jsonb
    language plpgsql
    set search_path = pg_catalog, public
    as \$function\$
    begin
      return jsonb_build_object(
        'kind', 'ok',
        'body', public.api_import_gpt_roadmap_oauth(
          '${fixtures.saveAccessToken}',
          '{
            "project":{"name":"Concurrent roadmap"},
            "stages":[{
              "title":"Only stage",
              "tasks":[{"title":"Only task"}]
            }]
          }'::jsonb,
          'concurrent-request-id-0001'
        )
      );
    exception when others then
      return jsonb_build_object(
        'kind', 'error',
        'sqlstate', sqlstate,
        'message', sqlerrm
      );
    end;
    \$function\$;

    create function molip_concurrency_test.authorization_details(
      target_user uuid
    )
    returns jsonb
    language plpgsql
    set search_path = pg_catalog, public
    as \$function\$
    begin
      perform set_config(
        'request.jwt.claims',
        jsonb_build_object(
          'sub', target_user,
          'role', 'authenticated',
          'app_metadata', jsonb_build_object(
            'provider', 'google',
            'providers', jsonb_build_array('google')
          )
        )::text,
        true
      );
      return jsonb_build_object(
        'kind', 'ok',
        'body', public.api_oauth_authorization_details(
          '${fixtures.claimAuthorization}'
        )
      );
    exception when others then
      return jsonb_build_object(
        'kind', 'error',
        'sqlstate', sqlstate,
        'message', sqlerrm
      );
    end;
    \$function\$;

    commit;
  `);
}

function assertIsolatedDatabase() {
  const endpointClient = sql(`
    select coalesce(
      (
        select binding.client_id
          from public.oauth_action_endpoint_clients as binding
         where binding.endpoint = 'gpt.roadmaps.create'
      ),
      ''
    )
  `);
  if (endpointClient && endpointClient !== fixtures.clientId) {
    throw new Error(
      [
        "The concurrency suite requires a freshly reset local Supabase DB.",
        `Refusing to replace the existing GPT endpoint binding for ${endpointClient}.`,
      ].join(" "),
    );
  }
}

function cleanup() {
  sql(`
    begin;
    drop schema if exists molip_concurrency_test cascade;
    delete from public.oauth_action_endpoint_clients
     where client_id = '${fixtures.clientId}';
    delete from public.oauth_action_clients
     where client_id = '${fixtures.clientId}';
    delete from auth.users
     where id in (
       '${fixtures.refreshUser}',
       '${fixtures.exchangeUser}',
       '${fixtures.saveUser}',
       '${fixtures.claimFirstUser}',
       '${fixtures.claimSecondUser}'
     );
    commit;
  `);
}

async function testRefreshReplayRace() {
  const outcome = await lockedRace(
    "molip_refresh_race",
    "molip_concurrency_test.refresh()",
    "molip_concurrency_test.refresh()",
  );
  assert.equal(outcome.firstResult.kind, "ok");
  assert.equal(outcome.firstResult.body.token_type, "Bearer");
  assert.deepEqual(outcome.secondResult, {
    kind: "ok",
    body: { error: "invalid_grant" },
  });

  const state = JSON.parse(
    sql(`
      select jsonb_build_object(
        'active_grants', count(*) filter (where grant_row.revoked_at is null),
        'access_tokens', (
          select count(*)
            from public.oauth_action_access_tokens as access_row
           where access_row.grant_id = any(array_agg(grant_row.grant_id))
        ),
        'refresh_tokens', (
          select count(*)
            from public.oauth_action_refresh_tokens as refresh_row
           where refresh_row.grant_id = any(array_agg(grant_row.grant_id))
        )
      )
        from public.oauth_action_grants as grant_row
       where grant_row.user_id = '${fixtures.refreshUser}'
         and grant_row.client_id = '${fixtures.clientId}'
    `),
  );
  assert.deepEqual(state, {
    active_grants: 0,
    access_tokens: 0,
    refresh_tokens: 0,
  });
  console.log("ok - concurrent refresh replay revokes the complete token family");
}

async function testExchangeThenDisconnectRace() {
  const outcome = await lockedRace(
    "molip_exchange_wins",
    `molip_concurrency_test.exchange('${fixtures.exchangeFirstCode}')`,
    `molip_concurrency_test.disconnect('${fixtures.exchangeUser}')`,
  );
  assert.equal(outcome.firstResult.kind, "ok");
  assert.equal(outcome.firstResult.body.token_type, "Bearer");
  assert.deepEqual(outcome.secondResult, {
    kind: "ok",
    body: { disconnected: true },
  });

  const state = JSON.parse(
    sql(`
      select jsonb_build_object(
        'authorization_status', (
          select auth_request.status
            from public.oauth_action_authorizations as auth_request
           where auth_request.authorization_id =
             '${fixtures.exchangeFirstAuthorization}'
        ),
        'active_grants', count(*) filter (where grant_row.revoked_at is null),
        'access_tokens', (
          select count(*)
            from public.oauth_action_access_tokens as access_row
            join public.oauth_action_grants as token_grant
              on token_grant.grant_id = access_row.grant_id
           where token_grant.user_id = '${fixtures.exchangeUser}'
             and token_grant.client_id = '${fixtures.clientId}'
        ),
        'refresh_tokens', (
          select count(*)
            from public.oauth_action_refresh_tokens as refresh_row
            join public.oauth_action_grants as token_grant
              on token_grant.grant_id = refresh_row.grant_id
           where token_grant.user_id = '${fixtures.exchangeUser}'
             and token_grant.client_id = '${fixtures.clientId}'
        )
      )
        from public.oauth_action_grants as grant_row
       where grant_row.user_id = '${fixtures.exchangeUser}'
         and grant_row.client_id = '${fixtures.clientId}'
    `),
  );
  assert.deepEqual(state, {
    authorization_status: "consumed",
    active_grants: 0,
    access_tokens: 0,
    refresh_tokens: 0,
  });
  console.log("ok - disconnect following exchange revokes newly issued tokens");
}

function insertSecondExchangeAuthorization() {
  sql(`
    insert into public.oauth_action_authorizations(
      authorization_id,
      client_id,
      redirect_uri,
      state,
      scope,
      user_id,
      status,
      authorization_code_hash,
      decided_at,
      code_expires_at
    ) values (
      '${fixtures.exchangeSecondAuthorization}',
      '${fixtures.clientId}',
      '${fixtures.redirectUri}',
      'exchange-second-state',
      'roadmap.write',
      '${fixtures.exchangeUser}',
      'approved',
      public._molip_oauth_hash('${fixtures.exchangeSecondCode}'),
      clock_timestamp(),
      clock_timestamp() + interval '5 minutes'
    )
  `);
}

async function testDisconnectThenExchangeRace() {
  insertSecondExchangeAuthorization();
  const outcome = await lockedRace(
    "molip_disconnect_wins",
    `molip_concurrency_test.disconnect('${fixtures.exchangeUser}')`,
    `molip_concurrency_test.exchange('${fixtures.exchangeSecondCode}')`,
  );
  assert.deepEqual(outcome.firstResult, {
    kind: "ok",
    body: { disconnected: true },
  });
  assert.deepEqual(outcome.secondResult, {
    kind: "error",
    sqlstate: "P0001",
    message: "MOLIP_OAUTH_INVALID_GRANT: Authorization grant is invalid or expired",
  });

  const state = JSON.parse(
    sql(`
      select jsonb_build_object(
        'authorization_exists', exists(
          select 1
            from public.oauth_action_authorizations as auth_request
           where auth_request.authorization_id =
             '${fixtures.exchangeSecondAuthorization}'
        ),
        'active_grants', count(*) filter (where grant_row.revoked_at is null),
        'access_tokens', (
          select count(*)
            from public.oauth_action_access_tokens as access_row
            join public.oauth_action_grants as token_grant
              on token_grant.grant_id = access_row.grant_id
           where token_grant.user_id = '${fixtures.exchangeUser}'
             and token_grant.client_id = '${fixtures.clientId}'
        ),
        'refresh_tokens', (
          select count(*)
            from public.oauth_action_refresh_tokens as refresh_row
            join public.oauth_action_grants as token_grant
              on token_grant.grant_id = refresh_row.grant_id
           where token_grant.user_id = '${fixtures.exchangeUser}'
             and token_grant.client_id = '${fixtures.clientId}'
        )
      )
        from public.oauth_action_grants as grant_row
       where grant_row.user_id = '${fixtures.exchangeUser}'
         and grant_row.client_id = '${fixtures.clientId}'
    `),
  );
  assert.deepEqual(state, {
    authorization_exists: false,
    active_grants: 0,
    access_tokens: 0,
    refresh_tokens: 0,
  });
  console.log("ok - exchange following disconnect cannot recreate the grant");
}

async function testSameRequestIdRace() {
  const outcome = await lockedRace(
    "molip_save_race",
    "molip_concurrency_test.save()",
    "molip_concurrency_test.save()",
  );
  assert.equal(outcome.firstResult.kind, "ok");
  assert.deepEqual(outcome.secondResult, outcome.firstResult);

  const state = JSON.parse(
    sql(`
      select jsonb_build_object(
        'projects', count(distinct project.id),
        'stages', count(distinct stage.id),
        'tasks', count(distinct task_row.id),
        'idempotency_rows', (
          select count(*)
            from public.idempotency_keys as item
           where item.user_id = '${fixtures.saveUser}'
             and item.key = 'concurrent-request-id-0001'
        )
      )
        from public.projects as project
        left join public.roadmap_stages as stage
          on stage.project_id = project.id
        left join public.tasks as task_row
          on task_row.roadmap_stage_id = stage.id
       where project.user_id = '${fixtures.saveUser}'
         and project.name = 'Concurrent roadmap'
    `),
  );
  assert.deepEqual(state, {
    projects: 1,
    stages: 1,
    tasks: 1,
    idempotency_rows: 1,
  });
  console.log("ok - concurrent identical request_id saves create one graph");
}

async function testAuthorizationClaimRace() {
  const outcome = await lockedRace(
    "molip_claim_race",
    `molip_concurrency_test.authorization_details('${fixtures.claimFirstUser}')`,
    `molip_concurrency_test.authorization_details('${fixtures.claimSecondUser}')`,
  );
  assert.equal(outcome.firstResult.kind, "ok");
  assert.equal(
    outcome.firstResult.body.user.id,
    fixtures.claimFirstUser,
  );
  assert.deepEqual(outcome.secondResult, {
    kind: "error",
    sqlstate: "P0002",
    message: "MOLIP_NOT_FOUND: OAuth authorization request",
  });

  const owner = sql(`
    select auth_request.user_id
      from public.oauth_action_authorizations as auth_request
     where auth_request.authorization_id = '${fixtures.claimAuthorization}'
  `);
  assert.equal(owner, fixtures.claimFirstUser);
  console.log("ok - one authorization_id can be claimed by only one account");
}

let setupComplete = false;
try {
  assertIsolatedDatabase();
  setup();
  setupComplete = true;
  await testRefreshReplayRace();
  await testExchangeThenDisconnectRace();
  await testDisconnectThenExchangeRace();
  await testSameRequestIdRace();
  await testAuthorizationClaimRace();
  console.log("1..5");
} finally {
  await Promise.allSettled([...sessions].map((session) => session.close()));
  if (setupComplete) cleanup();
}
