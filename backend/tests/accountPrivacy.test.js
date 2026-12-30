const test = require("node:test");
const assert = require("node:assert/strict");
const { privacyPatch, visible, contactsFor } = require("../services/privacy");
const Room = require("../models/Room");

test("privacy audiences distinguish self, accepted contacts, exceptions and blocked accounts", () => {
  const user = { _id: "owner", blockedUsers: ["blocked"],
    privacySettings: { avatar: "contacts", bio: "except", except: ["excluded"], lastSeen: "nobody", online: "lastSeen" } };
  assert.equal(visible(user, "avatar", "owner"), true);
  assert.equal(visible(user, "avatar", "contact", true), true);
  assert.equal(visible(user, "avatar", "stranger"), false);
  assert.equal(visible(user, "bio", "excluded", true), false);
  assert.equal(visible(user, "bio", "blocked", true), false);
  assert.equal(visible(user, "online", "contact", true), false);
  assert.equal(visible({ _id: "legacy" }, "avatar", "stranger"), true);
});

test("privacy patch rejects unsupported fields and sanitizes exception IDs", () => {
  assert.deepEqual(privacyPatch({ typing: true, readReceipts: false }), { typing: true, readReceipts: false });
  const id = "a".repeat(24);
  assert.deepEqual(privacyPatch({ avatar: "except", typing: false, except: [id, id.toUpperCase()] }),
    { avatar: "except", typing: false, except: [id] });
  for (const patch of [{ except: ["invalid"] }, { typing: "false" }, { avatar: "public" },
    { $set: { blockedUsers: [] } }, [], null]) assert.equal(privacyPatch(patch), null);
});

test("contact lookup excludes pending, declined and cancelled requests and banned participants", async (t) => {
  t.mock.method(Room, "find", (filter) => {
    assert.equal(filter.isDirect, true);
    assert.deepEqual(filter.requestStatus.$nin, ["pending", "declined", "cancelled"]);
    assert.deepEqual(filter.members, { $all: ["owner"], $in: ["allowed", "banned"] });
    return { select: () => ({ lean: async () => [
      { members: ["owner", "allowed"] }, { members: ["owner", "banned"], bannedMembers: ["banned"] },
    ] }) };
  });
  assert.deepEqual(await contactsFor("owner", ["allowed", "banned"]), new Set(["allowed"]));
});


test("explicit reaction changes are idempotent and older clients can still toggle", () => {
  const { updateReactions } = require("../services/messageReactions");
  const first = updateReactions([], "me", "X", "add");
  assert.deepEqual(updateReactions(first,"me","X","add"), first);
  assert.deepEqual(updateReactions(first,"me","X"), []);
  assert.deepEqual(updateReactions(first,"me","X","remove"), []);
});
