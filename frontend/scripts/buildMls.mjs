import { build, loadEnv } from "vite";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../",import.meta.url));
process.chdir(root);
const env = loadEnv("production",root);
if (env.VITE_STAGE_AUTH_EMULATOR || env.VITE_STAGE_FIREBASE_PROJECT_ID || env.VITE_STAGE_FIREBASE_WEB_KEY ||
    env.VITE_RENDER_TEST_FIREBASE || env.VITE_MLS_REQUIRED && env.VITE_MLS_REQUIRED !== "true" ||
    process.env.NODE_ENV && process.env.NODE_ENV !== "production")
  throw Error("Remove development, fixture and MLS opt-out settings before building the release client.");
const origin = new URL(env.VITE_API_URL || "https://whisper-593j.onrender.com");
if (origin.href !== "https://whisper-593j.onrender.com/")
  throw Error("Main Whisper must use the approved production origin. Use build:render-test for Whisper Test.");
process.env.VITE_API_URL = origin.origin;
process.env.VITE_MLS_REQUIRED = "true";
await build({root,mode:"production"});
await import("../tests/checkReleaseBoundary.mjs");
const names = await readdir("dist/assets");
const scripts = await Promise.all(names.filter(name=>name.endsWith(".js")).map(name=>readFile("dist/assets/"+name,"utf8")));
for(const marker of [origin.origin,"whisper-8efa4.firebaseapp.com","/api/mls/v1/directory","whisper-mls-v1:","/api/mls/v1/"]) {
  if(!scripts.some(script=>script.includes(marker))) throw Error("Incomplete MLS client build");
}
const files = {};
for (const file of ["index.html", "offline-shell.js", ...names.map(name=>"assets/"+name)]) {
  files[file] = createHash("sha256").update(await readFile("dist/"+file)).digest("hex");
}
await writeFile("dist/whisper-mls-release.json",JSON.stringify({protocol:"mls-v1",project:"whisper-8efa4",origin:origin.origin,files}));
console.log("Verified MLS-only messaging build for "+origin.origin);
