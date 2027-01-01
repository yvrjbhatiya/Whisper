import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const startupScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];

test("startup applies the saved theme and text size before React loads", () => {
  for (const [mode, systemDark, dark] of [
    ["system", true, true], ["system", false, false],
    ["light", true, false], ["dark", false, true], [null, true, true],
  ]) {
    const saved = { whisperThemeMode: mode, whisperTheme: dark ? "light" : "dark", whisperFontSize: "large" };
    const root = { style: {}, classList: { toggle: (name, active) => assert.deepEqual([name, active], ["dark", dark]) } };
    let themeColor, loaded;
    const fonts = {media:"print"};
    runInNewContext(startupScript, {
      document: {
        addEventListener(event,fn) { assert.equal(event,"DOMContentLoaded"); loaded=fn; },
        getElementById(id) { assert.equal(id,"whisper-fonts"); return fonts; },
        documentElement: root, querySelector: () => ({ setAttribute: (_, value) => { themeColor = value; } }) },
      window: { matchMedia: () => ({ matches: systemDark }) },
      localStorage: { getItem: (key) => saved[key] },
    });
    assert.equal(root.style.fontSize, "19px");
    loaded();
    assert.equal(fonts.media,"all");
    assert.equal(themeColor, dark ? "#141414" : "#f5f7fd");
  }
});
