import { build } from "vite";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { readFile, writeFile } from "node:fs/promises";

const root = fileURLToPath(new URL("../../",import.meta.url));
const native = process.argv.includes("--android");
if (process.env.VITE_STAGE_FIREBASE_PROJECT_ID || process.env.VITE_STAGE_FIREBASE_WEB_KEY)
  throw new Error("Only the local Firebase emulator is permitted.");
process.env.VITE_STAGE_AUTH_EMULATOR = "true";
process.env.VITE_MLS_REQUIRED = process.argv.includes("--automatic") ? "true" : "false";
process.env.VITE_GIPHY_KEY = process.argv.includes("--giphy") ? "fixture-only" : "";
const assets = resolve(root,"android/app/build/mlsStage");
const outDir = native ? resolve(assets,"public") : resolve(root,"node_modules/.cache/whisper-mls-stage");
await build({root, mode:"mls-stage",
  build:{outDir,emptyOutDir:true,rollupOptions:{external:[
    "@hpke/chacha20poly1305","@hpke/dhkem-x448","@hpke/ml-kem","@hpke/hybridkem-x-wing",
    "@noble/curves/ed25519.js","@noble/curves/ed448.js","@noble/post-quantum/*",
  ]}},
});
if (native) {
  const config = JSON.parse(await readFile(resolve(root,"capacitor.config.json"),"utf8"));
  if (config.server.url || config.android.loggingBehavior !== "none") throw new Error("Unsafe fixture configuration");
  await writeFile(resolve(assets,"capacitor.config.json"),JSON.stringify(config));
}
