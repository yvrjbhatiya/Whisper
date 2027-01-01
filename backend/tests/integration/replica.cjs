const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createHash, randomBytes } = require("node:crypto");
const fs = require("node:fs/promises");
const http = require("node:http");
const { createRequire } = require("node:module");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { MongoClient, ObjectId } = require("mongoose").mongo;
const bcrypt = require("bcrypt");
const backend = path.resolve(__dirname, "../..");
const frontend = path.resolve(backend, "../frontend");
const { io } = createRequire(path.join(frontend, "package.json"))("socket.io-client");
const cache = path.join(backend, "node_modules", ".cache");
const children = [];
const sockets = [];
let temp, client, web, browser;
const dm = "fixture-dm";
const group = "Fixture Group";
const fixturePassword = "integration-only";
const history = (room, query = "") => "/api/messages/getMessages/" + encodeURIComponent(room) + query;
const groupApi = "/api/rooms/" + encodeURIComponent(group);

async function until(check, description) {
  let lastError;
  for (let step = 0; step < 90; step++) {
    try { const found = await check(); if (found) return found; }
    catch (error) { lastError = error; }
    await delay(250);
  }
  throw new Error(description, { cause: lastError });
}

async function freePort() {
  const server = http.createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function launch(file, args, env = {}, cwd = temp) {
  const child = spawn(file, args, { cwd, env: { ...process.env, ...env },
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const processInfo = { child, log: "", error: null };
  child.on("error", (error) => { processInfo.error = error; });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => {
    processInfo.log = (processInfo.log + chunk).slice(-4500);
  });
  children.push(processInfo);
  return processInfo;
}

async function stop({ child }) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill();
  await exited;
}

async function server(directory, mongo, allowedOrigin = "", mode = "off") {
  const port = await freePort();
  const url = "http://127.0.0.1:" + port;
  const info = launch(process.execPath, [path.join(directory, "index.js")], {
    MONGO: mongo, NODE_PATH: path.join(backend, "node_modules"), PORT: String(port),
    MONGO_AUTO_INDEX: "true", WHISPER_MLS_MODE: mode,
    REDIS_URL: "", SOCKET_IO_REDIS_ADAPTER: "false", FIREBASE_SERVICE_ACCOUNT_JSON: "",
    ACCOUNT_DELETION_SINGLE_INSTANCE: "true", WHISPER_ALLOWED_ORIGINS: allowedOrigin,
  });
  await until(async () => {
    if (info.error || info.child.exitCode !== null) throw info.error || new Error(info.log);
    return (await fetch(url + (directory === backend ? "/health/ready" : "/health"))).ok;
  }, "Backend did not become ready");
  return { url, info };
}

async function request(url, token, route, { method = "GET", body, bytes, status = 200 } = {}) {
  const res = await fetch(url + route, { method, signal: AbortSignal.timeout(10000),
    headers: { Authorization: "Bearer " + token, ...(body && { "Content-Type": "application/json" }),
      ...(bytes && { "Content-Type": "application/octet-stream" }) },
    body: body ? JSON.stringify(body) : bytes });
  const received = Buffer.from(await res.arrayBuffer());
  assert.equal(res.status, status, [method, route, received.toString().slice(0, 300)].join(" "));
  return { data: res.headers.get("content-type")?.includes("application/json") ? JSON.parse(received) : received,
    length: received.length };
}

const post = (url, token, route, body, status) => request(url, token, route, { method: "POST", body, status }).then((r) => r.data);
const send = (url, token, body, status) => post(url, token, "/api/messages/command", { kind: "text", room: dm, ...body }, status);
const sync = (url, token, cursor) => post(url, token, "/api/sync/chat", { cursor, room: dm });
const ack = (socket, event, ...args) => socket.timeout(7000).emitWithAck(event, ...args);

async function connect(url, token, chatSync, transports) {
  const socket = io(url, { autoConnect: false, forceNew: true, reconnection: false, auth: { token, chatSync }, transports });
  sockets.push(socket);
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
    socket.connect();
  });
  return socket;
}

function nextEvent(socket, event) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { socket.off(event, receive); reject(new Error("Missing socket event " + event)); }, 10000);
    const receive = (value) => { clearTimeout(timeout); resolve(value); };
    socket.once(event, receive);
  });
}

async function seed(db) {
  const passwordHash = await bcrypt.hash(fixturePassword, 6);
  const people = ["alice", "bob", "carol", "cleanup-fixture"].map((username) => ({
    _id: new ObjectId(), username, displayName: "Fixture " + username, blockedUsers: [],
    password: passwordHash,
  }));
  const [alice, bob] = people;
  await db.collection("users").insertMany(people);
  const accounts = people.map((user) => ({ ...user, token: randomBytes(32).toString("hex") }));
  await db.collection("sessions").insertMany(accounts.map(({ _id, token }) => ({
    userId: _id, tokenHash: createHash("sha256").update(token).digest("hex"), revokedAt: null, lastActiveAt: new Date(),
  })));
  await db.collection("rooms").insertOne({ roomName: dm, isDirect: true, requestStatus: "accepted", members: [alice._id, bob._id] });
  const first = Date.now() - 86400000;
  await db.collection("messages").insertMany(Array.from({ length: 10000 }, (_, index) => ({
    room: dm, timestamp: new Date(first + index * 1000), user: "alice", userId: alice._id,
    text: "Archive fixture " + String(index).padStart(5, "0"), readBy: [alice._id, bob._id],
    deliveredTo: [bob._id], deleted: false, __v: 0,
  })));
  return accounts;
}

async function delivery(url, db, [alice, bob, carol]) {
  const first = await request(url, alice.token, history(dm, "?limit=40"));
  const prior = await request(url, alice.token, history(dm, "?limit=40&before=" + encodeURIComponent(first.data.nextCursor)));
  assert.equal(first.data.messages.length, 40);
  assert.equal(prior.data.messages.length, 40);
  assert.equal(new Set([...first.data.messages, ...prior.data.messages].map((row) => row._id)).size, 80);
  await request(url, carol.token, history(dm), { status: 403 });
  const plan = await db.collection("messages").find({ room: dm }).sort({ timestamp: -1, _id: -1 }).limit(41).explain("executionStats");
  console.log(JSON.stringify({ latestRows: 40, latestBytes: first.length, keysExamined: plan.executionStats.totalKeysExamined,
    docsExamined: plan.executionStats.totalDocsExamined }));

  const sender = await connect(url, alice.token, 0, ["websocket"]);
  const receiver = await connect(url, bob.token, 1, ["polling"]);
  const reserved = "!" + "x".repeat(43);
  const denied = { id: "reserved-test", room: reserved, text: "synthetic boundary check" };
  await send(url, alice.token, denied, 400);
  await send(url, alice.token, { ...denied, room: dm, protocol: "matrix" }, 400);
  assert.equal((await ack(sender, "sendMessage", { message: denied })).ok, false);
  assert.equal((await ack(sender, "sendMessage", { message: { ...denied, room: dm, protocol: "matrix" } })).ok, false);
  assert.equal(await db.collection("messages").countDocuments({ text: denied.text }), 0);
  assert.equal((await ack(sender, "joinRoom", dm)).ok, true);
  assert.equal((await ack(receiver, "joinRoom", dm)).ok, true);
  const snapshot = await sync(url, bob.token, null);
  assert.equal(snapshot.head.messages.length, 40);
  const operation = { id: "retry-http", text: "Integration live message" };
  const incoming = nextEvent(receiver, "message");
  const committed = await send(url, alice.token, operation);
  const id = committed.message._id;
  assert.equal((await incoming)._id, id);
  assert.equal((await send(url, alice.token, operation)).replay, true);
  assert.equal(await db.collection("messages").countDocuments({ clientMessageId: operation.id }), 1);
  await send(url, alice.token, { ...operation, text: "Changed retry payload" }, 409);
  const delivered = nextEvent(sender, "messageDelivered");
  receiver.emit("messageReceived", { room: dm, messageIds: [id] });
  assert.equal((await delivered).messageId, id);
  const read = nextEvent(sender, "messageRead");
  assert.equal((await ack(receiver, "markRead", { room: dm, messageId: id })).ok, true);
  assert.equal((await read).readerId, String(bob._id));

  receiver.disconnect();
  await send(url, bob.token, { id: "unowned-edit", kind: "edit", targetId: id, baseText: operation.text, text: "Forbidden" }, 403);
  await send(url, alice.token, { id: "edit", kind: "edit", targetId: id, baseText: operation.text, text: "Integration edited message" });
  const reconnected = await connect(url, bob.token, 1, ["polling"]);
  assert.equal((await ack(reconnected, "chatSyncMode", true)).ok, true);
  let cursor = snapshot.cursor;
  const revised = await until(async () => {
    const page = await sync(url, bob.token, cursor);
    cursor = page.cursor;
    return page.messages?.find(({ message }) => message._id === id && message.edited)?.message;
  }, "The reconnected device did not receive the edit");
  assert.equal(revised.text, "Integration edited message");
  assert.ok(revised.readBy.includes(String(bob._id)));
  assert.ok(revised.deliveredTo.includes(String(bob._id)));
  console.log("Paged history, socket delivery, idempotent retry, receipts, offline edit and delta reconnect passed.");
}

async function permissionsAndMedia(url, [alice, bob, carol, cleanup]) {
  const bytes = Buffer.from("Integration original attachment bytes\r\n");
  const metadata = Buffer.from(JSON.stringify({ id: "upload", kind: "attachment", room: dm, mimeType: "text/plain", name: "fixture.txt" }));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(metadata.length);
  const upload = (await request(url, alice.token, "/api/messages/command/media",
    { method: "POST", bytes: Buffer.concat([size, metadata, bytes]) })).data;
  const file = "/api/messages/attachment/" + upload.message.attachment.id;
  assert.deepEqual((await request(url, bob.token, file)).data, bytes);
  await request(url, carol.token, file, { status: 403 });
  await send(url, alice.token, { id: "delete-upload", kind: "delete", targetId: upload.message._id });
  await request(url, bob.token, file, { status: 404 });

  await request(url, carol.token, "/api/users/me", { method: "PATCH", body: {
    bio: "Fixture private about", privacySettings: { bio: "contacts", requests: "nobody", groups: "nobody" },
  } });
  const carolProfile = "/api/users/profile/" + carol._id;
  const nonContact = (await request(url, bob.token, carolProfile)).data.profile;
  assert.equal(nonContact.bio, "");
  await post(url, bob.token, "/api/rooms/direct", { username: "carol" }, 403);
  await request(url, carol.token, "/api/users/me", { method: "PATCH", body: { privacySettings: { requests: "everyone" } } });
  const invite = await post(url, bob.token, "/api/rooms/direct", { username: "carol" });
  await send(url, bob.token, { id: "pending-send", room: invite.room.name, text: "Blocked by request" }, 403);
  await post(url, bob.token, "/api/rooms/" + invite.room.name + "/DELETE-HISTORY/", {}, 403);
  await post(url, carol.token, "/api/rooms/" + invite.room.name + "/request/accept", {});
  assert.equal((await request(url, bob.token, carolProfile)).data.profile.bio, "Fixture private about");
  await send(url, bob.token, { id: "accepted-send", room: invite.room.name, text: "Accepted request" });
  await post(url, carol.token, "/api/users/blocked/" + bob._id, {});
  await send(url, bob.token, { id: "blocked-send", room: invite.room.name, text: "Blocked by member" }, 403);

  await post(url, alice.token, "/api/rooms/createRoom", { roomName: group, isPrivate: true, password: fixturePassword });
  await post(url, alice.token, groupApi + "/members", { username: "carol" }, 403);
  await post(url, alice.token, groupApi + "/members", { username: "bob" });
  await send(url, bob.token, { id: "group-send", room: group, text: "Integration group message" });
  await request(url, alice.token, groupApi + "/members/" + bob._id, { method: "DELETE" });
  await request(url, bob.token, history(group), { status: 403 });
  await send(url, bob.token, { id: "group-after-kick", room: group, text: "Forbidden" }, 403);
  await post(url, alice.token, groupApi + "/members", { username: "bob" });
  await send(url, bob.token, { id: "group-rejoin", room: group, text: "Integration rejoin" });
  await request(url, cleanup.token, "/api/users/ME/", { method: "DELETE", body: { password: fixturePassword } });
  await request(url, cleanup.token, "/api/users/me", { status: 401 });
  console.log("Binary attachment, permission checks, deletion, message requests, blocking, private groups and account deletion passed.");
}

async function notificationCommands(url, db, [alice, bob]) {
  const target = await send(url, alice.token, { id: "notification-target", text: "Integration notification target" });
  const credential = "wn_" + randomBytes(32).toString("hex");
  const session = await db.collection("sessions").findOne({ userId: bob._id, revokedAt: null });
  const device = await db.collection("devicetokens").insertOne({
    userId: bob._id, sessionId: session._id, token: "fixture-device", platform: "android",
    notificationCredentialHash: createHash("sha256").update(credential).digest("hex"),
  });
  const reply = { room: dm, text: "Integration native reply", replyToId: target.message._id, clientMessageId: "native-command" };
  const {androidMessageData} = require("../../services/pushPayload");
  const push = androidMessageData({ roomName: dm, isDirect: true }, target.message, bob._id,
    createHash("sha256").update(credential).digest("hex"));
  const preview = "/api/messages/notification-preview";
  assert.equal(push.body, "New message");
  assert.equal((await post(url, credential, preview, push)).body, target.message.text);
  await post(url, credential, preview, {...push, room: "other"}, 204);
  await post(url, credential, preview, {...push, messageId:"a".repeat(24)}, 204);
  await post(url, credential, "/api/messages/notification-reply", {...reply, protocol:"mls"}, 400);
  await send(url, bob.token, {id:"protocol-guard", room:"mls:reserved", text:"Synthetic"}, 400);
  await send(url, bob.token, {id:"protocol-marker", protocol:"mls", text:"Synthetic"}, 400);
  await post(url, credential, "/api/messages/notification-reply", { ...reply, protocol: "matrix" }, 400);
  const sent = await post(url, credential, "/api/messages/notification-reply", reply, 201);
  const replay = await post(url, credential, "/api/messages/notification-reply", reply);
  assert.equal(sent.message._id, replay.message._id);
  await post(url, credential, "/api/rooms/" + dm + "/mark-read", { messageId: target.message._id });
  const message = await db.collection("messages").findOne({ _id: new ObjectId(target.message._id) });
  assert.ok(message.readBy.some((id) => id.equals(bob._id)));
  await post(url, credential, preview, push, 204);
  const mute = "/api/rooms/" + dm + "/notification-mute";
  await post(url, credential, mute, {muted:false, pinned:true});
  await post(url, credential, mute, {});
  const account = await db.collection("users").findOne({_id:bob._id});
  assert.equal(account.mutedRooms.filter(room => room === dm).length,1);
  await request(url,bob.token,"/api/rooms/"+dm+"/preferences",{method:"PATCH",body:{muted:false}});
  await request(url, credential, "/api/users/me", { status: 401 });
  await db.collection("devicetokens").deleteOne({ _id: device.insertedId });
  await post(url, credential, "/api/messages/notification-reply", reply, 401);
  await post(url, credential, preview, push, 401);
  await post(url, credential, mute, {}, 401);
  console.log("Reserved writes rejected. Notification preview, replay, Reply, Mark as read, mute and revocation passed against MongoDB.");
}

async function startWeb() {
  const out = path.join(temp, "web");
  const mediaTypes = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".webp": "image/webp" };
  web = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, "http://127.0.0.1").pathname;
    const file = path.resolve(out, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(out + path.sep)) { res.writeHead(404).end(); return; }
    try {
      const data = await fs.readFile(file);
      res.setHeader("content-type", mediaTypes[path.extname(file)] || "application/octet-stream");
      res.end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve, reject) => web.once("error", reject).listen(0, "127.0.0.1", resolve));
  return { origin: "http://127.0.0.1:" + web.address().port, out };
}

async function verifyHomePager(origin, db, account, signIn) {
  await db.collection("rooms").insertMany(Array.from({ length: 120 }, (_, index) => ({
    roomName: "Pager fixture " + String(index).padStart(3, "0"), members: [account._id], owner: account._id,
  })));
  const context = await browser.newContext({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true });
  await context.addInitScript((id) => {
    const key = "whisperHomeFilters:" + id;
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([{ id: "empty-fixture", name: "Empty filter", groupNames: [], peopleIds: [] }]));
  }, String(account._id));
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const tab = (name) => page.getByRole("tab", { name: new RegExp("^" + name) });
  const activePage = page.locator("[data-filter-page]:not([aria-hidden])");
  const pager = page.locator(".home-filter-pager");
  const countPages = () => page.locator("[data-filter-page]").count();
  const expectTab = async (name) => {
    await until(async () => (await tab(name).getAttribute("aria-selected")) === "true" && await countPages() === 1,
      "Filter did not settle on " + name);
  };
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", {
    type, touchPoints: x === undefined ? [] : [{ x, y, id: 0 }],
  });
  await page.goto(origin);
  await signIn(page, account);
  await activePage.locator('[data-room^="Pager fixture"]').first().waitFor({ state: "attached" });
  await expectTab("All");
  assert.ok(await activePage.locator("[data-room]").count() < 45, "Long filter mounted too many rows");
  const y = Math.round((await pager.boundingBox()).y + 100);
  const pills = await page.getByRole("tablist", { name: "Chat filters" }).boundingBox();
  await touch("touchStart", 315, y);
  await touch("touchMove", 266, y);
  await touch("touchMove", 218, y);
  await until(async () => {
    const adjacent = await page.locator('[data-filter-page="unread"]').boundingBox();
    return adjacent?.x > 0 && adjacent.x < 390;
  }, "Adjacent filter did not enter the viewport during drag");
  assert.deepEqual(await page.getByRole("tablist", { name: "Chat filters" }).boundingBox(), pills);
  await touch("touchMove", 120, y);
  await touch("touchEnd");
  await expectTab("Unread");

  await touch("touchStart", 130, y);
  await touch("touchMove", 154, y);
  await delay(120);
  await touch("touchEnd");
  await expectTab("Unread");

  await tab("Groups").click();
  await expectTab("Groups");
  await touch("touchStart", 180, y + 190);
  for (const dy of [36, 72, 108, 144]) await touch("touchMove", 177, y + 190 - dy);
  await delay(200);
  await touch("touchEnd");
  await until(async () => await activePage.evaluate((node) => node.scrollTop) > 40, "Vertical drag did not scroll");
  await expectTab("Groups");
  await delay(180);
  await activePage.evaluate((node) => { node.scrollTop = 680; });
  await until(async () => Math.abs(await activePage.evaluate((node) => node.scrollTop) - 680) <= 4, "Groups did not reach saved offset");

  await tab("All").click();
  await expectTab("All");
  assert.ok(await activePage.evaluate((node) => node.scrollTop) < 20);
  await activePage.evaluate((node) => { node.scrollTop = 320; });
  await tab("Groups").click();
  await expectTab("Groups");
  const groupOffset = await activePage.evaluate((node) => node.scrollTop);
  assert.ok(Math.abs(groupOffset - 680) < 15, "Restored Groups offset: " + groupOffset);
  await tab("All").click();
  await expectTab("All");
  const allOffset = await activePage.evaluate((node) => node.scrollTop);
  assert.ok(Math.abs(allOffset - 320) < 15, "Restored All offset: " + allOffset);

  await page.evaluate(async () => {
    const tabs = [...document.querySelectorAll('[data-filter-trigger="true"]')];
    for (const index of [1, 2, 0, 3]) {
      tabs[index].click();
      await new Promise((resolve) => setTimeout(resolve, 28));
    }
  });
  await expectTab("Empty filter");
  await page.getByText("No chats yet", { exact: true }).waitFor();

  await touch("touchStart", 350, y);
  await touch("touchMove", 215, y);
  await touch("touchMove", 75, y);
  await touch("touchEnd");
  await expectTab("Empty filter");
  await touch("touchStart", 10, y);
  await touch("touchMove", 140, y);
  await touch("touchMove", 290, y);
  await touch("touchEnd");
  await expectTab("Empty filter");

  await tab("Groups").click();
  await expectTab("Groups");
  const rowPoint = await activePage.evaluate((node) => {
    const viewport = node.getBoundingClientRect();
    const row = [...node.querySelectorAll("button[data-chat-selection-row]")].map((button) => button.getBoundingClientRect())
      .find((rect) => rect.top >= viewport.top && rect.bottom <= viewport.bottom);
    return { x: row.left + 20, y: row.top + 20 };
  });
  await page.mouse.click(rowPoint.x, rowPoint.y, { button: "right" });
  assert.equal(await pager.getAttribute("data-swipe"), "false");
  await page.evaluate(() => window.dispatchEvent(new Event("whisper:backbutton")));
  await until(async () => await pager.getAttribute("data-swipe") === "true", "Back did not clear selection");
  await page.getByRole("button", { name: "Search messages and people" }).click();
  await pager.waitFor({ state: "detached" });
  await page.evaluate(() => window.dispatchEvent(new Event("whisper:backbutton")));
  await expectTab("Groups");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await tab("All").click();
  await expectTab("All");
  assert.equal(await pager.evaluate((node) => node.getAnimations({ subtree: true }).filter((item) => item.effect?.target?.classList.contains("home-filter-track")).length), 0);
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByText("Appearance", { exact: true }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  for (const [mode, dark] of [["Light", false], ["Dark", true], ["System", true]]) {
    await page.getByRole("button", { name: mode, exact: true }).first().click();
    await page.waitForFunction(expected => document.documentElement.classList.contains("dark") === expected, dark);
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));
  await page.getByText("Large", { exact: true }).click();
  await page.waitForFunction(() => getComputedStyle(document.documentElement).fontSize === "19px");
  await page.reload({ waitUntil: "domcontentloaded" });
  await tab("All").waitFor();
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), "19px");
  console.log("Appearance navigation, explicit and system theme changes, and saved text size across reload passed.");
  await context.close();
  console.log("Mobile filter touch, snap, independent vertical offsets, long-list virtualization, rapid taps, empty filters, selection, back event and reduced motion passed.");
}

async function browserJourney(api, { origin, out }, db, [alice, bob, carol], readOnly = false) {
  assert.match(api, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(out,path.join(temp,"web"));
  const args = readOnly ? [path.join(frontend, "node_modules/vite/bin/vite.js"), "build", "--outDir", out] :
    ["--input-type=module","-e",`import {build} from "vite";
      await build({envDir:false,define:{"import.meta.env.VITE_MLS_REQUIRED":JSON.stringify("false")},
        build:{outDir:process.argv[1]}})`,out];
  const build = launch(process.execPath, args, { VITE_API_URL: api }, frontend);
  const code = await new Promise((resolve, reject) => { build.child.once("exit", resolve); build.child.once("error", reject); });
  assert.equal(code, 0, build.log);
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
  browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }), headless: true });
  async function signIn(page, account) {
    await page.getByPlaceholder("Email or username").fill(account.username);
    await page.getByPlaceholder("Enter your password").fill(fixturePassword);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForFunction((user) => JSON.parse(localStorage.getItem("whisperSession") || "null")?.user?.id === user, String(account._id));
  }
  async function open(account, peer) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 850 } });
    const page = await context.newPage();
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await signIn(page, account);
    await page.getByText(peer, { exact: true }).first().click({ timeout: 20000 });
    const composer = page.getByRole("textbox", { name: "Message", exact: true });
    if (readOnly) {
      await page.getByRole("button", {name:/Older messages · Read only · Check for private chat/}).waitFor();
      assert.equal(await composer.count(),0);
      assert.equal(await page.locator("[data-mls-verified]").count(),0);
      await context.close();
      return;
    }
    await composer.waitFor();
    assert.equal(await composer.evaluate(el => el === document.activeElement), false);
    return { context, page };
  }
  const first = await open(alice, bob.displayName);
  if (readOnly) {
    console.log("PASS MLS build keeps legacy chat read-only without verified encryption");
    return;
  }
  const second = await open(bob, alice.displayName);
  const draftField = first.page.getByRole("textbox", { name: "Message", exact: true });
  await draftField.fill("Draft survives profile navigation");
  const draftNode = await draftField.elementHandle();
  await first.page.getByTitle("View profile", { exact: true }).click();
  await draftField.waitFor({ state: "hidden" });
  await first.page.getByText("Legacy chat. Messages and media in this conversation are readable by the server.").waitFor();
  await first.page.getByRole("button", { name: "Back", exact: true }).first().click();
  await draftField.waitFor();
  assert.ok(await draftNode.evaluate(el => el.isConnected && el.value === "Draft survives profile navigation"));
  const receivingComposer = await second.page.getByRole("textbox", { name: "Message", exact: true }).elementHandle();
  const receivingHeader = await second.page.locator("header").first().elementHandle();
  const diagnostics = await second.context.newCDPSession(second.page);
  await diagnostics.send("Performance.enable");
  const metrics = async () => Object.fromEntries((await diagnostics.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
  const start = await metrics();
  const submit = async (page, message) => {
    const input = page.getByRole("textbox", { name: "Message", exact: true });
    await input.fill(message);
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('[aria-label="Message"]')?.value);
  };
  await submit(first.page, "Integration browser online");
  await second.page.getByText("Integration browser online", { exact: true }).waitFor();
  const end = await metrics();
  assert.ok(await receivingComposer.evaluate(el => el.isConnected));
  assert.ok(await receivingHeader.evaluate(el => el.isConnected));
  console.log("Legacy fixture receiver during one send", {
    layouts: end.LayoutCount - start.LayoutCount, styleRecalculations: end.RecalcStyleCount - start.RecalcStyleCount,
    taskMs: Math.round((end.TaskDuration - start.TaskDuration) * 1000),
  });
  const document = Buffer.from("Browser attachment with exact bytes\n");
  await first.page.locator('input[accept^="application/pdf"]').setInputFiles({
    name: "browser-fixture.txt", mimeType: "text/plain", buffer: document,
  });
  await first.page.getByRole("button", { name: "Send", exact: true }).click();
  const downloadButton = second.page.getByRole("button", { name: "Download browser-fixture.txt", exact: true });
  await downloadButton.waitFor({ timeout: 20000 });
  const original = second.page.waitForEvent("download");
  await downloadButton.click();
  const downloaded = await original;
  assert.deepEqual(await fs.readFile(await downloaded.path()), document);
  await first.page.waitForFunction(() => navigator.serviceWorker.getRegistration().then((reg) => Boolean(reg?.active)));
  await first.context.setOffline(true);
  const pending = "Integration browser offline restart";
  await submit(first.page, pending);
  await first.page.getByText(pending, { exact: true }).waitFor();
  assert.equal(await db.collection("messages").countDocuments({ text: pending }), 0);
  await first.page.reload({ waitUntil: "domcontentloaded" });
  await first.page.getByText(bob.displayName, { exact: true }).first().click({ timeout: 20000 });
  await first.page.getByText(pending, { exact: true }).waitFor();
  await first.page.getByText("Integration browser online", { exact: true }).waitFor();
  await first.context.setOffline(false);
  await second.page.getByText(pending, { exact: true }).waitFor({ timeout: 20000 });
  assert.equal(await db.collection("messages").countDocuments({ text: pending }), 1);
  const sessionToken = await first.page.evaluate(() => JSON.parse(localStorage.getItem("whisperSession")).token);
  await first.page.getByRole("button", { name: "Back to chats", exact: true }).click();
  await first.page.getByRole("button", { name: "Account menu", exact: true }).click();
  await first.page.getByRole("button", { name: "Logout", exact: true }).click();
  await first.page.waitForFunction(() => !localStorage.getItem("whisperSession"));
  await until(async () => (await fetch(api + "/api/users/me", { headers: { Authorization: "Bearer " + sessionToken } })).status === 401,
    "Logout did not revoke the server session");
  assert.equal(await first.page.getByText(pending, { exact: true }).count(), 0);
  await signIn(first.page, carol);
  await first.page.getByText(bob.displayName, { exact: true }).first().waitFor();
  assert.equal(await first.page.getByText(pending, { exact: true }).count(), 0);
  assert.equal(await first.page.getByText(alice.displayName, { exact: true }).count(), 0);
  await verifyHomePager(origin, db, alice, signIn);
  console.log("Legacy browser sign-in, live messaging, document upload/download, offline reload and outbox drain passed.");
  console.log("Browser logout revoked the bearer and a different account reopened without the previous timeline.");
}

async function run() {
  assert.ok(process.env.MONGOD_BINARY, "MONGOD_BINARY must point to the MongoDB executable");
  await fs.mkdir(cache, { recursive: true });
  temp = await fs.mkdtemp(path.join(cache, "whisper-replica-"));
  const port = await freePort();
  const endpoint = "127.0.0.1:" + port;
  const mongo = launch(process.env.MONGOD_BINARY, ["--dbpath", temp, "--replSet", "whisper-fixture", "--bind_ip", "127.0.0.1", "--port", String(port), "--quiet"]);
  await until(async () => {
    if (mongo.error || mongo.child.exitCode !== null) throw mongo.error || new Error(mongo.log);
    const connection = new MongoClient("mongodb://" + endpoint + "/?directConnection=true", { serverSelectionTimeoutMS: 1200 });
    try {
      await connection.connect();
      await connection.db("admin").command({ ping: 1 });
      client = connection;
      return true;
    } catch (error) {
      await connection.close();
      throw error;
    }
  }, "MongoDB fixture could not start");
  await client.db("admin").command({ replSetInitiate: { _id: "whisper-fixture", members: [{ _id: 0, host: endpoint }] } });
  await until(async () => (await client.db("admin").command({ hello: 1 })).isWritablePrimary, "MongoDB primary election timed out");
  const db = client.db("whisper_fixture");
  const accounts = await seed(db);
  const uri = "mongodb://" + endpoint + "/whisper_fixture?replicaSet=whisper-fixture";
  if (process.argv.includes("--mls-required")) {
    const ui = process.env.PLAYWRIGHT_MODULE ? await startWeb() : null;
    const token = accounts[0].token;
    const body = {room:dm,text:"synthetic legacy operation"};
    await db.collection("rooms").insertOne({roomName:group,isDirect:false,isPrivate:true,
      owner:accounts[0]._id,members:accounts.slice(0,2).map(user=>user._id)});
    for (const mode of ["required","frozen","off"]) {
      const instance = await server(backend,uri,ui?.origin,mode);
      const {url} = instance;
      const health = await fetch(url+"/health/ready");
      assert.equal(health.headers.get("X-Whisper-Private-Messaging"),mode==="required" ? "mls-v1" : "frozen");
      assert.equal((await fetch(url+"/api/mls/v1/directory")).status,mode==="required" ? 401 : 404);
      await request(url,token,"/api/mls/v1/directory",{status:mode==="required" ? 403 : 404});
      const first = await request(url,token,history(dm,"?limit=40"));
      assert.equal(first.data.messages.length,40);
      await send(url,token,{...body,id:"legacy-plain"},403);
      await send(url,token,{...body,room:group,id:"legacy-group"},403);
      const socket = await connect(url,token,1,["websocket"]);
      for (const message of [body,{...body,room:group},{...body,clientMessageId:"legacy-outbox"}])
        assert.equal((await ack(socket,"sendMessage",{message})).ok,false);
      assert.equal(await db.collection("messages").countDocuments({text:body.text}),0);
      socket.disconnect();
      if (ui && mode === "required") await browserJourney(url,ui,db,accounts,true);
      await stop(instance.info);
    }
    console.log("PASS mounted MLS router, legacy REST and socket rejection, read access and restart freeze");
    return;
  }
  const ui = process.env.PLAYWRIGHT_MODULE ? await startWeb() : null;
  const current = await server(backend, uri, ui?.origin);
  await until(async () => (await db.collection("messages").indexes()).some((index) => index.name === "room_1_timestamp_-1__id_-1"), "Timeline index did not build");
  if (process.env.BASELINE_BACKEND) {
    const before = await server(path.resolve(process.env.BASELINE_BACKEND), uri);
    const previous = await request(before.url, accounts[0].token, history(dm));
    const head = await request(current.url, accounts[0].token, history(dm, "?limit=40"));
    assert.equal(previous.data.length, 10000);
    assert.deepEqual(previous.data.slice(-40).map((row) => row._id), head.data.messages.map((row) => row._id));
    console.log(JSON.stringify({ comparison: "history JSON before compression", previousRows: previous.data.length,
      previousBytes: previous.length, currentRows: head.data.messages.length, currentBytes: head.length }));
    const previousMs = [], currentMs = [];
    const sample = async (url, query, timings) => {
      const started = performance.now();
      await request(url, accounts[0].token, history(dm, query));
      timings.push(Math.round(performance.now() - started));
    };
    for (let i = 0; i < 5; i++) {
      if (i % 2 === 0) {
        await sample(before.url, "", previousMs);
        await sample(current.url, "?limit=40", currentMs);
      } else {
        await sample(current.url, "?limit=40", currentMs);
        await sample(before.url, "", previousMs);
      }
    }
    console.log(JSON.stringify({ localHistoryMilliseconds: { previousMs, currentMs } }));
    await stop(before.info);
  }
  await delivery(current.url, db, accounts);
  await permissionsAndMedia(current.url, accounts);
  await notificationCommands(current.url, db, accounts);
  if (ui) await browserJourney(current.url, ui, db, accounts);
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  await browser?.close();
  if (web) web.close();
  for (const socket of sockets) socket.disconnect();
  await client?.close();
  for (const child of children.reverse()) await stop(child);
  if (temp && path.dirname(temp) === cache && path.basename(temp).startsWith("whisper-replica-"))
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 });
});
