import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const projectRoot = new URL("../", import.meta.url);

// The constants are read as text: the Edge module is Deno code and src/api.ts
// needs a Vite build, and neither may change shape without this test noticing.
async function numericConstant(path, name) {
  const source = await readFile(new URL(path, projectRoot), "utf8");
  const match = new RegExp(`^export const ${name} = ([0-9_]+);$`, "m")
    .exec(source);
  assert.ok(match, `${path} must export ${name} as a number literal`);
  return Number(match[1].replaceAll("_", ""));
}

test("the Edge Function gives up on Auth and PostgREST before the web gives up on it", async () => {
  const budget = await numericConstant(
    "supabase/functions/_shared/upstream-deadline.ts",
    "UPSTREAM_REQUEST_BUDGET_MS",
  );
  const perCall = await numericConstant(
    "supabase/functions/_shared/upstream-deadline.ts",
    "UPSTREAM_CALL_TIMEOUT_MS",
  );
  const web = await numericConstant("src/api.ts", "DEFAULT_REQUEST_TIMEOUT_MS");

  assert.ok(budget > 0 && perCall > 0 && web > 0);
  // Two seconds cover the work after the last upstream call: mapping the
  // error, logging it, and the trip back to the browser.
  assert.ok(
    budget + 2_000 <= web,
    `the ${budget} ms upstream budget must end 2 s before the ${web} ms web timeout`,
  );
  assert.ok(
    perCall <= budget,
    `one ${perCall} ms call must fit in the ${budget} ms budget`,
  );
});
