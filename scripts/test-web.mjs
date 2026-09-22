import { spawnSync } from "node:child_process";
import { readdir } from "node:fs/promises";

const webTestFiles = (await readdir("tests"))
  .filter((name) =>
    name.endsWith(".test.mjs") && name !== "legal-prerender-dist.test.mjs"
  )
  .sort()
  .map((name) => `tests/${name}`);

if (webTestFiles.length === 0) {
  throw new Error("No web test files were found.");
}

const result = spawnSync(process.execPath, ["--test", ...webTestFiles], {
  stdio: "inherit",
});
if (result.error) throw result.error;
if (result.signal) {
  throw new Error(`Web test runner exited from signal ${result.signal}.`);
}
process.exitCode = result.status ?? 1;
