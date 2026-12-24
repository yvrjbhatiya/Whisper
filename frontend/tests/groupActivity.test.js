import { test } from "node:test";
import assert from "node:assert/strict";
import { groupActivityText } from "../src/lib/groupActivity.js";

test("admin promotion is personalized only for its target", () => {
  const notice = { systemAction: "admin_granted", user: "spidee", systemTargets: ["thor-id"], text: "spidee made thor an admin" };
  assert.equal(groupActivityText(notice, "thor-id"), "spidee made you an admin");
  assert.equal(groupActivityText(notice, "other-id"), "spidee made thor an admin");
  assert.equal(groupActivityText({ text: "An older notice" }, "thor-id"), "An older notice");
});
