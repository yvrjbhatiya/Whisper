const assert = require("node:assert/strict");
const { build } = require("esbuild");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function run() {
  const bundle = await build({
    stdin: {
      contents: `
        import { createRoot } from "react-dom/client";
        import { useState } from "react";
        import PrivacyControls from "./src/utility/PrivacyControls";
        import SettingsPage from "./src/utility/SettingsPage";
        import ProfilePage from "./src/utility/ProfilePage";
        import NotificationsPopover from "./src/utility/NotificationsPopover";
        import { useActions } from "./src/lib/useActions";
        import { mergeAccount } from "./src/lib/actionState";
        window.requests = [];
        window.errors = [];
        function Fixture() {
          const [user, setUser] = useState({ id: "a", username:"fixture", privacySettings: {} });
          const [notifications, showNotifications] = useState(false);
          const [profile, showProfile] = useState(false);
          const [requests, showRequests] = useState(false);
          const actions = useActions();
          window.openRequests = () => showRequests(true);
          if (requests) return <NotificationsPopover tab="requests" loading pending={actions.pending}
            requests={["first","second"].map(name => ({name,direction:"incoming",peer:{username:name}}))}
            onAction={(item,action) => actions.run(item.name, () => new Promise(resolve => {window.endAction = resolve;}), action)}/>;
          window.openNotifications = () => showNotifications(true);
          window.openProfile = () => showProfile(true);
          const onSave = (next, fields) => setUser(old => mergeAccount(old, next, fields));
          if (profile) return <ProfilePage user={user} token="fixture" onSave={onSave} onBack={() => showProfile(false)}/>;
          return notifications
            ? <SettingsPage section="notifications" user={user} token="fixture" onSave={onSave}/>
            : <PrivacyControls user={user} token="fixture" onSave={onSave}/>;
        }
        createRoot(document.querySelector("main")).render(<Fixture/>);
      `,
      resolveDir: require("node:path").resolve(__dirname, ".."), loader: "jsx"
    },
    plugins: [{
      name: "controlled-api",
      setup(builder) {
        builder.onResolve({ filter: /\/(MotionPanel|RoomIcon|Modal|Avatar|AvatarPicker|AccountPage|StoragePage|DevicesPage|AppLockSettings|EncryptionStatus|config|appUpdater)$/ },
          args => ({ path: args.path, namespace: "unused" }));
        builder.onLoad({ filter: /.*/, namespace: "unused" }, () => ({ contents:
          "export default props => props.children || null; export const API_URL = '', getAndroidVersion = () => {};" }));
        builder.onResolve({ filter: /(?:lib|\.)\/(api|notify)$/ }, args => ({ path: args.path, namespace: "mock" }));
        builder.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: `
          export const notify = {fail: () => window.errors.push(true)};
          export const apiRead = () => { throw Error("Unexpected background read"); };
          export const apiFetch = (_, {body}) => new Promise((resolve, reject) => {
            window.requests.push({body, ok: () => resolve({user: {id:"a", ...body}}), fail: () => reject(Error("Offline"))});
          });
        ` }));
      }
    }],
    jsx: "automatic", bundle: true, write: false, loader:{".svg":"dataurl"},
    define: {"process.env.NODE_ENV": '"production"', "import.meta.env": "{}"}
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: {width: 360, height: 500} });
    page.setDefaultTimeout(4500);
    page.on("pageerror", e => console.error(e.message));
    await page.setContent("<main></main>");
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const typing = page.getByRole("switch").first();
    const receipts = page.getByRole("switch").last();
    await typing.focus();
    await page.keyboard.press("Space");
    await page.waitForFunction(() => window.requests.length === 1);
    const disabled = await page.locator(":disabled").count();
    const optimistic = !(await typing.isChecked());
    console.log({ disabled, optimistic });
    if (process.argv.includes("--baseline")) return;
    assert.equal(disabled, 0);
    assert(optimistic);
    await page.keyboard.press("Space");
    assert(await typing.isChecked());
    await receipts.click();
    assert.equal(await receipts.isChecked(), false);
    assert.equal(await page.evaluate(() => window.requests.length), 2);
    await page.evaluate(() => window.requests[1].ok());
    await page.evaluate(() => window.requests[0].ok());
    await page.waitForFunction(() => window.requests.length === 3);
    assert(await typing.isChecked());
    await page.evaluate(() => window.requests[2].fail());
    await page.waitForFunction(() => window.errors.length === 1);
    assert.equal(await typing.isChecked(), false);
    assert.equal(await receipts.isChecked(), false);
    assert.equal(await page.locator(":disabled").count(), 0);
    console.log("Independent switches, ordered saves, scoped rollback passed");
    await page.evaluate(() => window.openNotifications());
    const direct = page.getByRole("switch", {name:"Direct messages"});
    const previews = page.getByRole("switch", {name:"Message previews"});
    await direct.click();
    await previews.click();
    assert.deepEqual(await page.evaluate(() => window.requests.slice(3).map(r => r.body)), [
      {notificationSettings:{direct:false}}, {notificationSettings:{previews:false}}
    ]);
    await page.evaluate(() => { window.requests[4].ok(); window.requests[3].fail(); });
    await page.waitForFunction(() => window.errors.length === 2);
    assert(await direct.isChecked());
    assert.equal(await previews.isChecked(), false);
    assert(await previews.evaluate(node => document.activeElement === node));
    console.log("Concurrent notification patches, focus and failure isolation passed");
    await page.evaluate(() => window.openProfile());
    const bio = page.getByLabel("Bio", {exact:true});
    await bio.fill("First draft");
    await page.getByRole("button", {name:"Save changes"}).click();
    assert.equal(await page.getByLabel("Choose avatar").isDisabled(), false);
    await bio.fill("Second draft");
    await bio.evaluate(field => field.setSelectionRange(3, 6));
    assert.deepEqual(await page.evaluate(() => window.requests[5].body), {bio:"First draft"});
    await page.evaluate(() => window.requests[5].ok());
    await page.getByRole("button", {name:"Save changes"}).waitFor();
    assert.deepEqual(await bio.evaluate(field => [
      field.value, document.activeElement === field, field.selectionStart, field.selectionEnd
    ]), ["Second draft", true, 3, 6]);
    console.log("Profile edits and selection survive delayed saves");
    await page.evaluate(() => window.openRequests());
    const decline = page.getByLabel("Decline request from first");
    await decline.click();
    assert(await decline.isDisabled());
    assert(await page.getByLabel("Accept request from first").isDisabled());
    assert(await page.getByLabel("Accept request from second").isEnabled());
    await page.evaluate(() => window.endAction());
    await page.waitForFunction(() => !document.querySelector('[aria-label="Decline request from first"]').disabled);
    console.log("Cached requests remain available during refresh with per-row actions");
  } finally { await browser.close(); }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
