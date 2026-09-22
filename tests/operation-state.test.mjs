import assert from "node:assert/strict";
import test from "node:test";

import { createServer } from "vite";

let vite;
let createBusyOperationRegistry;

test.before(async () => {
  vite = await createServer({
    appType: "custom",
    logLevel: "silent",
    server: { middlewareMode: true },
  });
  ({ createBusyOperationRegistry } = await vite.ssrLoadModule(
    "/src/operationState.ts",
  ));
});

test.after(async () => {
  await vite.close();
});

test("busy state remains active until every overlapping operation finishes", () => {
  const operations = createBusyOperationRegistry();
  const first = operations.begin();
  const second = operations.begin();

  assert.equal(operations.isBusy(), true);
  assert.equal(operations.finish(first), true);
  assert.equal(operations.isBusy(), true);
  assert.equal(operations.finish(second), false);
  assert.equal(operations.isBusy(), false);
});

test("clearing account-scoped operations makes stale completions harmless", () => {
  const operations = createBusyOperationRegistry();
  const stale = operations.begin();

  operations.clear();

  assert.equal(operations.finish(stale), false);
  assert.equal(operations.isBusy(), false);
});
