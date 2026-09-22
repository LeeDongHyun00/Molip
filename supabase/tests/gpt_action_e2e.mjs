import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

// Deliberate fault injection belongs only in an explicitly selected local stack.
const container = process.env.MOLIP_TEST_DB_CONTAINER;
const base = new URL(
  process.env.MOLIP_TEST_API_URL ??
    "http://127.0.0.1:54321/functions/v1/api/api/v1/",
);
assert.match(container ?? "", /^supabase_db_[A-Za-z0-9_.-]+$/);
assert.ok(
  ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname),
  "local API only",
);
assert.equal(base.protocol, "http:");
const tag = randomUUID().replaceAll("-", "");
const client = `qa-${tag}`;
const otherClient = `other-${tag}`;
const users = [randomUUID(), randomUUID(), randomUUID()];
const tokens = users.map(() =>
  `molip_at_${randomUUID().replaceAll("-", "")}${tag}`
);
const otherToken = `molip_at_other_${tag}${tag}`;
const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
function sql(source) {
  try {
    return execFileSync("docker", [
      "exec",
      "-i",
      container,
      "psql",
      "-X",
      "-qAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "postgres",
      "-d",
      "postgres",
    ], {
      input: source,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
  } catch {
    // Do not print SQL, synthetic tokens, or raw request bodies in CI artifacts.
    throw new Error("Isolated GPT fixture SQL failed");
  }
}
function body() {
  return {
    request_id: randomUUID(),
    project: { name: "Isolated release QA", color: "#B38600" },
    stages: ["Decide", "Build", "Verify"].map((title) => ({
      title,
      start_date: null,
      target_date: null,
      tasks: [{
        title: `${title} deliverable`,
        estimate_minutes: 5,
        priority: 3,
        scheduled_date: null,
      }],
    })),
  };
}
async function request(payload, token = tokens[0]) {
  const response = await fetch(new URL("gpt/roadmaps", base), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  return { status: response.status, data: await response.json() };
}
const count = () =>
  Number(
    sql(
      `select count(*) from public.projects where user_id in (${
        users.map(quote).join(",")
      })`,
    ),
  );
async function rejected(label, payload, token, status) {
  const before = count();
  const result = await request(payload, token);
  assert.equal(result.status, status, label);
  assert.ok(
    !JSON.stringify(result.data).includes("QA release injected failure"),
    "internal error stays private",
  );
  assert.equal(count(), before, `${label}: no project created`);
  console.log(`PASS ${label}: HTTP ${status}, no write`);
}

// Refuse to replace another test or developer's endpoint configuration.
assert.equal(
  sql("select count(*) from public.oauth_action_endpoint_clients"),
  "0",
  "dedicated empty fixture stack required",
);
try {
  sql(
    `insert into public.oauth_action_clients(client_id,client_secret_hash,client_name,redirect_uri)
    values (${
      quote(client)
    },public._molip_oauth_hash('local-fixture-secret-only-01234567890123456789'),'Release QA','https://chat.openai.com/aip/g-qa/oauth/callback'),
    (${
      quote(otherClient)
    },public._molip_oauth_hash('other-fixture-secret-only-01234567890123456789'),'Other QA','https://chat.openai.com/aip/g-other-qa/oauth/callback');
    insert into public.oauth_action_endpoint_clients(endpoint,client_id) values ('gpt.roadmaps.create',${
      quote(client)
    });`,
  );
  users.forEach((user, index) =>
    sql(`
    insert into auth.users(id,email,raw_app_meta_data) values (${quote(user)},${
      quote(`${user}@example.invalid`)
    },'{"provider":"google","providers":["google"]}');
    ${
      index < 2
        ? `insert into public.account_consents(user_id,terms_version,privacy_version,locale,age_confirmed_14_plus,terms_accepted,privacy_acknowledged)
      values (${quote(user)},'2026-08-02','2026-08-02','en',true,true,true);`
        : ""
    }
    with g as (insert into public.oauth_action_grants(user_id,client_id) values (${
      quote(user)
    },${quote(client)}) returning grant_id)
    insert into public.oauth_action_access_tokens(token_hash,grant_id,expires_at)
    select public._molip_oauth_hash(${
      quote(tokens[index])
    }),grant_id,now()+interval '1 hour' from g;`)
  );
  sql(
    `with g as (insert into public.oauth_action_grants(user_id,client_id) values (${
      quote(users[0])
    },${quote(otherClient)}) returning grant_id)
    insert into public.oauth_action_access_tokens(token_hash,grant_id,expires_at)
    select public._molip_oauth_hash(${
      quote(otherToken)
    }),grant_id,now()+interval '1 hour' from g;`,
  );
  await rejected("missing connection", body(), null, 401);
  await rejected("fabricated token", body(), `molip_at_${tag}unknown`, 401);
  await rejected("other client audience", body(), otherToken, 401);
  await rejected("missing legal consent", body(), tokens[2], 403);
  const initial = body();
  const saved = await request(initial);
  assert.equal(saved.status, 201);
  assert.deepEqual(saved.data.created, { stages: 3, tasks: 3 });
  assert.match(saved.data.project.id, /^[0-9a-f-]{36}$/);
  assert.equal(
    sql(
      `select count(*) from public.roadmap_stages where project_id=${
        quote(saved.data.project.id)
      }`,
    ),
    "3",
  );
  assert.equal(
    sql(
      `select count(*) from public.tasks where project_id=${
        quote(saved.data.project.id)
      } and scheduled_date is null`,
    ),
    "3",
  );
  console.log(
    "PASS atomic save: HTTP 201, 1 project / 3 stages / 3 tasks, null dates",
  );
  // Discard the first receipt at the consumer boundary, then retry identical bytes.
  // This validates HTTP replay; it is not a ChatGPT response-drop simulation.
  const replay = await request(initial);
  assert.deepEqual(replay, saved);
  assert.equal(count(), 1);
  console.log("PASS identical HTTP replay: same receipt, no duplicate");
  const changed = structuredClone(initial);
  changed.project.name = "Changed";
  await rejected("conflicting request ID", changed, tokens[0], 409);
  const secondUser = await request(initial, tokens[1]);
  assert.equal(secondUser.status, 201);
  assert.notEqual(secondUser.data.project.id, saved.data.project.id);
  assert.equal(
    sql(
      `select user_id from public.projects where id=${
        quote(secondUser.data.project.id)
      }`,
    ),
    users[1],
  );
  const hidden = sql(
    `begin; set local role authenticated; select set_config('request.jwt.claims',${
      quote(JSON.stringify({ sub: users[1], role: "authenticated" }))
    },true);
    select count(*) from public.projects where id=${
      quote(saved.data.project.id)
    }; rollback;`,
  ).split("\n").at(-1);
  assert.equal(hidden, "0");
  console.log(
    "PASS account isolation: same request ID is user-bound; guessed project hidden by RLS",
  );
  const invalid = body();
  invalid.stages[2].tasks[0].title = "";
  await rejected("invalid final task", invalid, tokens[0], 422);
  const oversized = body();
  oversized.stages[0].tasks[0].notes = "x".repeat(70_000);
  await rejected("oversize body", oversized, tokens[0], 413);
  const tooMany = body();
  tooMany.stages = Array.from(
    { length: 5 },
    () => ({
      title: "Bounded stage",
      tasks: Array.from({ length: 21 }, () => ({ title: "Task" })),
    }),
  );
  await rejected("more than 100 tasks", tooMany, tokens[0], 422);
  for (const [code, status] of [["23514", 422], ["XX000", 500]]) {
    sql(
      `create function public.qa_release_abort_task() returns trigger language plpgsql as $$ begin
      if new.title = 'QA_RELEASE_ROLLBACK_SENTINEL' then raise exception using errcode='${code}', message='QA release injected failure'; end if; return new; end; $$;
      create trigger qa_release_abort_task before insert on public.tasks for each row execute function public.qa_release_abort_task();`,
    );
    try {
      const fault = body();
      fault.stages[2].tasks[0].title = "QA_RELEASE_ROLLBACK_SENTINEL";
      await rejected(
        `late database failure ${status} rolls back`,
        fault,
        tokens[0],
        status,
      );
      assert.equal(
        sql(
          `select count(*) from public.idempotency_keys where key=${
            quote(fault.request_id)
          }`,
        ),
        "0",
      );
    } finally {
      sql(
        "drop trigger qa_release_abort_task on public.tasks; drop function public.qa_release_abort_task();",
      );
    }
  }
  for (let index = 0; index < 9; index += 1) {
    assert.equal((await request(body())).status, 201);
  }
  await rejected("hourly import limit", body(), tokens[0], 429);
  sql(
    `update public.oauth_action_access_tokens set expires_at=now()-interval '1 second' where token_hash=public._molip_oauth_hash(${
      quote(tokens[0])
    });`,
  );
  await rejected("expired token", body(), tokens[0], 401);
  sql(
    `update public.oauth_action_access_tokens set expires_at=now()+interval '1 hour' where token_hash=public._molip_oauth_hash(${
      quote(tokens[0])
    });
    update public.oauth_action_grants set revoked_at=now() where user_id=${
      quote(users[0])
    } and client_id=${quote(client)};`,
  );
  await rejected("revoked grant", body(), tokens[0], 401);
  sql(
    `update public.oauth_action_clients set enabled=false where client_id=${
      quote(client)
    };`,
  );
  await rejected("disabled client", body(), tokens[1], 401);
} finally {
  sql(
    `delete from public.oauth_action_endpoint_clients where client_id=${
      quote(client)
    };
    delete from auth.users where id in (${users.map(quote).join(",")});
    delete from public.oauth_action_clients where client_id in (${
      quote(client)
    },${quote(otherClient)});`,
  );
}
