const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { androidMessageData, validPreviewTicket, ANDROID_PUSH_TTL } = require("../services/pushPayload");
const preview = require("../controllers/notificationPreview");
const { muteFromNotification } = require("../controllers/roomController");
const Room = require("../models/Room");
const User = require("../models/User");
const Message = require("../models/Message");

const key = randomBytes(32).toString("hex");
const device = { userId: "recipient", notificationCredentialHash: key };
const room = { roomName: "route", displayName: "Group title", members: ["recipient","peer"], isDirect: true };
const message = { _id: "a".repeat(24), timestamp: new Date(), text: "Secret message", userId:"peer" };
const push = androidMessageData(room, message, "recipient", key);

test("FCM stays generic and preview tickets are device, room, message and time bound", () => {
  assert.equal(push.body, "New message");
  assert.ok(!JSON.stringify(push).includes("Secret"));
  assert.equal(push.senderId, "");
  assert.ok(validPreviewTicket(device, push));
  for (const patch of [{messageId:"b".repeat(24)}, {room:"other"}, {ticket:null}, {timestamp:"1000000000000"}])
    assert.ok(!validPreviewTicket(device, {...push, ...patch}));
  assert.ok(!validPreviewTicket({...device,userId:"other"}, push));
  assert.ok(!validPreviewTicket({...device,notificationCredentialHash:randomBytes(32).toString("hex")}, push));
  assert.ok(!validPreviewTicket(device, push, Date.now() + ANDROID_PUSH_TTL + 1));
  assert.equal(androidMessageData({...room,roomName:"mls:room"}, message, "recipient", key).ticket, undefined);
});

test("scoped legacy previews enforce access, profile privacy, media labels and independent switches", async t => {
  const user = {_id:device.userId};
  const sender = {_id:"peer",displayName:"Sam",avatar:"cat"};
  const chat = {...room};
  const row = {...message};
  const query = value => ({select: () => ({lean: async () => value})});
  t.mock.method(Room,"findOne",() => query(chat));
  t.mock.method(User,"findOne",condition => {
    assert.equal(condition.blockedUsers.$ne, user._id);
    return query(sender);
  });
  t.mock.method(Message,"findOne",condition => {
    assert.equal(condition.room, room.roomName);
    assert.equal(condition.readBy.$ne, user._id);
    assert.equal(condition.privatelyReadBy.$ne, user._id);
    assert.equal(condition.deleted.$ne, true);
    return query(row);
  });
  const fetch = async (patch = {}) => {
    let result;
    await preview({user:{...user,...patch}, notificationDevice:device,body:push}, {
      set: (name,value) => assert.equal(value,"private, no-store"),
      status(code) { assert.equal(code,204); return this; }, end() {}, json(data) { result = data; },
    });
    return result;
  };
  assert.equal((await fetch()).title,"Sam");
  assert.equal((await fetch()).senderAvatar,"cat");
  assert.equal((await fetch()).body,"Secret message");
  const anonymous = await fetch({notificationSettings:{sender:false}});
  assert.equal(anonymous.title,"Whisper");
  assert.equal(anonymous.senderAvatar,"");
  assert.equal(anonymous.body,"Secret message");
  const hidden = await fetch({notificationSettings:{previews:false}});
  assert.equal(hidden.body,"New message");
  assert.equal(hidden.senderName,"Sam");
  for (const patch of [{mutedRooms:["route"]},{notificationSettings:{enabled:false}},{blockedUsers:["peer"]},
    {hiddenMessages:[message._id]}, {clearedRooms:[{room:"route",clearedAt:message.timestamp}]}])
    assert.equal(await fetch(patch),undefined);
  chat.requestStatus = "pending";
  assert.equal(await fetch(),undefined);
  chat.isDirect = false;
  chat.icon = "sun";
  sender.privacySettings = {avatar:"nobody"};
  row.attachment = {id:"x",mimeType:"image/jpeg",name:"private.jpg"};
  const group = await fetch();
  assert.equal(group.title,"Group title");
  assert.equal(group.senderAvatar,"");
  assert.equal(group.roomIcon,"sun");
  assert.equal(group.body,"Photo");
  chat.bannedMembers = ["recipient"];
  assert.equal(await fetch(),undefined);
});

test("notification mute is add-only, requires membership and never writes a read receipt", async t => {
  const req = {params:{roomName:"route"},user:{_id:"recipient"},notificationDevice:device,
    app:{get:()=>null},body:{muted:false,pinned:true}};
  const res = {status(code) { this.code = code; return this; }, json() {}};
  t.mock.method(Room,"findOne",async () => room);
  const updates = t.mock.method(User,"updateOne",async () => ({}));
  t.mock.method(Message,"updateMany",() => assert.fail("unexpected receipt"));
  await muteFromNotification(req,res);
  assert.deepEqual(updates.mock.calls[0].arguments[1],{$addToSet:{mutedRooms:"route"}});
  for (const patch of [{notificationDevice:null},{user:{_id:"outsider"}},{params:{roomName:"mls:private"}}]) {
    res.code = 200;
    await muteFromNotification({...req,...patch},res);
    assert.equal(res.code,403);
  }
  assert.equal(updates.mock.callCount(),1);
});
