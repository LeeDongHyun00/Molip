import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

// Runs the operator metrics query in PostgreSQL WASM against a minimal fixture
// with the real column names. CI also runs it against the fully migrated schema.
const sql = await readFile("supabase/ops/product_metrics.sql", "utf8");

const alice = "a1111111-1111-4111-8111-111111111111";
const bob = "b2222222-2222-4222-8222-222222222222";
const carol = "c3333333-3333-4333-8333-333333333333";

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create table public.profiles(id uuid primary key, created_at timestamptz not null);
    create table public.tasks(
      id serial primary key, user_id uuid not null, title text not null,
      created_at timestamptz not null, completed_at timestamptz
    );
    create table public.timers(id serial primary key, user_id uuid not null, started_at timestamptz not null);
    create table public.timer_segments(
      id serial primary key, user_id uuid not null,
      started_at timestamptz not null, ended_at timestamptz not null
    );
    create table public.plan_generation_requests(
      id serial primary key, user_id uuid not null, status text not null,
      created_at timestamptz not null, input_tokens integer, output_tokens integer
    );
    insert into public.profiles values
      ('${alice}', now() - interval '2 days'),
      ('${bob}', now() - interval '20 days'),
      ('${carol}', now() - interval '90 days');
    insert into public.tasks(user_id, title, created_at, completed_at) values
      ('${alice}', 'secret alice task', now() - interval '1 day', now() - interval '1 hour'),
      ('${bob}', 'secret bob task', now() - interval '15 days', null),
      ('${carol}', 'secret carol task', now() - interval '80 days', now() - interval '3 days');
    insert into public.timers(user_id, started_at) values
      ('${alice}', now() - interval '1 day'),
      ('${carol}', now() - interval '40 days');
    insert into public.timer_segments(user_id, started_at, ended_at) values
      ('${alice}', now() - interval '1 day', now() - interval '1 day' + interval '90 minutes'),
      ('${carol}', now() - interval '40 days', now() - interval '40 days' + interval '30 minutes');
    insert into public.plan_generation_requests(user_id, status, created_at, input_tokens, output_tokens) values
      ('${alice}', 'completed', now() - interval '1 day', 1200, 800),
      ('${alice}', 'released', now() - interval '1 day', null, null),
      ('${bob}', 'completed', now() - interval '25 days', 1000, 500);
  `);
  return db;
}

test("product metrics aggregate per window and never return row data", async () => {
  const db = await fixture();
  try {
    const result = await db.query(sql);
    assert.deepEqual(
      result.fields.map((field) => field.name),
      ["metric", "last_7_days", "last_30_days", "all_time"],
    );
    const byMetric = Object.fromEntries(
      result.rows.map((row) => [
        row.metric,
        [row.last_7_days, row.last_30_days, row.all_time].map(Number),
      ]),
    );
    assert.deepEqual(byMetric, {
      accounts_created: [1, 2, 3],
      // Carol completed a task 3 days ago, so she counts as active this week.
      active_users: [2, 3, 3],
      tasks_created: [1, 2, 3],
      tasks_completed: [2, 2, 2],
      focus_sessions: [1, 1, 2],
      focus_hours: [1.5, 1.5, 2],
      plan_generations: [1, 2, 2],
      plan_input_tokens: [1200, 2200, 2200],
      plan_output_tokens: [800, 1300, 1300],
    });
    const serialized = JSON.stringify(result.rows);
    for (const leak of [alice, bob, carol, "secret"]) {
      assert.ok(!serialized.includes(leak), `${leak} leaked into the metrics output`);
    }
  } finally {
    await db.close();
  }
});

test("the metrics query reads no identifying or free-text columns", () => {
  const code = sql.replace(/--.*$/gm, "");
  for (const column of ["email", "title", "notes", "response", "name"]) {
    assert.doesNotMatch(code, new RegExp(`\\b${column}\\b`), `${column} must not be read`);
  }
  assert.doesNotMatch(code, /\blimit\b/i, "no row samples");
});
