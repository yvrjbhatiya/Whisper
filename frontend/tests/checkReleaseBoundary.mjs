import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

const markers = ["/probe/directory", "demo-whisper-stage", "/mls-socket", "whisper-mls-probe"];
const forbidden = ["whisper-test-4adeb", "whisper-mls-test.onrender.com", "mongodb+srv://", "FIREBASE_SERVICE_ACCOUNT_JSON"];

async function inspect(path) {
  const directory = new URL(path, import.meta.url);
  const scripts = (await readdir(directory)).filter(file => file.endsWith(".js"));
  assert.ok(scripts.length, "Build the frontend before checking the release boundary");
  const found = new Set();
  for (const file of scripts) {
    const source = await readFile(new URL(file,directory),"utf8");
    assert.ok(!forbidden.some(value => source.includes(value)), "Test or server configuration in " + file);
    assert.ok(!/-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(source), "Private key marker in " + file);
    for (const marker of markers) if (source.includes(marker)) found.add(marker);
  }
  return found;
}

assert.deepEqual(await inspect("../dist/assets/"), new Set(), "Local fixture markers in production build");
if (process.argv.includes("--compare-staging")) {
  assert.deepEqual(await inspect("../node_modules/.cache/whisper-mls-stage/assets/"), new Set(markers),
    "Expected staging markers missing from the local positive control");
}
console.log("Passed frontend build marker checks");
