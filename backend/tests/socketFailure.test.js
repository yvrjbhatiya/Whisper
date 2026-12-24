const { test } = require("node:test");
const assert = require("node:assert/strict");
const { reportSocketFailure } = require("../services/socketFailure");

test("failed acknowledged sends get a single immediate error response", () => {
  for (const event of ["sendMessage", "sendAttachment", "sendVoice", "deleteMessage"]) {
    let response;
    let emitted = false;
    reportSocketFailure(event, [{}, (result) => { response = result; }], { [event]: "Please retry." }, () => { emitted = true; });
    assert.deepEqual(response, { ok: false, error: "Please retry." });
    assert.equal(emitted, false);
  }
});

test("unacknowledged failures are reported to the client", () => {
  let message;
  reportSocketFailure("sendVoice", [{}], { sendVoice: "Voice failed." }, (value) => { message = value; });
  assert.equal(message, "Voice failed.");
});
