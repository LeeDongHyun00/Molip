import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
const model = JSON.parse(await readFile(new URL("../src/plan-import/model.json", import.meta.url)));
const directory = new URL("../public/models/", import.meta.url);
const target = new URL("plan-model.wasm", directory);
const lockPath = new URL("../extensions/molip/model-lock.json", import.meta.url);
let lock;
try { lock = JSON.parse(await readFile(lockPath)); } catch { /* Initial vendor operation writes the checksum. */ }
const hash = (data) => createHash("sha256").update(data).digest("hex");
try { const local = await readFile(target); if (lock?.url === model.model_lib && hash(local) === lock.sha256) process.exit(0); } catch { /* Fetch the pinned runtime. */ }
const response = await fetch(model.model_lib);
if (!response.ok) throw Error(`Model runtime download failed: ${response.status}`);
const bytes = Buffer.from(await response.arrayBuffer());
if (bytes.subarray(0, 4).toString("hex") !== "0061736d") throw Error("Expected a WebAssembly file");
const digest = hash(bytes);
if (lock && (lock.url !== model.model_lib || lock.sha256 !== digest)) throw Error("Pinned model runtime checksum mismatch");
await mkdir(directory, { recursive: true }); await writeFile(target, bytes);
if (!lock) await writeFile(lockPath, JSON.stringify({ url: model.model_lib, sha256: digest, bytes: bytes.length }, null, 2) + "\n");
console.log(`Bundled local model runtime: ${bytes.length} bytes`);
