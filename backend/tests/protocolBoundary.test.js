const test = require("node:test");
const assert = require("node:assert/strict");
const { parseMessageCommand } = require("../services/messageCommandInput");
const { canSendToRoom } = require("../services/roomPermissions");

test("Protected identifiers cannot be targeted by legacy commands or group admins", async () => {
  for (const room of ["mls-fixture-test","mls:room","!" + "a".repeat(43), "!old:whisper.test", "matrix:v1:room"]) {
    assert.equal(canSendToRoom({ roomName: room, owner: "a" }, "a"), false);
    for (const kind of ["attachment", "text", "voice", "forward", "edit", "delete"])
      await assert.rejects(parseMessageCommand({ id: "id", kind, room }), /Unsupported room protocol/);
  }
  await assert.rejects(parseMessageCommand({ protocol: "matrix", room: "dm" }), /Unsupported room protocol/);
});
