// Prints a new VAPID key pair and dispatch secret for Web Push reminders.
//
//   node scripts/generate-push-keys.mjs
//
// The three values go to standard output only; nothing is written to disk.
// Enter them straight into the Supabase Edge Function secrets, and the
// dispatch secret into Vault as molip_push_dispatch_secret as well, then clear
// the terminal. Never save, commit or paste them anywhere else. The steps are
// in docs/PUSH_REMINDERS.md.

import process from "node:process";

function base64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/**
 * Returns the three secrets in the formats the Edge Function accepts: an
 * uncompressed P-256 public key (65 bytes), its private scalar (32 bytes) and
 * 32 random bytes, all unpadded base64url.
 */
export async function generatePushKeys(webCrypto = globalThis.crypto) {
  const pair = await webCrypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicKey = new Uint8Array(await webCrypto.subtle.exportKey("raw", pair.publicKey));
  const privateKey = await webCrypto.subtle.exportKey("jwk", pair.privateKey);
  return {
    PUSH_VAPID_PUBLIC_KEY: base64Url(publicKey),
    PUSH_VAPID_PRIVATE_KEY: String(privateKey.d),
    PUSH_DISPATCH_SECRET: base64Url(webCrypto.getRandomValues(new Uint8Array(32))),
  };
}

async function main() {
  const keys = await generatePushKeys();
  for (const [name, value] of Object.entries(keys)) {
    process.stdout.write(`${name}=${value}\n`);
  }
  process.stderr.write(
    "\nSet all three as Supabase Edge Function secrets and store PUSH_DISPATCH_SECRET in Vault\n" +
      "as molip_push_dispatch_secret. Do not save, commit or paste these values anywhere else.\n" +
      "Changing the VAPID keys later makes every device turn reminders on again.\n",
  );
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) await main();
