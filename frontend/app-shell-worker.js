/* global __WHISPER_SHELL__ */
const { cache, files } = __WHISPER_SHELL__;
const worker = globalThis;
const root = new URL("./", worker.registration.scope);
const entry = new URL("index.html", root).href;
const assets = new Set(files.map((file) => new URL(file, root).href));

worker.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cache).then((store) =>
    store.addAll([...assets].map((url) => new Request(url, { cache: "reload", credentials: "omit" }))),
  ));
});

worker.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith("whisper-shell-") && key !== cache).map((key) => caches.delete(key)),
  )));
});

worker.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("Authorization")) return;
  const url = new URL(request.url);
  const navigation = request.mode === "navigate" && (url.pathname === root.pathname || url.pathname === new URL(entry).pathname)
    && url.origin === root.origin;
  if (!navigation && !assets.has(url.href)) return;
  event.respondWith(caches.open(cache).then(async (store) =>
    await store.match(navigation ? entry : url.href) || fetch(request),
  ));
});
