const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Types } = require("mongoose");
const { getMessages } = require("../controllers/messageController");
const Message = require("../models/Message");
const Room = require("../models/Room");

const id = (value) => new Types.ObjectId(value.toString(16).padStart(24, "0"));
const date = new Date("2026-10-10T12:00:00Z");

function setup(t, { banned = false } = {}) {
  const viewer = id(99);
  const ids = [1, 2, 3, 4, 5].map(id);
  const rows = ids.map((_id, index) => ({
    _id, room: "group", user: "sender", text: "example",
    ...(index ? { timestamp: date } : {}),
    ...(index === 4 && { replyTo: { id: ids[3], text: "Hidden content" } }),
  }));
  const original = { room: Room.findOne, find: Message.find, findOne: Message.findOne };
  t.after(() => { Room.findOne = original.room; Message.find = original.find; Message.findOne = original.findOne; });
  let queryCount = 0;
  Room.findOne = () => ({ select() { return this; }, lean: async () => ({ members: [viewer], bannedMembers: banned ? [viewer] : [] }) });
  const matches = (row, query) => Object.entries(query).every(([key, condition]) => {
    if (key === "$and") return condition.every((branch) => matches(row, branch));
    if (key === "$or") return condition.some((branch) => matches(row, branch));
    const val = row[key];
    if (condition === null) return val == null;
    if (condition instanceof Date || condition instanceof Types.ObjectId || typeof condition !== "object") return String(condition) === String(val);
    if (condition.$type) return val instanceof Date;
    if (condition.$lt) return val != null && String(val.valueOf()) < String(condition.$lt.valueOf());
    if (condition.$gt) return val != null && String(val.valueOf()) > String(condition.$gt.valueOf());
    if (condition.$lte) return val != null && String(val.valueOf()) <= String(condition.$lte.valueOf());
    throw new Error(`Unexpected condition for ${key}`);
  });
  Message.findOne = (filter) => ({ select() { return this; }, lean: async () => rows.find((row) => matches(row, filter)) });
  Message.find = (filter) => {
    queryCount++;
    let limit = Infinity;
    let order = 1;
    return {
      select() { return this; },
      sort(fields) { assert.equal(fields.timestamp, fields._id); order = fields.timestamp; return this; },
      limit(count) { limit = count; return this; },
      lean: async () => rows.filter((row) => matches(row, filter)).sort((a, b) => order *
        ((Number(a.timestamp) || 0) - (Number(b.timestamp) || 0) || String(a._id).localeCompare(String(b._id)))
      ).slice(0, limit),
    };
  };
  const request = async (query = {}, room = "group", clearedRooms = []) => {
    const res = { code: 200, status(code) { this.code = code; return this; }, json(value) { this.body = value; } };
    await getMessages({ params: { room }, query, user: { _id: viewer, hiddenMessages: [ids[3]], clearedRooms } }, res);
    return res;
  };
  return { request, count: () => queryCount };
}

const numbers = (rows) => rows.map((row) => Number.parseInt(String(row._id), 16));

test("history pages are stable across equal timestamps and include undated legacy rows", async (t) => {
  const { request } = setup(t);
  const first = (await request({ limit: "2" })).body;
  assert.deepEqual(numbers(first.messages), [4, 5]);
  assert.equal(first.messages[0].deleted, true);
  assert.equal(first.messages[0].text, undefined);
  assert.equal(first.messages[1].replyTo.text, "Message deleted");
  const second = (await request({ limit: "2", before: first.nextCursor })).body;
  assert.deepEqual(numbers(second.messages), [2, 3]);
  const third = (await request({ limit: "2", before: second.nextCursor })).body;
  assert.deepEqual(numbers(third.messages), [1]);
  assert.equal(third.nextCursor, null);
  assert.deepEqual(numbers((await request()).body), [1, 2, 3, 4, 5]);
  assert.equal((await request({ before: first.nextCursor }, "different")).code, 400);
  assert.equal((await request({ limit: "51" })).code, 400);
});

test("history jumps support forward paging and enforce clear-history boundaries", async (t) => {
  const { request } = setup(t);
  const around = (await request({ limit: "2", around: String(id(2)) })).body;
  assert.deepEqual(numbers(around.messages), [1, 2]);
  const newer = (await request({ limit: "2", after: around.newerCursor })).body;
  assert.deepEqual(numbers(newer.messages), [3, 4]);
  assert.equal((await request({ around: String(id(2)) }, "group", [{ room: "group", clearedAt: date }])).code, 404);
});

test("banned viewers cannot fetch a history page", async (t) => {
  const { request, count } = setup(t, { banned: true });
  assert.equal((await request({ limit: "40" })).code, 403);
  assert.equal(count(), 0);
});
