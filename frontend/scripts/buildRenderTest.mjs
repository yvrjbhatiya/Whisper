import { build, loadEnv } from "vite";
import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const dir = ".whisper-test/assets";
const origin = "https://whisper-mls-test.onrender.com";
const { projectId, apiKey, authDomain, appId, messagingSenderId } =
  JSON.parse(await readFile(".whisper-test/web.json", "utf8"));
assert.equal(projectId, "whisper-test-4adeb");
assert.equal(messagingSenderId, "519441642977");
assert.equal(authDomain, projectId + ".firebaseapp.com");
assert.match(appId, /^1:519441642977:web:[a-f0-9]+$/);
assert.ok(/^AIza[\w-]{35}$/.test(apiKey));
const main = "android/app/src/main/assets";
const config = JSON.parse(await readFile(main + "/capacitor.config.json", "utf8"));
assert.equal(config.server.androidScheme, "https");
assert.ok(!config.server.url);

await build({
  root, mode: "render-test", envDir: false,
  define: {
    "import.meta.env.VITE_GIPHY_KEY": JSON.stringify(loadEnv("render-test", root, "VITE_GIPHY_KEY").VITE_GIPHY_KEY || ""),
    "import.meta.env.VITE_API_URL": JSON.stringify(origin),
    "import.meta.env.VITE_MLS_REQUIRED": JSON.stringify("true"),
    "import.meta.env.VITE_RENDER_TEST_FIREBASE": JSON.stringify({ projectId, apiKey, authDomain, appId, messagingSenderId }),
  },
  build: { outDir: dir + "/public" },
});
const scripts = (await readdir(dir + "/public/assets")).filter(name => name.endsWith(".js"));
const code = (await Promise.all(scripts.map(name => readFile(dir + "/public/assets/" + name, "utf8")))).join("\n");
for (const value of [projectId, apiKey, origin, "/api/mls/v1/directory", "whisper-mls-v1:"]) {
  assert.ok(code.includes(value), "Missing Render test client configuration");
}
for (const value of ["whisper-8efa4", "whisper-593j.onrender.com", "demo-whisper-stage",
  "/probe/directory", "BEGIN PRIVATE KEY", "mongodb+srv://"]) {
  assert.ok(!code.includes(value), "Unexpected production, emulator or server configuration in test client");
}
for (const file of ["capacitor.plugins.json", "public/cordova.js", "public/cordova_plugins.js"]) {
  await copyFile(main + "/" + file, dir + "/" + file);
}
await writeFile(dir + "/capacitor.config.json", JSON.stringify({
  ...config, appId: "com.whisper.chat.mlstest", appName: "Whisper Test",
}));
console.log("Verified isolated Whisper Test client for " + origin);
