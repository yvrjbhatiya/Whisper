const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const Room = require("../models/Room");
const User = require("../models/User");
const Message = require("../models/Message");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const controller = require("../controllers/roomController");
const { canSendToRoom } = require("../services/roomPermissions");
const { pushNotification } = require("../services/pushPayload");

const originals = { findOne: Room.findOne, findById: User.findById, updateOne: User.updateOne, startSession: mongoose.startSession, createMessage: Message.create };
after(() => { Room.findOne = originals.findOne; User.findById = originals.findById; User.updateOne = originals.updateOne; mongoose.startSession = originals.startSession; Message.create = originals.createMessage; });
const activity = [];
Message.create = async (message) => { activity.push(message); return message; };
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
const request = (id, body = {}, memberId = "member") => ({ user: { _id: id }, params: { roomName: "test", memberId }, body, app: { get: () => null } });
const makeRoom = () => ({ roomName: "test", owner: "owner", members: ["owner", "admin", "member"], admins: ["owner", "admin"], mutedMembers: [], removedMembers: [], bannedMembers: [], isDirect: false, save: async () => {} });

test("room send permissions protect admins and enforce individual and room restrictions", () => {
  const room = makeRoom();
  assert.equal(canSendToRoom(room, "member"), true);
  room.mutedMembers.push("member");
  assert.equal(canSendToRoom(room, "member"), false);
  assert.equal(canSendToRoom(room, "admin"), true);
  room.mutedMembers = [];
  room.adminsOnlyMessages = true;
  assert.equal(canSendToRoom(room, "member"), false);
  assert.equal(canSendToRoom(room, "owner"), true);
});

test("only admins can change sending permissions and admins cannot be individually restricted", async () => {
  const room = makeRoom(); Room.findOne = async () => room;
  let res = response(); await controller.setRoomMessaging(request("member", { adminsOnly: true }), res);
  assert.equal(res.statusCode, 403); assert.equal(room.adminsOnlyMessages, undefined);
  res = response(); await controller.setRoomMessaging(request("admin", { adminsOnly: true }), res);
  assert.equal(res.body.success, true); assert.equal(room.adminsOnlyMessages, true);
  res = response(); await controller.setMemberMessaging(request("admin", { muted: true }, "owner"), res);
  assert.equal(res.statusCode, 400);
  res = response(); await controller.setMemberMessaging(request("admin", { muted: true }), res);
  assert.deepEqual(room.mutedMembers, ["member"]);
  res = response(); await controller.setMemberMessaging(request("admin", { muted: false }), res);
  assert.deepEqual(room.mutedMembers, []);
});

test("removal records a rejoinable kicked member and strips their admin and send restriction", async () => {
  const room = makeRoom(); room.mutedMembers = ["member"]; Room.findOne = async () => room;
  const res = response(); await controller.removeMember(request("admin"), res);
  assert.equal(res.body.success, true);
  assert(!room.members.includes("member")); assert(room.removedMembers.includes("member")); assert(!room.mutedMembers.includes("member"));
  assert(!room.bannedMembers.includes("member"));
});

test("room admins can appoint another admin but ordinary members cannot", async () => {
  const room = makeRoom(); Room.findOne = async () => room;
  let res = response(); await controller.setAdmin(request("member", { isAdmin: true }, "member"), res);
  assert.equal(res.statusCode, 403);
  res = response(); await controller.setAdmin(request("admin", { isAdmin: true }, "member"), res);
  assert.equal(res.body.success, true); assert(room.admins.includes("member"));
  res = response(); await controller.setAdmin(request("admin", { isAdmin: false }, "owner"), res);
  assert.equal(res.statusCode, 400);
});

test("only admins can update the displayed room profile without changing its identifier", async () => {
  const room = makeRoom(); Room.findOne = async () => room;
  const details = { displayName: "New name", description: "About us", icon: "star" };
  let res = response(); await controller.updateRoomProfile(request("member", details), res);
  assert.equal(res.statusCode, 403); assert.equal(room.displayName, undefined);
  res = response(); await controller.updateRoomProfile(request("admin", { ...details, icon: "user-avatar" }), res);
  assert.equal(res.statusCode, 400);
  res = response(); await controller.updateRoomProfile(request("admin", details), res);
  assert.equal(res.body.success, true); assert.equal(room.roomName, "test");
  assert.equal(room.displayName, "New name"); assert.equal(room.description, "About us"); assert.equal(room.icon, "star");
});

test("an admin can update just the group avatar without changing its name or bio", async () => {
  const room = makeRoom(); room.displayName = "Original"; room.description = "Existing bio"; room.icon = "star";
  Room.findOne = async () => room;
  let res = response();
  await controller.updateRoomProfile(request("member", { icon: "users" }), res);
  assert.equal(res.statusCode, 403);
  assert.equal(room.icon, "star");
  res = response();
  await controller.updateRoomProfile(request("admin", { icon: "users" }), res);
  assert.equal(res.body.success, true);
  assert.equal(room.icon, "users");
  assert.equal(room.displayName, "Original");
  assert.equal(room.description, "Existing bio");
  res = response();
  await controller.updateRoomProfile(request("admin", { icon: "invalid" }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(room.icon, "users");
});

test("group changes record activity only when the change succeeds", async () => {
  activity.length = 0;
  const room = makeRoom(); Room.findOne = async () => room;
  User.findById = () => ({ select: async () => ({ username: "member" }) });
  let res = response();
  await controller.setAdmin(request("member", { isAdmin: true }, "member"), res);
  assert.equal(res.statusCode, 403);
  assert.equal(activity.length, 0);
  res = response();
  await controller.setAdmin(request("owner", { isAdmin: true }, "member"), res);
  assert.equal(res.body.success, true);
  assert.equal(activity.length, 1);
  assert.equal(activity[0].system, true);
  assert.match(activity[0].text, /made member an admin/);
  await controller.setAdmin(request("owner", { isAdmin: true }, "member"), response());
  assert.equal(activity.length, 1);
});

test("group activity uses usernames instead of display names", async () => {
  activity.length = 0;
  const room = makeRoom(); Room.findOne = async () => room;
  User.findById = () => ({ select: async () => ({ username: "target_user", displayName: "Target Name" }) });
  const req = request("owner", { isAdmin: true }, "member");
  req.user.username = "owner_user";
  req.user.displayName = "Owner Name";
  await controller.setAdmin(req, response());
  assert.equal(activity[0].text, "owner_user made target_user an admin");
  assert.equal(activity[0].systemAction, "admin_granted");
  assert.deepEqual(activity[0].systemTargets, ["member"]);
});

test("room member details respect bio and avatar privacy", async () => {
  const room = makeRoom();
  room.populate = async () => { room.members = [
    { _id: "owner", username: "owner", bio: "Owner bio", privacySettings: {} },
    { _id: "member", username: "member", avatar: "fox", bio: "Private bio", privacySettings: { avatar: "nobody", bio: "nobody" } },
  ]; };
  Room.findOne = async () => room;
  const res = response();
  await controller.getRoomDetails(request("owner"), res);
  const member = res.body.room.members.find((item) => item.id === "member");
  assert.equal(member.bio, "");
  assert.equal(member.avatar, "");
  assert.equal(res.body.room.members[0].bio, "Owner bio");
});

test("push notification content is generic", () => {
  assert.deepEqual(pushNotification(), { title: "Whisper", body: "New message" });
});

test("leaving clears the user's history marker and membership in one transaction", async () => {
  const room = makeRoom();
  const user = { _id: "member", clearedRooms: [], pinnedRooms: ["test"], mutedRooms: ["test"], save: async () => {} };
  Room.findOne = () => ({ session: async () => room });
  User.findById = () => ({ session: async () => user });
  mongoose.startSession = async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} });
  const res = response(); await controller.leavePrivateRoom(request("member"), res);
  assert.equal(res.body.success, true); assert(!room.members.includes("member"));
  assert.equal(user.clearedRooms[0].left, true); assert.equal(user.clearedRooms[0].hidden, true);
  assert.deepEqual(user.pinnedRooms, []); assert.deepEqual(user.mutedRooms, []);
});

test("an owner who leaves transfers ownership to another admin", async () => {
  const room = makeRoom();
  const user = { _id: "owner", clearedRooms: [], pinnedRooms: [], mutedRooms: [], save: async () => {} };
  Room.findOne = () => ({ session: async () => room }); User.findById = () => ({ session: async () => user });
  mongoose.startSession = async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} });
  const res = response(); await controller.leavePrivateRoom(request("owner"), res);
  assert.equal(res.body.success, true); assert.equal(room.owner, "admin"); assert(!room.members.includes("owner"));
});

test("rejoining after leaving advances the history cutoff and removes the kicked marker", async t => {
  const room = makeRoom(); room.isPrivate = true; room.inviteId = "ABCDEF12"; room.password = await bcrypt.hash("password", 4); room.members = ["owner", "admin"]; room.removedMembers = ["member"];
  Room.findOne = () => ({ select: async () => room });
  t.mock.method(Room,"findOneAndUpdate",async (filter,change,options)=>{
    assert.equal(filter.inviteId,room.inviteId);
    assert.equal(filter.password,room.password);
    assert.equal(filter.bannedMembers.$ne,"member");
    assert.equal(options.returnDocument,"after");
    room.members.push(change.$addToSet.members);
    room.removedMembers = room.removedMembers.filter(id=>id !== change.$pull.removedMembers);
    return room;
  });
  let update; User.updateOne = async (_filter, body) => { update = body; };
  const req = request("member", { inviteId: "ABCDEF12", password: "password" });
  req.user.clearedRooms = [{ room: "test", clearedAt: new Date(0), hidden: true, left: true }];
  const res = response(); await controller.joinPrivateRoom(req, res);
  assert.equal(res.body.success, true); assert(room.members.includes("member")); assert(!room.removedMembers.includes("member"));
  assert.equal(update.$set["clearedRooms.$.left"], false); assert(update.$set["clearedRooms.$.clearedAt"].getTime() > 0);
});
