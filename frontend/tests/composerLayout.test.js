import { test } from "node:test";
import assert from "node:assert/strict";
import { editSelection, panelLayout } from "../src/lib/composerLayout.js";

test("only the portion of the keyboard released by the viewport is reserved", () => {
  for (const measured of [240, 310, 395]) {
    for (const covered of [measured, 200, 50, 0, 100, measured]) {
      const { content, offset } = panelLayout({ resting: 735, available: 735 - covered, measured });
      assert.equal(content, measured);
      assert.equal(covered + (735 - covered - offset), measured);
    }
  }
});

test("panel fits short screens and emoji search stays compact above the IME", () => {
  const metrics = { resting: 750, available: 430 };
  assert.equal(panelLayout({ ...metrics, searching: true }).content, 120);
  assert.equal(panelLayout({ resting: 800, available: 800, searching: true }).content, 120);
  assert.equal(panelLayout({ ...metrics, searching: false }).compact, false);
  assert.equal(panelLayout({ resting: 350, available: 350, measured: 350 }).content, 185);
  assert.equal(panelLayout({ resting: 800, available: 800 }).content, 320);
  assert.equal(panelLayout({ resting: 600, available: 600 }).content, 280);
});

test("picker replaces the selected range and backspaces complete emoji sequences", () => {
  const emoji = "👩🏾‍💻";
  const result = editSelection("abcd", 1, 3, emoji);
  assert.deepEqual(result, { value: "a" + emoji + "d", cursor: 1 + emoji.length });
  assert.deepEqual(editSelection(result.value, result.cursor, result.cursor, ""), { value: "ad", cursor: 1 });
  assert.deepEqual(editSelection("abc", 0, 0, ""), { value: "abc", cursor: 0 });
});
