const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Message = require("../models/Message");
const Room = require("../models/Room");
const User = require("../models/User");
const Attachment = require("../models/Attachment");
const MessageCommand = require("../models/MessageCommand");
const { executeMessageCommand } = require("../services/messageCommands");
const { parseMessageCommand } = require("../services/messageCommandInput");

const actor = "aaaaaaaaaaaaaaaaaaaaaaaa";
const peer = "bbbbbbbbbbbbbbbbbbbbbbbb";
const original = "cccccccccccccccccccccccc";
const chain = (result) => ({ select() { return this; }, session: async () => result });

function fixture(t) {
  const rooms = new Map([
    ["room", { roomName: "room", members: [actor, peer], isDirect: true, requestStatus: "accepted" }],
    ["source", { roomName: "source", members: [actor, peer] }],
  ]);
  const users = new Map([[actor, { _id: actor, username: "actor" }], [peer, { _id: peer, username: "peer" }]]);
  const messages = new Map(), commands = new Map(), attachments = new Map();
  let serial = 0;
  let transactionTail = Promise.resolve();
  const by = (rows, filter) => [...rows.values()].find((row) => Object.entries(filter).every(([key, value]) => String(row[key]) === String(value)));
  t.mock.method(mongoose, "startSession", async () => ({
    endSession: async () => {},
    withTransaction(fn) {
      const run = transactionTail.then(fn);
      transactionTail = run.catch(() => {});
      return run;
    },
  }));
  t.mock.method(User, "findOne", (query) => chain(users.get(query._id)));
  t.mock.method(User, "findById", (id) => chain(users.get(id)));
  t.mock.method(User, "updateOne", async (query, update) => {
    const user = users.get(query._id);
    user.hiddenMessages = [...new Set([...(user.hiddenMessages || []), update.$addToSet.hiddenMessages])];
  });
  t.mock.method(Room, "findOne", (query) => chain(rooms.get(query.roomName)));
  t.mock.method(Message, "findOne", (query) => chain(by(messages, query)));
  t.mock.method(Message, "findById", (id) => chain(messages.get(id)));
  t.mock.method(Message, "updateMany", async () => {});
  t.mock.method(Message, "create", async ([row]) => {
    const message = { ...row, _id: String(++serial).padStart(24, "0"), timestamp: new Date(),
      increment() { this.__v = (this.__v || 0) + 1; },
      async save() { messages.set(this._id, this); },
    };
    messages.set(message._id, message);
    return [message];
  });
  t.mock.method(Attachment, "findOne", (query) => chain(by(attachments, query)));
  t.mock.method(Attachment, "create", async ([row]) => {
    const file = { ...row, _id: String(++serial).padStart(24, "0") };
    attachments.set(file._id, file);
    return [file];
  });
  t.mock.method(MessageCommand, "findById", (id) => chain(commands.get(id)));
  t.mock.method(MessageCommand, "create", async ([row]) => { commands.set(row._id, row); return [row]; });
  const send = async (body) => executeMessageCommand(await parseMessageCommand({ room: "room", ...body }), actor);
  return { rooms, users, messages, commands, attachments, send };
}

test("concurrent repeated sends commit once and hard deletion cannot resurrect the message", async (t) => {
  const { send, messages, commands, rooms } = fixture(t);
  const body = { id: "same-id", kind: "text", text: "hello" };
  const [one, two] = await Promise.all([send(body), send(body)]);
  assert.equal(one.message._id, two.message._id);
  assert.equal(one.replay, false);
  assert.equal(two.replay, true);
  assert.equal(messages.size, 1);
  assert.equal(commands.size, 1);
  await assert.rejects(send({ ...body, replyToId: original }), { status: 409 });
  messages.clear();
  assert.equal((await send(body)).message, null);
  assert.equal(messages.size, 0);
  rooms.get("room").bannedMembers = [actor];
  await assert.rejects(send(body), { status: 403 });
});

test("replies, binary payload identity, forwarding and conditional edits keep their original intent", async (t) => {
  const { send, messages, attachments } = fixture(t);
  messages.set(original, { _id: original, room: "source", user: "peer", userId: peer, text: "Original" });
  const media = { id: "media", kind: "attachment", mimeType: "image/gif", name: "sample.gif", text: "caption", binary: "YWJj" };
  const { message } = await send(media);
  assert.equal((await send(media)).replay, true);
  assert.equal(attachments.size, 1);
  await assert.rejects(send({ ...media, binary: "eHl6" }), { status: 409 });
  const forward = { id: "forward", kind: "forward", targetId: original };
  assert.equal((await send(forward)).message.text, "Original");
  await assert.rejects(send({ ...forward, targetId: message._id }), { status: 409 });
  const text = { id: "reply", kind: "text", text: "Replies", replyToId: message._id };
  const reply = (await send(text)).message;
  assert.equal(reply.replyTo.text, "caption");
  const edit = { id: "edit", kind: "edit", targetId: reply._id, baseText: "Replies", text: "Updated" };
  await send(edit);
  assert.equal((await send(edit)).message.text, "Updated");
  await assert.rejects(send({ ...edit, id: "later-edit", text: "Overwrite" }), { status: 409 });
  const deletion = { id: "delete", kind: "delete", targetId: reply._id };
  assert.equal((await send(deletion)).message.deleted, true);
  assert.equal((await send(deletion)).replay, true);
});
