const { visible: privacyVisible, contactsFor, profileContacts } = require("../services/privacy");
const { logError } = require("../services/safeLog");
const Room = require("../models/Room");
const { maxMembers } = require("../mls/limits");
const { requiresEncryption } = require("../mls/policy");
const Message = require("../models/Message");
const Voice = require("../models/Voice");
const Attachment = require("../models/Attachment");
const User = require("../models/User");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const mongoose = require("mongoose");
const activityGate = require("../config/activityGate");
const { chatRoom, userRoom, memberRooms } = require("../config/socketRooms");
const { isRoomAdmin, canSendToRoom, canReadRoom, protectedDestination } = require("../services/roomPermissions");
const ROOM_ICONS = require("../config/roomIcons");
const { roomActivity } = require("../services/redisRuntime");
const { markChatRead } = require("../services/chatRead");

exports.markRoomRead = async (req, res) => {
  if (req.body?.messageId == null) return res.status(400).json({ error: "Choose a valid message." });
  try {
    const result = await markChatRead(req.user, req.params.roomName, req.body.messageId, req.app.get("io"));
    const sendReadPush = req.app.get("sendReadPush");
    if (result.read && typeof sendReadPush === "function") void sendReadPush(req.user._id, req.params.roomName, result.through);
    res.json({ success: true, ...result });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    throw error;
  }
};

const newInviteId = () => crypto.randomBytes(4).toString("hex").toUpperCase();
const evictMember = async (req, roomName, memberId) => {
  const io = req.app.get("io");
  if (!io) return;
  const scope = io.in(chatRoom(roomName));
  const sockets = await scope.fetchSockets().catch((error) => {
    if (!io.local) throw error;
    return io.local.in(chatRoom(roomName)).fetchSockets();
  });
  sockets.filter((socket) => String(socket.data.user?._id) === String(memberId)).forEach((socket) => socket.leave(chatRoom(roomName)));
};
const reopenHistory = async (user, roomName) => {
  const entry = (user.clearedRooms || []).find((item) => item.room === roomName);
  if (!entry?.hidden) return;
  await User.updateOne({ _id: user._id, "clearedRooms.room": roomName }, { $set: { "clearedRooms.$.hidden": false, "clearedRooms.$.keepVisible": true, "clearedRooms.$.left": false, ...(entry.left && { "clearedRooms.$.clearedAt": new Date() }) } });
};
const notifyRoomChange = (req, room) => req.app.get("io")?.to(room.members.map((id) => userRoom(id))).emit("roomPermissionsUpdated", { room: room.roomName });
const displayUser = (user) => user?.username || "A member";
const memberName = async (id) => {
  try { return displayUser(await User.findById(id).select("displayName username")); }
  catch { return "a member"; }
};
const logRoomActivity = async (req, room, text, targets = [], action) => {
  try {
    const message = await Message.create({ room: room.roomName, user: req.user.username, userId: req.user._id, text, system: true, systemAction: action, systemTargets: targets, readBy: [req.user._id] });
    req.app.get("io")?.to(memberRooms(room)).emit("message", message);
  } catch (error) {
    logError("Couldn't record room activity", error);
  }
};

exports.createRoom = async (req, res) => {
  try {
    const roomName = req.body.roomName?.trim();
    const isPrivate = req.body.isPrivate === true;
    if (!isPrivate) return res.status(400).json({ error: "Public groups are no longer available. Create a private group instead." });
    if (!roomName || roomName.length > 30 || protectedDestination(roomName)) return res.status(400).json({ error: "Enter a valid group name up to 30 characters." });
    if (await Room.exists({ roomName })) return res.status(409).json({ error: "That group name is already in use." });
    if (isPrivate && (!req.body.password || req.body.password.length < 6)) return res.status(400).json({ error: "Group password must be at least 6 characters." });
    let inviteId;
    if (isPrivate) do { inviteId = newInviteId(); } while (await Room.exists({ inviteId }));
    const description = (req.body.description || "").trim();
    if (description.length > 280) return res.status(400).json({ error: "About must be 280 characters or less." });
    await Room.create({ roomName, isPrivate, owner: req.user._id, inviteId, password: isPrivate ? await bcrypt.hash(req.body.password, 12) : undefined, description, members: [req.user._id], admins: [req.user._id] });
    res.json({ success: true, inviteId });
  } catch { res.status(500).json({ error: "Failed to create group." }); }
};

const visibleRoomFilter = (user) => ({ $or: [{ members: user._id }, { removedMembers: user._id, isDirect: { $ne: true } }], bannedMembers: { $ne: user._id }, requestStatus: { $nin: ["pending", "declined", "cancelled"] } });
exports.visibleRoomFilter = visibleRoomFilter;

exports.readRooms = async (user, names, { sync = false } = {}) => {
  const req = { user };
  const read = (query) => sync ? query.readConcern("majority") : query;
  const uid = String(req.user._id);
  const foundRooms = await read(Room.find({ ...visibleRoomFilter(user), ...(names && { roomName: { $in: names } }) }))
    .select("roomName displayName icon isDirect members owner admins adminsOnlyMessages mutedMembers inviteId description")
    .sort({ roomName: 1 }).lean();
  if (!foundRooms.length) return [];

  const peerId = (room) => room.members.find((member) => String(member) !== uid);
  const directRooms = foundRooms.filter((room) => room.isDirect && room.members.length === 2);
  const peerIds = [...new Set(directRooms.map(peerId).filter(Boolean).map(String))];
  const peers = peerIds.length ? await read(User.find({ _id: { $in: peerIds }, isDeleted: { $ne: true } }))
    .select("username displayName avatar lastSeen privacySettings blockedUsers isDeleted").lean() : [];
  const peersById = new Map(peers.map((peer) => [String(peer._id), peer]));
  const rooms = foundRooms.filter((room) => !room.isDirect || (room.members.length === 2 && peersById.has(String(peerId(room)))));
  const clearedAtByRoom = new Map((req.user.clearedRooms || []).map((item) => [item.room, item]));
  const accessible = rooms.filter((room) => room.members.some((member) => String(member) === uid));
  const visible = { _id: { $nin: req.user.hiddenMessages || [] }, deleted: { $ne: true } };
  const directNames = accessible.filter((room) => room.isDirect).map((room) => room.roomName);
  const uncleared = directNames.filter((name) => !clearedAtByRoom.get(name)?.clearedAt);
  const unreadScopes = directNames.filter((name) => clearedAtByRoom.get(name)?.clearedAt)
    .map((room) => ({ room, timestamp: { $gt: clearedAtByRoom.get(room).clearedAt } }));
  if (uncleared.length) unreadScopes.push({ room: { $in: uncleared } });

  const loadActivity = () => Promise.allSettled([
    accessible.length ? read(Room.aggregate([
      { $match: { _id: { $in: accessible.map((room) => room._id) } } },
      { $project: { roomName: 1 } },
      { $lookup: {
        from: Message.collection.name,
        let: { name: "$roomName" },
        pipeline: [
          { $match: { ...visible, $expr: { $eq: ["$room", "$$name"] } } },
          { $sort: { timestamp: -1, _id: -1 } },
          { $limit: 1 },
          { $project: { user: 1, userId: 1, text: 1, timestamp: 1, "voice.id": 1, "attachment.id": 1, "attachment.name": 1, "attachment.mimeType": 1 } },
        ],
        as: "preview",
      } },
      { $project: { _id: "$roomName", message: { $arrayElemAt: ["$preview", 0] } } },
    ])) : [],
    unreadScopes.length ? read(Message.aggregate([
      { $match: { ...visible, $or: unreadScopes, userId: { $ne: req.user._id }, readBy: { $ne: req.user._id }, privatelyReadBy: { $ne: req.user._id } } },
      { $group: { _id: "$room", count: { $sum: 1 } } },
    ])) : [],
  ]);
  const [previewResult, unreadResult] = sync ? await loadActivity() : await roomActivity(user, accessible, async () => {
    const results = await loadActivity();
    if (results.some((result) => result.status === "rejected")) {
      throw Object.assign(new Error("Room activity was partial"), { results });
    }
    return results;
  }).catch((error) => {
    if (!error.results) throw error;
    return error.results;
  });
  if (sync && previewResult.status === "rejected") throw previewResult.reason;
  if (sync && unreadResult.status === "rejected") throw unreadResult.reason;
  if (previewResult.status === "rejected") logError("Room preview query failed", previewResult.reason);
  if (unreadResult.status === "rejected") logError("Room unread count query failed", unreadResult.reason);
  const latestMessages = previewResult.status === "fulfilled" ? previewResult.value : [];
  const unreadCounts = unreadResult.status === "fulfilled" ? unreadResult.value : [];
  const previews = new Map(latestMessages.filter(({ message }) => message).map(({ _id, message }) => [_id, {
    text: message.text || "", voice: Boolean(message.voice?.id), attachment: message.attachment?.id ? { name: message.attachment.name, image: String(message.attachment.mimeType || "").startsWith("image/") } : null, sender: message.user || "",
    senderId: message.userId, timestamp: message.timestamp,
  }]));
  const unreadByRoom = new Map(unreadCounts.map(({ _id, count }) => [_id, count]));
  return rooms.map((room) => {
    const syncIdentity = sync ? { syncId: String(room._id) } : {};
    const kicked = !room.members.some((member) => String(member) === uid);
    if (kicked) return { ...syncIdentity, name: room.roomName, displayName: room.displayName || room.roomName, icon: room.icon || "users", isPrivate: true, isDirect: false, kicked: true, preview: null, unreadCount: 0, pinned: false, muted: false };
    const peer = room.isDirect && peersById.get(String(peerId(room)));
    const blockedByYou = Boolean(peer && (req.user.blockedUsers || []).some((id) => String(id) === String(peer._id)));
    const blockedByPeer = Boolean(peer && (peer.blockedUsers || []).some((id) => String(id) === String(req.user._id)));
    const preview = previews.get(room.roomName);
    const cleared = clearedAtByRoom.get(room.roomName);
    const clearedAt = cleared?.clearedAt;
    const visiblePreview = preview && (!clearedAt || new Date(preview.timestamp) > new Date(clearedAt)) ? preview : null;
    return { ...syncIdentity, name: room.roomName, displayName: peer ? (peer.displayName || peer.username) : (room.displayName || room.roomName), icon: room.icon || "users", peerId: peer?._id, peerDeleted: Boolean(peer?.isDeleted), peerUsername: peer?.isDeleted ? "" : peer?.username, peerAvatar: privacyVisible(peer, "avatar", req.user._id, !blockedByYou && !blockedByPeer) ? peer.avatar || "" : "", peerLastSeen: !blockedByYou && !blockedByPeer && privacyVisible(peer, "lastSeen", req.user._id, true) ? peer.lastSeen : null, isPrivate: !room.isDirect, isDirect: room.isDirect, ...(!room.isDirect && { ownerId: String(room.owner), memberIds: room.members.map(String), adminIds: (room.admins || []).map(String) }), blockedByYou, blockedByPeer, canSend: canSendToRoom(room, req.user._id), historyCleared: Boolean((cleared?.hidden || (room.isDirect && !cleared?.keepVisible)) && clearedAt && !visiblePreview), pinned: (req.user.pinnedRooms || []).includes(room.roomName), muted: (req.user.mutedRooms || []).includes(room.roomName), unreadCount: unreadByRoom.get(room.roomName) || 0, preview: visiblePreview, inviteId: room.inviteId, description: room.description || "", memberCount: room.members.length, isOwner: String(room.owner) === String(req.user._id) || (room.admins || []).some((id) => String(id) === String(req.user._id)) };
  });
};

exports.listRooms = async (req, res) => res.json(await exports.readRooms(req.user));

const clearUserHistory = async (req, res, hide) => {
  const room = await Room.findOne({ roomName: req.params.roomName });
  if (!room || !room.members.some((id) => String(id) === String(req.user._id)) || (room.bannedMembers || []).some((id) => String(id) === String(req.user._id)) || (room.isDirect && room.requestStatus && room.requestStatus !== "accepted")) {
    return res.status(403).json({ error: "Chat unavailable." });
  }
  const clearedAt = new Date();
  const receipt = room.isDirect && req.user.privacySettings?.readReceipts === false ? "privatelyReadBy" : "readBy";
  req.user.clearedRooms = (req.user.clearedRooms || []).filter((entry) => entry.room !== room.roomName);
  req.user.clearedRooms.push({ room: room.roomName, clearedAt, hidden: hide, keepVisible: !hide && req.body?.keepVisible === true });
  if (hide) req.user.pinnedRooms = (req.user.pinnedRooms || []).filter((name) => name !== room.roomName);
  await Promise.all([
    req.user.save(),
    Message.updateMany(
      { room: room.roomName, userId: { $ne: req.user._id }, readBy: { $ne: req.user._id }, privatelyReadBy: { $ne: req.user._id } },
      { $addToSet: { [receipt]: req.user._id, deliveredTo: req.user._id } },
    ),
  ]);
  req.app.get("io")?.to(userRoom(req.user._id)).emit("chatPreferencesUpdated", { room: room.roomName, deleted: hide, cleared: !hide });
  res.json({ success: true, clearedAt });
};
exports.clearHistory = (req, res) => clearUserHistory(req, res, false);
exports.deleteChatForMe = (req, res) => clearUserHistory(req, res, true);

exports.muteFromNotification = (req, res) => {
  if (!req.notificationDevice || protectedDestination(req.params.roomName))
    return res.status(403).json({ error: "Chat unavailable." });
  req.body = { muted: true };
  return exports.updateChatPreferences(req, res);
};

exports.updateChatPreferences = async (req, res) => {
  const room = await Room.findOne({ roomName: req.params.roomName });
  if (!room || !room.members.some((id) => String(id) === String(req.user._id)) || (room.bannedMembers || []).some((id) => String(id) === String(req.user._id)) || (room.isDirect && room.requestStatus && room.requestStatus !== "accepted")) return res.status(403).json({ error: "Chat unavailable." });
  const { pinned, muted } = req.body || {};
  if ((pinned === undefined && muted === undefined) || (pinned !== undefined && typeof pinned !== "boolean") || (muted !== undefined && typeof muted !== "boolean")) return res.status(400).json({ error: "Invalid chat preference." });
  const add = {}; const remove = {};
  if (pinned !== undefined) (pinned ? add : remove).pinnedRooms = room.roomName;
  if (muted !== undefined) (muted ? add : remove).mutedRooms = room.roomName;
  const update = { ...(Object.keys(add).length && { $addToSet: add }), ...(Object.keys(remove).length && { $pull: remove }) };
  await User.updateOne({ _id: req.user._id }, update);
  req.app.get("io")?.to(userRoom(req.user._id)).emit("chatPreferencesUpdated", { room: room.roomName, ...(pinned !== undefined && { pinned }), ...(muted !== undefined && { muted }) });
  res.json({ success: true });
};

exports.deleteHistoryForEveryone = async (req, res) => {
  if (process.env.ACCOUNT_DELETION_SINGLE_INSTANCE !== "true") return res.status(503).json({ error: "Shared history deletion is not enabled on this server. Contact the Whisper administrator." });
  return activityGate.runExclusive(async () => {
    const session = await mongoose.startSession();
    let members;
    try {
      await session.withTransaction(async () => {
        const room = await Room.findOne({ roomName: req.params.roomName }).session(session);
        const id = String(req.user._id);
        if (!(await User.exists({ _id: req.user._id, isDeleted: { $ne: true } }).session(session)) || !canReadRoom(room, id)) {
          const error = new Error("Chat unavailable."); error.status = 403; throw error;
        }
        if (!room.isDirect && String(room.owner) !== id && !(room.admins || []).some((admin) => String(admin) === id)) {
          const error = new Error("Only group owners and admins can delete history for everyone."); error.status = 403; throw error;
        }
        await Message.deleteMany({ room: room.roomName }, { session });
        await Voice.deleteMany({ room: room.roomName }, { session });
        await Attachment.deleteMany({ room: room.roomName }, { session });
        members = room.members.map(String);
      });
      const io = req.app.get("io");
      if (io) io.to(members.map(userRoom)).emit("historyDeleted", { room: req.params.roomName });
      return res.json({ success: true });
    } catch (error) {
      logError("Shared history deletion failed", error);
      return res.status(error.status || 503).json({ error: error.status ? error.message : "Couldn't delete history. Please try again." });
    } finally { await session.endSession(); }
  });
};

exports.createDirectRoom = async (req, res) => {
  const username = req.body.username?.trim().toLowerCase();
  const peer = await User.findOne({ username, isDeleted: { $ne: true } });
  if (!peer) return res.status(404).json({ error: "No user has that username." });
  if (req.body.targetId && String(req.body.targetId) !== String(peer._id)) return res.status(409).json({ error: "This username has changed. Please search again." });
  if (String(peer._id) === String(req.user._id)) return res.status(400).json({ error: "Choose another person to start a direct message." });
  if ((peer.blockedUsers || []).some((id) => String(id) === String(req.user._id)) || (req.user.blockedUsers || []).some((id) => String(id) === String(peer._id))) return res.status(403).json({ error: "This conversation is unavailable." });
  const ids = [String(req.user._id), String(peer._id)].sort();
  const directKey = ids.join(":");
  let room = await Room.findOne({ directKey });
  if (!room) {
    if (!privacyVisible(peer, "requests", req.user._id)) return res.status(403).json({ error: "This user is not accepting message requests." });
    try {
      // Opposite requests share a unique pair. Only the insert chooses the
      // initiator, and neither request can accept on the recipient's behalf.
      room = await Room.findOneAndUpdate({ directKey }, { $setOnInsert: {
        roomName: "dm-" + crypto.randomBytes(12).toString("hex"), isPrivate: true,
        isDirect: true, directKey, members: [req.user._id, peer._id],
        requestStatus: "pending", requestedBy: req.user._id,
      } }, { upsert: true, returnDocument: "after" });
    }
    catch (error) { if (error.code !== 11000) throw error; room = await Room.findOne({ directKey }); }
  } else if (room.requestStatus === "cancelled" || (room.requestStatus === "declined" && String(room.requestedBy) !== String(req.user._id))) {
    if (!privacyVisible(peer, "requests", req.user._id)) return res.status(403).json({ error: "This user is not accepting message requests." });
    room = await Room.findOneAndUpdate({ _id: room._id, requestStatus: room.requestStatus }, { $set: { requestStatus: "pending", requestedBy: req.user._id } }, { new: true }) || await Room.findOne({ directKey });
  }
  if (!room) return res.status(503).json({ error: "Couldn't start the conversation. Please try again." });
  if (room.requestStatus === "declined") return res.status(403).json({ error: "This conversation is unavailable." });
  if (room.requestStatus === "cancelled") return res.status(409).json({ error: "The request changed. Please try again." });
  const status = room.requestStatus === "pending" ? (String(room.requestedBy) === String(req.user._id) ? "outgoing" : "incoming") : "accepted";
  if (status === "accepted") await reopenHistory(req.user, room.roomName);
  if (status !== "accepted") req.app.get("io")?.to([userRoom(req.user._id), userRoom(peer._id)]).emit("messageRequestsUpdated");
  res.json({ success: true, status, room: { name: room.roomName, displayName: peer.username, isPrivate: true, isDirect: true } });
};

exports.readMessageRequests = async (user, { sync = false } = {}) => {
  const query = Room.find({ isDirect: true, requestStatus: "pending", members: user._id })
    .populate({ path: "members", select: "username displayName avatar privacySettings isDeleted",
      ...(sync && { options: { readConcern: { level: "majority" } } }) }).sort({ updatedAt: -1 });
  const rooms = await (sync ? query.readConcern("majority") : query);
  const requests = rooms.flatMap((room) => {
    const peer = room.members.find((member) => String(member._id) !== String(user._id));
    if (!peer || peer.isDeleted) return [];
    return [{ name: room.roomName, direction: String(room.requestedBy) === String(user._id) ? "outgoing" : "incoming", peer: { id: peer._id, username: peer.username, displayName: peer.displayName || peer.username, avatar: privacyVisible(peer, "avatar", user._id) ? peer.avatar || "" : "" } }];
  });
  return requests;
};
exports.listMessageRequests = async (req, res) => res.json({ requests: await exports.readMessageRequests(req.user) });

exports.respondToMessageRequest = async (req, res) => {
  const { action } = req.params;
  if (!['accept', 'decline', 'cancel'].includes(action)) return res.status(400).json({ error: "Invalid request action." });
  const room = await Room.findOne({ roomName: req.params.roomName, isDirect: true, requestStatus: "pending", members: req.user._id });
  if (!room) return res.status(404).json({ error: "This message request is no longer available." });
  if (!room.requestedBy || room.members.length !== 2 || !room.members.some((id) => String(id) === String(room.requestedBy))) return res.status(409).json({ error: "This message request is unavailable." });
  const sender = String(room.requestedBy) === String(req.user._id);
  if ((action === "cancel") !== sender) return res.status(403).json({ error: "You can't perform this action." });
  const peerId = room.members.find((id) => String(id) !== String(req.user._id));
  if (action === "accept") {
    const users = await User.find({ _id: { $in: [req.user._id, peerId] }, isDeleted: { $ne: true } }).select("blockedUsers");
    if (users.length !== 2 || users.some((user) => {
      const otherId = String(user._id) === String(req.user._id) ? peerId : req.user._id;
      return (user.blockedUsers || []).some((id) => String(id) === String(otherId));
    })) return res.status(403).json({ error: "This conversation is unavailable." });
  }
  const nextStatus = { accept: "accepted", decline: "declined", cancel: "cancelled" }[action];
  const updated = await Room.findOneAndUpdate({ _id: room._id, requestStatus: "pending", requestedBy: room.requestedBy }, { $set: { requestStatus: nextStatus } }, { new: true });
  if (!updated) return res.status(409).json({ error: "This message request has already changed. Refresh and try again." });
  req.app.get("io")?.to(room.members.map(userRoom)).emit("messageRequestsUpdated");
  if (nextStatus === "accepted") req.app.get("io")?.to(room.members.map(userRoom)).emit("mls:directory");
  res.json({ success: true, status: nextStatus, room: updated.roomName });
};

exports.findPrivateRoom = async (req, res) => {
  const inviteId = String(req.query.inviteId || "").trim().toUpperCase();
  if (!/^[A-F0-9]{8}$/.test(inviteId)) return res.status(400).json({ error: "Enter a valid eight-character group ID." });
  const room = await Room.findOne({ inviteId, isPrivate: true, isDirect: { $ne: true } }).select("roomName displayName icon description bannedMembers").lean();
  if (!room || (room.bannedMembers || []).some((id) => String(id) === String(req.user._id))) return res.status(404).json({ error: "No group found with that ID." });
  res.json({ room: { name: room.displayName || room.roomName, icon: room.icon || "users", description: room.description || "" } });
};

// Reserve a slot and add the account in one write. A simultaneous password
// join and an admin invitation must not both take the last slot.
async function admitMember(room, memberId, permission, res) {
  const encrypted = requiresEncryption(room);
  const updated = await Room.findOneAndUpdate({
    _id:room._id, isDirect:{$ne:true}, isPrivate:room.isPrivate, ...permission,
    members:{$ne:memberId}, bannedMembers:{$ne:memberId},
    ...(encrypted && {[`members.${maxMembers - 1}`]:{$exists:false}}),
  }, {$addToSet:{members:memberId}, $pull:{removedMembers:memberId}}, {returnDocument:"after"});
  if (!updated) {
    const full = encrypted && await Room.exists({_id:room._id,[`members.${maxMembers - 1}`]:{$exists:true}});
    res.status(409).json({error:full ? `This group is full (${maxMembers} people including the owner).` :
      "Group membership changed. Please refresh and try again."});
  }
  return updated;
}

exports.joinPrivateRoom = async (req, res) => {
  const inviteId = req.body.inviteId?.trim().toUpperCase();
  const { password } = req.body;
  let room = await Room.findOne({ inviteId }).select("+password");
  if (!room || !room.isPrivate || !(await bcrypt.compare(password || "", room.password || ""))) return res.status(403).json({ error: "That group ID or password is incorrect." });
  if ((room.bannedMembers || []).some((id) => String(id) === String(req.user._id))) return res.status(403).json({ error: "You can't join this group." });
  const joined = !room.members.some((id) => String(id) === String(req.user._id));
  if (joined) {
    room = await admitMember(room,req.user._id,{inviteId,password:room.password},res);
    if (!room) return;
  }
  await reopenHistory(req.user, room.roomName);
  if (joined) {
    await logRoomActivity(req, room, `${displayUser(req.user)} joined the group`);
    req.app.get("io")?.to(room.members.map(userRoom)).emit("mls:directory");
  }
  notifyRoomChange(req, room);
  res.json({ success: true, room: { name: room.roomName, displayName: room.displayName || room.roomName, icon: room.icon || "users", isPrivate: true, inviteId: room.inviteId } });
};

exports.joinPublicRoom = async (req, res) => {
  res.status(410).json({ error: "Public groups are no longer available." });
};

exports.deleteRoom = async (req, res) => {
  const room = await Room.findOne({ roomName: req.params.roomName });
  if (!room) return res.status(404).json({ error: "Group not found." });
  if (room.isDirect || String(room.owner) !== String(req.user._id)) return res.status(403).json({ error: "Only the group creator can delete it." });
  await Message.deleteMany({ room: room.roomName });
  await Voice.deleteMany({ room: room.roomName });
  await Attachment.deleteMany({ room: room.roomName });
  await room.deleteOne();
  res.json({ success: true });
};

const roomForMember = async (req, res) => {
  const room = await Room.findOne({ roomName: req.params.roomName });
  if (!room) { res.status(404).json({ error: "Group not found." }); return null; }
  if (room.isDirect || !room.members.some((id) => String(id) === String(req.user._id)) || (room.bannedMembers || []).some((id) => String(id) === String(req.user._id))) {
    res.status(403).json({ error: "You don't have access to this group." }); return null;
  }
  return room;
};

exports.getRoomDetails = async (req, res) => {
  const room = await roomForMember(req, res);
  if (!room) return;
  await room.populate("members", "username displayName avatar bio privacySettings blockedUsers");
  const contacts = await profileContacts(room.members, req.user._id);
  const admins = new Set((room.admins || [room.owner]).map((id) => String(id)));
  res.json({ room: {
    name: room.roomName, displayName: room.displayName || room.roomName, icon: room.icon || "users", description: room.description || "", isPrivate: true, inviteId: room.inviteId,
    ownerId: String(room.owner), isOwner: String(room.owner) === String(req.user._id), adminsOnlyMessages: Boolean(room.adminsOnlyMessages),
    isAdmin: String(room.owner) === String(req.user._id) || admins.has(String(req.user._id)),
    members: room.members.map((member) => ({ id: String(member._id), username: member.username, displayName: member.displayName || member.username, avatar: privacyVisible(member, "avatar", req.user._id, contacts.has(String(member._id))) ? member.avatar || "" : "", bio: privacyVisible(member, "bio", req.user._id, contacts.has(String(member._id))) ? member.bio || "" : "", isAdmin: admins.has(String(member._id)), muted: (room.mutedMembers || []).some((id) => String(id) === String(member._id)) })),
  } });
};

exports.updateRoomProfile = async (req, res) => {
  const room = await roomForMember(req, res);
  if (!room) return;
  if (!isRoomAdmin(room, req.user._id)) return res.status(403).json({ error: "Only group admins can edit group details." });
  const { displayName, description, icon } = req.body || {};
  if (displayName !== undefined && (typeof displayName !== "string" || !displayName.trim() || displayName.trim().length > 30)) return res.status(400).json({ error: "Enter a group name up to 30 characters." });
  if (description !== undefined && (typeof description !== "string" || description.trim().length > 280)) return res.status(400).json({ error: "About must be 280 characters or less." });
  if (icon !== undefined && !ROOM_ICONS.includes(icon)) return res.status(400).json({ error: "Choose a valid group icon." });
  if (displayName === undefined && description === undefined && icon === undefined) return res.status(400).json({ error: "Choose a group detail to update." });
  const changed = [];
  if (displayName !== undefined && (room.displayName || room.roomName) !== displayName.trim()) { changed.push("name"); room.displayName = displayName.trim(); }
  if (description !== undefined && (room.description || "") !== description.trim()) { changed.push("about"); room.description = description.trim(); }
  if (icon !== undefined && (room.icon || "users") !== icon) { changed.push("icon"); room.icon = icon; }
  await room.save(); notifyRoomChange(req, room);
  if (changed.length) await logRoomActivity(req, room, `${displayUser(req.user)} changed the group ${changed.join(", ")}`);
  res.json({ success: true, room: { name: room.roomName, displayName: room.displayName, description: room.description, icon: room.icon } });
};

exports.addMember = async (req, res) => {
  let room = await roomForMember(req, res);
  if (!room) return;
  if (String(room.owner) !== String(req.user._id) && !(room.admins || []).some((id) => String(id) === String(req.user._id))) return res.status(403).json({ error: "Only group admins can add members." });
  const username = req.body.username?.trim().toLowerCase();
  const member = await User.findOne({ username, isDeleted: { $ne: true } });
  if (!member) return res.status(404).json({ error: "No user has that username." });
  if ((room.bannedMembers || []).some((id) => String(id) === String(member._id))) return res.status(403).json({ error: "That user is banned from this group." });
  const alreadyMember = room.members.some((id) => String(id) === String(member._id));
  if (!alreadyMember) {
    const audience = member.privacySettings?.groups;
    const contact = ["contacts", "except"].includes(audience) &&
      (await contactsFor(req.user._id, [member._id])).has(String(member._id));
    if (!privacyVisible(member, "groups", req.user._id, contact) ||
        (req.user.blockedUsers || []).some((id) => String(id) === String(member._id))) {
      return res.status(403).json({ error: "This user does not allow you to add them." });
    }
  }
  if (!alreadyMember) {
    room = await admitMember(room,member._id,{
      $and:[{members:req.user._id},{bannedMembers:{$ne:req.user._id}},
        {$or:[{owner:req.user._id},{admins:req.user._id}]}],
    },res);
    if (!room) return;
    await reopenHistory(member,room.roomName);
    await logRoomActivity(req,room,`${displayUser(req.user)} added ${displayUser(member)}`,[member._id]);
  }
  notifyRoomChange(req, room);
  if (!alreadyMember) req.app.get("io")?.to(room.members.map(userRoom)).emit("mls:directory");
  res.json({ success: true, memberId: String(member._id) });
};

exports.removeMember = async (req, res) => {
  const room = await roomForMember(req, res);
  if (!room) return;
  if (String(room.owner) !== String(req.user._id) && !(room.admins || []).some((id) => String(id) === String(req.user._id))) return res.status(403).json({ error: "Only group admins can remove members." });
  const memberId = req.params.memberId;
  if (String(room.owner) === memberId) return res.status(400).json({ error: "The group owner cannot be removed." });
  if (!room.members.some((id) => String(id) === memberId)) return res.status(404).json({ error: "That user is not in this group." });
  const removedName = await memberName(memberId);
  room.members = room.members.filter((id) => String(id) !== memberId);
  room.admins = (room.admins || [room.owner]).filter((id) => String(id) !== memberId);
  room.mutedMembers = (room.mutedMembers || []).filter((id) => String(id) !== memberId);
  if (!(room.removedMembers || []).some((id) => String(id) === memberId)) room.removedMembers.push(memberId);
  await room.save();
  await evictMember(req, room.roomName, memberId);
  await logRoomActivity(req, room, `${displayUser(req.user)} removed ${removedName}`, [memberId]);
  req.app.get("io")?.to(userRoom(memberId)).emit("roomRemoved", { room: room.roomName });
  notifyRoomChange(req, room);
  res.json({ success: true });
};

exports.setAdmin = async (req, res) => {
  const room = await roomForMember(req, res);
  if (!room) return;
  if (!isRoomAdmin(room, req.user._id)) return res.status(403).json({ error: "Only group admins can choose admins." });
  const memberId = req.params.memberId;
  if (!room.members.some((id) => String(id) === memberId)) return res.status(404).json({ error: "That user is not in this group." });
  if (typeof req.body?.isAdmin !== "boolean") return res.status(400).json({ error: "Choose a valid admin setting." });
  const shouldBeAdmin = req.body.isAdmin;
  if (memberId === String(room.owner) && !shouldBeAdmin) return res.status(400).json({ error: "The group owner must remain an admin." });
  if (!room.admins?.length) room.admins = [room.owner];
  const isAdmin = room.admins.some((id) => String(id) === memberId);
  const changed = shouldBeAdmin !== isAdmin;
  if (shouldBeAdmin && !isAdmin) room.admins.push(memberId);
  if (!shouldBeAdmin && isAdmin) room.admins = room.admins.filter((id) => String(id) !== memberId);
  await room.save();
  if (changed) await logRoomActivity(req, room, `${displayUser(req.user)} ${shouldBeAdmin ? "made" : "removed"} ${await memberName(memberId)} ${shouldBeAdmin ? "an admin" : "as an admin"}`, [memberId], shouldBeAdmin ? "admin_granted" : "admin_revoked");
  notifyRoomChange(req, room);
  res.json({ success: true });
};

exports.setRoomMessaging = async (req, res) => {
  const room = await roomForMember(req, res);
  if (!room) return;
  if (!isRoomAdmin(room, req.user._id)) return res.status(403).json({ error: "Only group admins can change messaging permissions." });
  if (typeof req.body?.adminsOnly !== "boolean") return res.status(400).json({ error: "Choose who can send messages." });
  room.adminsOnlyMessages = req.body.adminsOnly;
  await room.save(); notifyRoomChange(req, room); res.json({ success: true });
};

exports.setMemberMessaging = async (req, res) => {
  const room = await roomForMember(req, res);
  if (!room) return;
  if (!isRoomAdmin(room, req.user._id)) return res.status(403).json({ error: "Only group admins can change messaging permissions." });
  const memberId = req.params.memberId;
  if (!room.members.some((id) => String(id) === memberId)) return res.status(404).json({ error: "That user is not in this group." });
  if (isRoomAdmin(room, memberId)) return res.status(400).json({ error: "Group admins cannot be restricted." });
  if (typeof req.body?.muted !== "boolean") return res.status(400).json({ error: "Choose whether this member can send messages." });
  room.mutedMembers = (room.mutedMembers || []).filter((id) => String(id) !== memberId);
  if (req.body.muted) room.mutedMembers.push(memberId);
  await room.save(); notifyRoomChange(req, room); res.json({ success: true });
};

exports.leavePrivateRoom = async (req, res) => {
  const id = String(req.user._id);
  const session = await mongoose.startSession();
  let room;
  try {
    await session.withTransaction(async () => {
      room = await Room.findOne({ roomName: req.params.roomName }).session(session);
      const user = await User.findById(req.user._id).session(session);
      if (!user || !room || room.isDirect || !room.members.some((member) => String(member) === id) || (room.bannedMembers || []).some((member) => String(member) === id)) { const error = new Error("Chat unavailable."); error.status = 403; throw error; }
      if (String(room.owner) === id) {
        const remaining = room.members.filter((member) => String(member) !== id);
        if (!remaining.length) { const error = new Error("You are the last member. Delete the group instead."); error.status = 400; throw error; }
        const nextOwner = (room.admins || []).find((admin) => String(admin) !== id && remaining.some((member) => String(member) === String(admin))) || remaining[0];
        room.owner = nextOwner;
        if (!(room.admins || []).some((admin) => String(admin) === String(nextOwner))) room.admins.push(nextOwner);
      }
      user.clearedRooms = (user.clearedRooms || []).filter((entry) => entry.room !== room.roomName);
      user.clearedRooms.push({ room: room.roomName, clearedAt: new Date(), hidden: true, keepVisible: false, left: true });
      user.pinnedRooms = (user.pinnedRooms || []).filter((name) => name !== room.roomName);
      user.mutedRooms = (user.mutedRooms || []).filter((name) => name !== room.roomName);
      room.members = room.members.filter((member) => String(member) !== id);
      room.admins = (room.admins || []).filter((member) => String(member) !== id);
      room.mutedMembers = (room.mutedMembers || []).filter((member) => String(member) !== id);
      room.removedMembers = (room.removedMembers || []).filter((member) => String(member) !== id);
      await user.save({ session });
      await room.save({ session });
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    logError("Leaving room failed", error);
    return res.status(503).json({ error: "Couldn't leave the group. Please try again." });
  } finally { await session.endSession(); }
  await evictMember(req, room.roomName, id);
  await logRoomActivity(req, room, `${displayUser(req.user)} left the group`);
  req.app.get("io")?.to(userRoom(id)).emit("roomLeft", { room: room.roomName });
  notifyRoomChange(req, room); res.json({ success: true });
};

exports.banMember = async (req, res) => {
  const room = await roomForMember(req, res);
  if (!room) return;
  if (String(room.owner) !== String(req.user._id) && !(room.admins || []).some((id) => String(id) === String(req.user._id))) return res.status(403).json({ error: "Only group admins can ban members." });
  if (room.isPrivate || room.isDirect) return res.status(400).json({ error: "Banning is available for public groups only." });
  const memberId = req.params.memberId;
  if (String(room.owner) === memberId) return res.status(400).json({ error: "The group owner cannot be banned." });
  if (!room.members.some((id) => String(id) === memberId)) return res.status(404).json({ error: "That user is not in this group." });
  room.members = room.members.filter((id) => String(id) !== memberId);
  room.admins = (room.admins || [room.owner]).filter((id) => String(id) !== memberId);
  if (!(room.bannedMembers || []).some((id) => String(id) === memberId)) room.bannedMembers.push(memberId);
  await room.save();
  await evictMember(req, room.roomName, memberId);
  res.json({ success: true });
};
