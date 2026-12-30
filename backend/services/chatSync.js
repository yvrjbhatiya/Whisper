const { logError } = require("./safeLog");
const { canReadRoom } = require("./roomPermissions");
const mongoose = require("mongoose");
const { createHash } = require("node:crypto");
const Room = require("../models/Room");
const Message = require("../models/Message");
const User = require("../models/User");
const { userRoom, chatSyncRoom } = require("../config/socketRooms");
const { readRooms, readMessageRequests, visibleRoomFilter } = require("../controllers/roomController");
const { historyProjection, presentMessage, getMessages } = require("../controllers/messageController");
const { projectProfiles, publicUser } = require("../controllers/userController");
const { watchRooms, invalidateRoom } = require("./redisRuntime");

const PAGE_SIZE = 100;
const COLLECTIONS = [Message.collection.name, Room.collection.name, User.collection.name];
const RESET_CODES = new Set([136, 260, 280, 286]);
const PROFILE_FIELDS = new Set(["username", "displayName", "bio", "avatar", "privacySettings", "blockedUsers", "isDeleted"]);
const ROOM_PREFS = new Set(["hiddenMessages", "clearedRooms", "blockedUsers", "pinnedRooms", "mutedRooms"]);
const PREF_FIELDS = new Set(["hiddenMessages", "clearedRooms", "blockedUsers", "pinnedRooms", "mutedRooms", "notificationSettings", "privacySettings", "email"]);
const ACCESS_FIELDS = new Set(["members", "bannedMembers", "removedMembers", "requestStatus", "requestedBy"]);
const HISTORY_FIELDS = new Set(["clearedRooms", "hiddenMessages"]);
const BLOCK_FIELDS = new Set(["blockedUsers"]);
const SYNC_SUMMARIES = { sync: true };
const id = (value) => String(value);
const unique = (values) => [...new Set(values)];
const { EJSON } = mongoose.mongo.BSON;

const pipeline = [
  { $match: { $or: [{ "ns.coll": { $in: COLLECTIONS } }, { operationType: { $in: ["dropDatabase", "invalidate"] } }] } },
  { $project: {
    operationType: 1, ns: 1, documentKey: 1, "fullDocument.room": 1,
    fields: { $concatArrays: [
      { $map: { input: { $objectToArray: { $ifNull: ["$updateDescription.updatedFields", {}] } }, as: "field", in: "$$field.k" } },
      { $ifNull: ["$updateDescription.removedFields", []] },
      { $map: { input: { $ifNull: ["$updateDescription.truncatedArrays", []] }, as: "field", in: "$$field.field" } },
    ] },
  } },
  { $match: { $or: [
    { "ns.coll": { $ne: User.collection.name } },
    { operationType: { $ne: "update" } },
    { fields: new RegExp(`^(?:${[...PROFILE_FIELDS, ...PREF_FIELDS].join("|")})(?:\\.|$)`) },
  ] } },
];

function encodeCursor(account, token) {
  return Buffer.from(EJSON.stringify([1, id(account), token])).toString("base64url");
}

function decodeCursor(account, cursor) {
  if (typeof cursor !== "string" || cursor.length > 2048 || !/^[\w-]+$/.test(cursor)) return null;
  try {
    const [version, owner, token, extra] = EJSON.parse(Buffer.from(cursor, "base64url").toString());
    return version === 1 && owner === id(account) && extra === undefined &&
      typeof token?._data === "string" && /^[\da-f]+$/i.test(token._data) ? token : null;
  } catch { return null; }
}

function changeTouches(event, fields) {
  return event.operationType !== "update" || event.fields.some((field) => fields.has(field.split(".")[0]));
}

function changesPublicProfile(event) {
  if (event.operationType !== "update") return true;
  return event.fields.some(field => PROFILE_FIELDS.has(field.split(".")[0]) &&
    !["privacySettings.typing", "privacySettings.readReceipts", "privacySettings.requests", "privacySettings.groups"].includes(field));
}

function changesByCollection(events, name) {
  return events.filter((event) => event.ns?.coll === name && event.documentKey?._id);
}

function lostHistory(events) {
  return events.some((event) => ["invalidate", "drop", "rename", "dropDatabase"].includes(event.operationType) ||
    (event.ns?.coll === Message.collection.name && event.operationType === "delete"));
}

async function readBatch(db, token) {
  const stream = db.watch(pipeline, {
    fullDocument: "updateLookup", batchSize: PAGE_SIZE, maxAwaitTimeMS: 100,
    ...(token && { resumeAfter: token }),
  });
  try {
    const events = [];
    while (events.length < (token ? PAGE_SIZE : 1)) {
      const event = await stream.tryNext();
      if (!event) {
        const watermark = stream.resumeToken;
        return { events, token: watermark && watermark._data !== token?._data ? watermark : events.at(-1)?._id || token };
      }
      events.push(event);
      if (["invalidate", "dropDatabase"].includes(event.operationType)) break;
    }
    return { events, token: events.at(-1)._id, more: Boolean(token) };
  } finally { await stream.close(); }
}

async function readProfiles(ids, viewer) {
  if (!ids.length) return { profiles: [], removedProfiles: [] };
  const users = await User.find({ _id: { $in: ids }, isDeleted: { $ne: true } })
    .select("username displayName bio avatar privacySettings blockedUsers").readConcern("majority").lean();
  const profiles = await projectProfiles(users, viewer);
  const found = new Set(profiles.map((profile) => id(profile.id)));
  return { profiles, removedProfiles: ids.filter((value) => !found.has(id(value))) };
}

async function readHead(user, room) {
  if (!room) return null;
  let status = 200;
  let page;
  await getMessages({ user, params: { room }, query: { limit: "40" }, sync: true }, {
    status(code) { status = code; return this; },
    json(value) { page = value; },
  });
  if (status === 403) return null;
  if (status !== 200) throw new Error("Couldn't synchronize the active chat.");
  return { room, ...page };
}

async function historyGuards(user) {
  const hashes = new Map();
  for (const entry of user.clearedRooms || []) hashes.set(entry.room, createHash("sha256").update(String(entry.clearedAt.valueOf())));
  if (user.hiddenMessages?.length) {
    const messages = await Message.find({ _id: { $in: user.hiddenMessages } }).select("room").sort({ _id: 1 }).readConcern("majority").lean();
    for (const message of messages) {
      if (!hashes.has(message.room)) hashes.set(message.room, createHash("sha256"));
      hashes.get(message.room).update(id(message._id));
    }
  }
  return Object.fromEntries([...hashes].map(([room, hash]) => [room, hash.digest("hex")]));
}

async function snapshot(user, activeRoom, trackedProfiles) {
  const [rooms, requests, head, guards] = await Promise.all([
    readRooms(user, undefined, SYNC_SUMMARIES), readMessageRequests(user, SYNC_SUMMARIES), readHead(user, activeRoom), historyGuards(user),
  ]);
  const priorities = unique([...(head?.messages.map((message) => message.userId).filter(Boolean).map(id) || []), ...trackedProfiles].filter((value) => value !== id(user._id)));
  const profiles = await readProfiles(priorities.slice(0, 64), user._id);
  return { reset: true, rooms, requests, head, guards, ...profiles, self: publicUser(user) };
}

async function delta(user, events, { trackedProfiles, knownRooms, activeRoom, activeGuard }) {
  const account = id(user._id);
  const userEvents = changesByCollection(events, User.collection.name);
  const ownEvents = userEvents.filter((event) => id(event.documentKey._id) === account);
  const ownPrefs = ownEvents.some((event) => changeTouches(event, PREF_FIELDS));
  const ownHistory = ownEvents.some((event) => changeTouches(event, HISTORY_FIELDS));
  const ownProfile = ownEvents.some((event) => changesPublicProfile(event));
  const profileChanges = userEvents.filter((event) => changesPublicProfile(event));
  const directUsers = unique(userEvents.filter((event) => changesPublicProfile(event) ||
    changeTouches(event, BLOCK_FIELDS)).map((event) => id(event.documentKey._id))).filter((value) => value !== account);
  const roomEvents = changesByCollection(events, Room.collection.name);
  const messageEvents = changesByCollection(events, Message.collection.name);
  const messageRooms = unique(messageEvents.map((event) => event.fullDocument?.room).filter(Boolean));
  const roomIds = unique(roomEvents.map((event) => id(event.documentKey._id)));
  const objectIds = directUsers.map((value) => new mongoose.Types.ObjectId(value));
  const [changedRooms, relatedRooms] = await Promise.all([
    roomIds.length ? Room.find({ _id: { $in: roomIds }, $or: [{ members: user._id }, { removedMembers: user._id }] })
      .select("roomName isDirect members bannedMembers requestStatus").readConcern("majority").lean() : [],
    objectIds.length ? Room.find({ members: { $all: [user._id], $in: objectIds }, bannedMembers: { $ne: user._id } })
      .select("roomName isDirect members requestStatus").readConcern("majority").lean() : [],
  ]);
  const relatedUsers = new Set([...trackedProfiles, ...relatedRooms.flatMap((room) => room.members.map(id))]);
  const profileIds = unique(profileChanges.map((event) => id(event.documentKey._id))).filter((value) => relatedUsers.has(value));
  const directRooms = relatedRooms.filter((room) => room.isDirect);
  const changedRoomAccess = roomEvents.some((event) => changeTouches(event, ACCESS_FIELDS));
  const checkRequests = (changedRoomAccess && changedRooms.some((room) => room.isDirect)) ||
    roomEvents.some((event) => event.operationType === "delete") || directRooms.some((room) => room.requestStatus === "pending");
  const replaceRooms = ownEvents.some(event => changeTouches(event, ROOM_PREFS)) || (!knownRooms && changedRoomAccess);
  const roomNames = unique([...messageRooms, ...changedRooms.map((room) => room.roomName), ...directRooms.map((room) => room.roomName)]);
  const cleared = new Map((user.clearedRooms || []).map((entry) => [entry.room, entry.clearedAt]));
  const hidden = new Set((user.hiddenMessages || []).map(id));
  const [access, rooms, profiles, requests, guards, remainingIds] = await Promise.all([
    messageRooms.length ? Room.find({ roomName: { $in: messageRooms }, members: user._id })
      .select("roomName members bannedMembers isDirect requestStatus").readConcern("majority").lean() : [],
    replaceRooms ? readRooms(user, undefined, SYNC_SUMMARIES) : roomNames.length ? readRooms(user, roomNames, SYNC_SUMMARIES) : [],
    readProfiles(profileIds, user._id),
    checkRequests ? readMessageRequests(user, SYNC_SUMMARIES) : undefined,
    ownHistory ? historyGuards(user) : undefined,
    changedRoomAccess && knownRooms?.length ? Room.distinct("_id", {
      ...visibleRoomFilter(user), _id: { $in: knownRooms },
    }).readConcern("majority") : undefined,
  ]);
  const validRoomIds = remainingIds && new Set(remainingIds.map(id));
  const missingRoomIds = validRoomIds ? knownRooms.filter((value) => !validRoomIds.has(value)) : [];
  const allowed = new Set(access.filter((room) => canReadRoom(room, account)).map((room) => room.roomName));
  const messageIds = unique(messageEvents.filter((event) => allowed.has(event.fullDocument?.room)).map((event) => id(event.documentKey._id)));
  const docs = messageIds.length ? await Message.find({ _id: { $in: messageIds }, room: { $in: [...allowed] } })
    .select(historyProjection).readConcern("majority").lean() : [];
  const inserted = new Set(messageEvents.filter((event) => event.operationType === "insert").map((event) => id(event.documentKey._id)));
  const messages = docs.filter((message) => !cleared.get(message.room) || message.timestamp > cleared.get(message.room))
    .map((message) => ({ message: presentMessage(message, user, hidden), append: inserted.has(id(message._id)) }));
  const summaryNames = new Set(rooms.map((room) => room.name));
  const removedRooms = unique([...changedRooms, ...directRooms].filter((room) => !summaryNames.has(room.roomName)).map((room) => room.roomName));
  return {
    rooms, replaceRooms, requests, messages, removedRooms, missingRoomIds, ...profiles,
    changedRoomNames: changedRooms.map((room) => room.roomName),
    ...(ownHistory && {
      guards,
      head: activeRoom && activeGuard !== (Object.hasOwn(guards, activeRoom) ? guards[activeRoom] : null)
        ? await readHead(user, activeRoom) : null,
    }),
    ...((ownPrefs || ownProfile) && { self: publicUser(user) }),
  };
}

async function synchronize(req, res) {
  const { cursor, room, profiles, rooms, activeGuard } = req.body || {};
  const validIds = (list, max) => list == null || (Array.isArray(list) && list.length <= max &&
    list.every((value) => typeof value === "string" && /^[\da-f]{24}$/i.test(value)));
  if ((room != null && (typeof room !== "string" || room.length > 128)) ||
      !validIds(profiles, 2000) || !validIds(rooms, 1000) ||
      (activeGuard != null && (typeof activeGuard !== "string" || !/^[\da-f]{64}$/i.test(activeGuard)))) {
    return res.status(400).json({ error: "Invalid synchronization scope." });
  }
  res.set("Cache-Control", "no-store");
  const account = req.user._id;
  const resume = cursor == null ? null : decodeCursor(account, cursor);
  if (cursor != null && !resume) return res.status(409).json({ error: "Synchronization checkpoint expired." });
  try {
    let batch = await readBatch(mongoose.connection.db, resume);
    if (!batch.token) throw new Error("No change-stream watermark available.");
    const reset = !resume || lostHistory(batch.events);
    if (resume && reset) batch = await readBatch(mongoose.connection.db, null);
    if (!batch.token) throw new Error("No change-stream watermark available.");
    const ownChange = changesByCollection(batch.events, User.collection.name).some((event) =>
      id(event.documentKey._id) === id(account) && (changeTouches(event, PREF_FIELDS) || changesPublicProfile(event)));
    const user = reset || ownChange ? await User.findOne({ _id: account, isDeleted: { $ne: true } }).readConcern("majority").lean() : req.user;
    if (!user) return res.status(401).json({ error: "Please sign in again." });
    let page;
    if (reset) {
      page = await snapshot(user, room, unique(profiles || []));
    } else {
      page = await delta(user, batch.events, { trackedProfiles: unique(profiles || []), knownRooms: rooms, activeRoom: room, activeGuard: activeGuard ?? null });
    }
    return res.json({ ...page, cursor: encodeCursor(user._id, batch.token), more: Boolean(batch.more) });
  } catch (error) {
    if (resume && RESET_CODES.has(error.code)) return res.status(409).json({ error: "Synchronization checkpoint expired." });
    if (error.code === 40573) return res.status(501).json({ error: "This server does not support delta synchronization." });
    logError("Chat synchronization failed", error);
    return res.status(503).json({ error: "Chat synchronization is temporarily unavailable." });
  }
}

function startSyncHints(db, io) {
  const stream = db.watch(pipeline, { fullDocument: "updateLookup" });
  stream.once("resumeTokenChanged", () => watchRooms(true));
  let timer;
  let scopes = new Map();
  let restarting = false;
  function hint() {
    io.local.to(chatSyncRoom).volatile.emit("syncAvailable");
  }
  stream.on("change", (event) => {
    const collection = event.ns?.coll;
    const eventId = event.documentKey?._id;
    const room = event.fullDocument?.room;
    if (collection === Message.collection.name || lostHistory([event])) invalidateRoom(room);
    let key = "broadcast";
    if (collection === User.collection.name && !changesPublicProfile(event)) {
      if (!changeTouches(event, PREF_FIELDS)) return;
      key = `user:${eventId}`;
    } else if (collection === Message.collection.name && room) key = `message:${room}`;
    else if (collection === Room.collection.name && eventId && event.operationType !== "delete") key = `room:${eventId}`;
    if (scopes.size < PAGE_SIZE) scopes.set(key, { key, eventId, room });
    timer ??= setTimeout(() => {
      timer = undefined;
      const pending = [...scopes.values()];
      const broadcast = scopes.size === PAGE_SIZE || scopes.has("broadcast");
      scopes = new Map();
      if (broadcast) return hint();
      const names = pending.filter((item) => item.key.startsWith("message:")).map((item) => item.room);
      const ids = pending.filter((item) => item.key.startsWith("room:")).map((item) => item.eventId);
      const changedRooms = new Set(ids.map(id));
      const accounts = pending.filter((item) => item.key.startsWith("user:")).map((item) => id(item.eventId));
      const readRecipients = names.length || ids.length ? Room.find({ $or: [{ roomName: { $in: names } }, { _id: { $in: ids } }] })
        .select("members removedMembers bannedMembers").lean() : Promise.resolve([]);
      readRecipients.then((rooms) => {
        const members = unique([...accounts, ...rooms.flatMap((room) => changedRooms.has(id(room._id))
          ? [...room.members, ...(room.removedMembers || []), ...(room.bannedMembers || [])].map(id)
          : room.members.filter((member) => !room.bannedMembers?.some((banned) => id(banned) === id(member))).map(id))]);
        if (members.length) io.local.to(members.map(userRoom)).volatile.emit("syncAvailable");
      }).catch(hint);
    }, 150);
  });
  function restart(error) {
    if (restarting) return;
    restarting = true;
    watchRooms(false);
    if (error) logError("Chat sync hint stream stopped", error);
    clearTimeout(timer);
    void stream.close().catch(() => {});
    if (error?.code !== 40573) setTimeout(() => startSyncHints(db, io), 5000).unref();
  }
  stream.on("error", restart);
  stream.on("close", () => restart());
}

module.exports = { changesPublicProfile, synchronize, startSyncHints, readBatch, encodeCursor, decodeCursor, changeTouches, canReadRoom, lostHistory };
