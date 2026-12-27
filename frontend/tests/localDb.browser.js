import { indexedDbAdapter } from "../src/lib/localDb/indexedDb";
import { legacyHistoryKey, migrateHistory } from "../src/lib/localDb/migrate";
import { openRepository } from "../src/lib/localDb/repository";
import { searchCachedMessages } from "../src/lib/localSearch";
import { attachmentCacheUsage, ATTACHMENT_CACHE_LIMIT, cacheAttachment, cachedAttachment, clearCachedAttachments,
  downloadAttachment, loadCachedAttachment, removeCachedAttachment, setAttachmentAccount } from "../src/lib/attachmentCache";

function equal(actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
}

async function rejects(action) {
  try { await action(); } catch { return; }
  throw new Error("Expected the operation to reject.");
}

async function verify() {
  const name = `whisper-test-${crypto.randomUUID()}`;
  const adapter = indexedDbAdapter(name);
  const secondTab = indexedDbAdapter(name);
  try {
    const alice = await openRepository(adapter, "alice", "first");
    const bob = await openRepository(adapter, "bob", "second");
    const tab = await openRepository(secondTab, "alice", "unused");
    const time = "2026-12-26T00:00:00.000Z";
    const message = (id, room = "room") => ({ _id: id, room, timestamp: time, userId: "alice", text: id });
    const pending = { ...message("pending"), clientMessageId: "client", pendingState: "sending" };
    await alice.replaceConversations([{ name: "room", unreadCount: 3 }]);
    await alice.saveProfiles([{ id: "alice", username: "Alice" }]);
    await alice.replaceRequests([{ name: "new-room", direction: "incoming" }]);
    await alice.putPending(pending, 100);
    await alice.saveMessages("room", [{ ...message("2"), attachment: { id: "photo" } }, message("4")], {
      checkpoint: { nextCursor: "history-key" },
    });
    const legacy = new Map([[legacyHistoryKey("alice"), JSON.stringify({
      room: { messages: [message("1"), { ...message("2"), text: "old" }, message("3", "wrong-room"), pending] },
    })], [legacyHistoryKey("bob"), "{}"]]);
    await migrateHistory(alice, "alice", { getItem: (key) => legacy.get(key), removeItem: (key) => legacy.delete(key) });
    equal(legacy.has(legacyHistoryKey("alice")), false);
    equal(legacy.has(legacyHistoryKey("bob")), true);
    equal((await alice.recentMessages("room", 3)).map((row) => row.text), ["1", "2", "4"]);
    equal((await alice.attachments("room")).map((row) => row.id), ["photo"]);
    equal((await alice.readHistoryPage("room")).messages.map((row) => row._id), ["2", "4"]);
    equal((await alice.olderMessages("room", message("4"), 1)).messages.map((row) => row._id), ["2"]);
    await alice.saveMessages("room", [message("1")], { before: "history-key", checkpoint: { nextCursor: null } });
    equal((await tab.readHistoryPage("room", "history-key")).messages.map((row) => row._id), ["1"]);
    equal((await tab.readInbox()).conversations[0].unreadCount, 3);
    equal((await tab.readInbox()).profiles[0].username, "Alice");
    equal((await tab.readInbox()).requests[0].name, "new-room");
    equal((await tab.pendingByStatus("sending"))[0].clientMessageId, "client");
    equal(await bob.readInbox(), { conversations: [], profiles: [], requests: [], pending: [] });

    await alice.saveMessages("room", [{ ...message("5"), clientMessageId: "client", deliveredTo: ["bob"] }]);
    equal(await alice.pendingByStatus("sending"), []);
    equal(alice.messageStatus((await alice.messagesByClientId("client"))[0]), "delivered");
    await bob.saveMessages("room", [message("bob")]);
    adapter.close();
    equal((await alice.recentMessages("room", 1))[0]._id, "5");
    await alice.enqueueOutbox([{ job: { id: "upload", room: "room", queuedAt: 1 }, chunks: ["aGVsbG8="] }]);
    await adapter.purge({ account: "alice", preservePending: true });
    await rejects(() => tab.saveMessages("room", [message("stray")]));
    await rejects(() => tab.recentMessages("room"));
    const fresh = await openRepository(adapter, "alice", "new-generation");
    equal(await fresh.recentMessages("room"), []);
    equal(await fresh.getCheckpoint("room", "history"), null);
    equal((await fresh.outboxEntries()).map((job) => job.id), ["upload"]);
    equal((await fresh.outboxMedia("upload")).map((part) => part.base64), ["aGVsbG8="]);
    equal(await bob.outboxEntries(), []);
    equal((await bob.recentMessages("room"))[0]._id, "bob");
    await adapter.purge({ account: "alice" });
    const afterDeletion = await openRepository(adapter, "alice", "deleted-generation");
    equal(await afterDeletion.outboxEntries(), []);
  } finally {
    adapter.close();
    secondTab.close();
    indexedDB.deleteDatabase(name);
  }
}

async function verifyUpgrade() {
  const name = `whisper-upgrade-test-${crypto.randomUUID()}`;
  const adapter = indexedDbAdapter(name);
  try {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        const accounts = request.result.createObjectStore("accounts", { keyPath: "account" });
        accounts.add({ account: "alice", generation: "before" });
        const rows = request.result.createObjectStore("records", { keyPath: ["account", "kind", "scope", "id"] });
        rows.createIndex("timeline", ["account", "kind", "scope", "order", "id"]);
        rows.add({ account: "alice", kind: "pending", scope: "room", order: 0, id: "one", tag: "failed",
          data: { clientMessageId: "one", room: "room", pendingState: "failed", userId: "alice" } });
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
    const alice = await openRepository(adapter, "alice", "unused");
    equal((await alice.pendingByStatus("failed"))[0].clientMessageId, "one");
    await rejects(() => adapter.apply({
      account: "alice", generation: "before",
      deletes: [{ kind: "pending" }],
      puts: [{ kind: "invalid", scope: "", order: 0, tag: "", data: {} }],
    }));
    equal((await alice.pendingByStatus("failed"))[0].clientMessageId, "one");
  } finally {
    adapter.close();
    indexedDB.deleteDatabase(name);
  }
}

async function verifyOutbox() {
  const name = `whisper-outbox-test-${crypto.randomUUID()}`;
  const adapter = indexedDbAdapter(name);
  const second = indexedDbAdapter(name);
  try {
    const alice = await openRepository(adapter, "alice", "first");
    const job = { id: "send", room: "room", queuedAt: 100, mediaParts: 2, state: "pending", command: { kind: "attachment" } };
    const chunks = ["A".repeat(131072), "YQ=="];
    await alice.enqueueOutbox([{ job, chunks }]);
    adapter.close();
    const reopened = await openRepository(second, "alice", "unused");
    equal(await reopened.outboxEntries(), [{ ...job, sequence: 100 }]);
    equal((await reopened.outboxMedia("send")).map((row) => row.base64), chunks);
    equal((await alice.outboxLease("one", 100, 200)).acquired, true);
    equal((await reopened.outboxLease("two", 101, 201)).acquired, false);
    equal((await reopened.outboxLease("two", 201, 301)).acquired, true);
    await alice.outboxLease("one", 205, 0);
    equal((await alice.outboxLease("one", 206, 306)).acquired, false);
    const message = { _id: "confirmed", room: "room", userId: "alice", clientMessageId: "send", readBy: ["peer"], __v: 2 };
    await reopened.finishOutbox(job, message);
    await reopened.saveMessages("room", [{ ...message, readBy: [], __v: 0 }]);
    equal(await reopened.outboxEntries(), []);
    equal(await reopened.outboxMedia("send"), []);
    equal((await reopened.recentMessages("room"))[0].readBy, ["peer"]);
    await reopened.enqueueOutbox([{ job: { ...job, id: "later", queuedAt: 80 }, chunks: [] }]);
    equal((await reopened.outboxEntries())[0].sequence, 101);
    await adapter.purge({ account: "alice" });
    await rejects(() => reopened.enqueueOutbox([{ job, chunks }]));
  } finally {
    adapter.close();
    second.close();
    indexedDB.deleteDatabase(name);
  }
}

async function verifyChatSync() {
  const name = `whisper-sync-test-${crypto.randomUUID()}`;
  const adapter = indexedDbAdapter(name);
  const second = indexedDbAdapter(name);
  const rows = { profiles: [], rooms: [{ name: "room", unreadCount: 3 }], removedProfiles: [] };
  const message = (id, data = {}) => ({ _id: id, room: "room", timestamp: "2026-12-26T00:00:00Z", ...data });
  try {
    const alice = await openRepository(adapter, "alice", "first");
    const tab = await openRepository(second, "alice", "unused");
    const bob = await openRepository(second, "bob", "other");
    equal(await alice.applyChatSync(await alice.chatSyncState(), {
      ...rows, reset: true, cursor: "start", head: { room: "room", messages: [message("1")], nextCursor: "older" },
    }, new Set()), true);
    const start = await tab.chatSyncState();
    const previous = await alice.chatSyncState();
    await alice.enqueueOutbox([{ job: { id: "pending", room: "room", queuedAt: 10, command: { kind: "text" } }, chunks: [] }]);
    equal(await alice.applyChatSync(previous, {
      ...rows, cursor: "newer", messages: [
        { message: message("1", { readBy: ["bob"] }), append: false },
        { message: message("2"), append: true },
        { message: message("0"), append: false },
      ],
    }, new Set()), true);
    equal(await tab.applyChatSync(start, { ...rows, reset: true, cursor: "stale" }, new Set()), false);
    equal((await tab.chatSyncState()).cursor, "newer");
    equal((await tab.recentMessages("room")).map((row) => row._id), ["1", "2"]);
    equal((await tab.readHistoryPage("room")).messages[0].readBy, ["bob"]);
    equal((await bob.chatSyncState()).cursor, null);
    equal(await tab.applyChatSync(await tab.chatSyncState(), {
      ...rows, rooms: [], revokedNames: new Set(["room"]), cursor: "revoked",
    }, new Set(["room"])), true);
    equal(await alice.recentMessages("room"), []);
    equal((await alice.readInbox()).conversations, []);
    equal((await alice.outboxEntries()).map((row) => row.id), ["pending"]);
  } finally {
    adapter.close();
    second.close();
    indexedDB.deleteDatabase(name);
  }
}

async function verifyCachedSearch() {
  const name = `whisper-search-test-${crypto.randomUUID()}`;
  const adapter = indexedDbAdapter(name);
  try {
    const alice = await openRepository(adapter, "alice", "first");
    const bob = await openRepository(adapter, "bob", "second");
    const messages = Array.from({ length: 120 }, (_, index) => ({
      _id: String(index).padStart(4, "0"),
      room: "chat",
      timestamp: new Date(1767000000000 + index * 1000).toISOString(),
      text: index === 0 || index === 119 ? "Offline needle" : "Other",
    }));
    await alice.saveMessages("chat", messages);
    const results = [];
    for await (const rows of searchCachedMessages(alice, ["chat"], "needle", { chat: true })) results.push(...rows);
    equal(results.map((row) => row._id), ["0119", "0000"]);
    const other = [];
    for await (const rows of searchCachedMessages(bob, ["chat"], "needle", { chat: true })) other.push(...rows);
    equal(other, []);
  } finally {
    adapter.close();
    indexedDB.deleteDatabase(name);
  }
}

async function verifyMediaCache() {
  const account = "media-fixture";
  const request = indexedDB.open("whisper-downloads", 1);
  const legacy = await new Promise((resolve, reject) => {
    request.onupgradeneeded = () => request.result.createObjectStore("files")
      .put(new Blob(["legacy"]), JSON.stringify([account, "legacy"]));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  legacy.close();
  const adapter = indexedDbAdapter(`whisper-media-outbox-${crypto.randomUUID()}`);
  const store = await openRepository(adapter, account, "fixture");
  await store.enqueueOutbox([{ job: { id: "queued", room: "chat", queuedAt: 1, mediaParts: 1 }, chunks: ["AQI="] }]);
  setAttachmentAccount(account);
  equal(await (await loadCachedAttachment(account, "legacy")).text(), "legacy");
  equal(await attachmentCacheUsage(account), { bytes: 6, count: 1 });
  let fetches = 0;
  const fetchFile = async () => {
    fetches++;
    return new Response("file", { headers: { "Content-Length": "4", "Content-Type": "text/plain" } });
  };
  const progress = [];
  const [first, second] = await Promise.all([
    downloadAttachment(account, "file", fetchFile, (...report) => progress.push(report)),
    downloadAttachment(account, "file", fetchFile),
  ]);
  equal([fetches, await first.text(), await second.text(), progress], [1, "file", "file", [[4, 4]]]);
  await rejects(() => downloadAttachment(account, "retry", async () => { throw new Error("Interrupted"); }));
  equal(await (await downloadAttachment(account, "retry", fetchFile)).text(), "file");
  await cacheAttachment(account, "file:preview", new Blob(["small"]));
  await removeCachedAttachment(account, "file");
  equal(await loadCachedAttachment(account, "file:preview"), null);
  equal(await loadCachedAttachment(account, "file"), null);
  let switched = false;
  const switchOnWrite = () => {
    if (!cachedAttachment(account, "account-switch")) return;
    switched = true;
    setAttachmentAccount("other-account");
  };
  window.addEventListener("whisper-attachment-cache", switchOnWrite);
  try { await rejects(() => downloadAttachment(account, "account-switch", fetchFile)); }
  finally { window.removeEventListener("whisper-attachment-cache", switchOnWrite); }
  equal(switched, true);
  equal(await loadCachedAttachment("other-account", "account-switch"), null);
  setAttachmentAccount("other-account");
  equal(await loadCachedAttachment("other-account", "legacy"), null);
  setAttachmentAccount(account);
  const large = new Blob([new Uint8Array(15 * 1024 * 1024)]);
  for (let n = 0; n < 9; n++) equal(await cacheAttachment(account, `large-${n}`, large), true);
  const usage = await attachmentCacheUsage(account);
  equal(usage.bytes <= ATTACHMENT_CACHE_LIMIT, true);
  equal(await loadCachedAttachment(account, "large-0"), null);
  let start;
  const started = new Promise((resolve) => { start = resolve; });
  const pending = downloadAttachment(account, "late", (signal) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(new Error("Aborted")), { once: true });
    start();
  }));
  const cancelled = rejects(() => pending);
  await started;
  await clearCachedAttachments(account);
  await cancelled;
  equal(await attachmentCacheUsage(account), { bytes: 0, count: 0 });
  equal((await store.outboxMedia("queued")).map((part) => part.base64), ["AQI="]);
  adapter.close();
  setAttachmentAccount(null);
}

Promise.resolve().then(verify).then(verifyUpgrade).then(verifyOutbox).then(verifyChatSync).then(verifyCachedSearch).then(verifyMediaCache).then(() => {
  document.body.dataset.status = "pass";
}).catch((error) => {
  document.body.dataset.status = "fail";
  document.body.textContent = error.stack || String(error);
});
