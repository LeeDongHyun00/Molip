// Test double for the Antigravity CLI. It mimics the documented print-mode
// envelope (https://antigravity.google/docs/cli/headless/) and is driven by
// FAKE_AGY_MODE. It never calls a model.
import { appendFileSync, readFileSync } from "node:fs";
import process from "node:process";

const args = process.argv.slice(2);
const mode = process.env.FAKE_AGY_MODE ?? "structured";
if (process.env.FAKE_AGY_LOG) {
  const schemaIndex = args.indexOf("--json-schema");
  let schemaParsed = false;
  try {
    JSON.parse(readFileSync(args[schemaIndex + 1], "utf8"));
    schemaParsed = true;
  } catch { /* recorded as false */ }
  appendFileSync(process.env.FAKE_AGY_LOG, `${JSON.stringify({ args, cwd: process.cwd(), schemaParsed })}\n`);
}

if (args[0] === "models") {
  if (mode === "models-none") process.stdout.write("gemini-3.8-flash-medium\nclaude-sonnet-4-6\n");
  else process.stdout.write("Available models:\n  gemini-3.8-flash-medium\n  gemini-3.5-flash-lite\n");
  process.exit(0);
}

const answer = () => JSON.parse(readFileSync(process.env.FAKE_AGY_ANSWER, "utf8"));
const envelope = (fields) =>
  process.stdout.write(`${JSON.stringify({ conversation_id: "c1", duration_seconds: 2, num_turns: 1, usage: { input_tokens: 900, output_tokens: 700, thinking_tokens: 100 }, ...fields })}\n`);

switch (mode) {
  case "structured":
    envelope({ status: "SUCCESS", response: "done", structured_output: answer() });
    break;
  case "fenced":
    process.stderr.write("progress: thinking\n");
    envelope({ status: "SUCCESS", response: `\`\`\`json\n${JSON.stringify(answer())}\n\`\`\`` });
    break;
  case "not-json":
    envelope({ status: "SUCCESS", response: "계획을 만들었습니다." });
    break;
  case "auth":
    process.stderr.write("Error: authentication required. Run agy interactively first.\n");
    process.exit(1);
    break;
  case "quota": {
    // Shape of a real agy 1.4.x answer once the weekly quota is used up.
    const message = "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 152h21m10s.";
    envelope({ status: "ERROR", error: message, response: "" });
    process.stderr.write(`AGY_ERROR: ${JSON.stringify({ short_error: `RESOURCE_EXHAUSTED (code 429): ${message}`, status: "RESOURCE_EXHAUSTED", error_code: 429 })}\n`);
    process.exit(3);
    break;
  }
  case "rate":
    envelope({ status: "ERROR", error: { message: "rate limit exceeded, slow down" } });
    process.exit(1);
    break;
  case "unknown-model":
    process.stderr.write("ERROR unknown model 'x'. Available models: gemini-3.5-flash-lite\n");
    process.exit(1);
    break;
  case "invalid":
    envelope({ status: "INVALID", error: { message: "output did not match schema" } });
    process.exit(1);
    break;
  case "hang":
    setTimeout(() => {}, 60_000);
    break;
  default:
    process.exit(3);
}
