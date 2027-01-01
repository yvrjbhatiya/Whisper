import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { buildSync } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fileURLToPath } from "node:url";
import { accountEncryption, conversationEncryption, encryptionText } from "../src/lib/encryptionStatus.js";

const room = { name: "mls:sample", protocol: "mls", roster: { device: "a" } };
const verifiedSession = { room: room.name, device: "a", epoch: 3, encryptedOnly: true };
const view = { state: "ready", verifiedSession, members: ["a", "b"], pins: { a: "first", b: "second" } };

test("availability, legacy content and verified conversations are distinct", () => {
  assert.equal(accountEncryption(null), "inactive");
  assert.equal(accountEncryption({ rows:[room], runtime:{} }), "available");
  assert.equal(accountEncryption(null,true), "unavailable");
  assert.equal(conversationEncryption({ name:"chat", isDirect:true }, view), "legacy");
  assert.equal(conversationEncryption({ roomName:"group", isPrivate:true }, view), "legacy");
  assert.equal(conversationEncryption({ name:"mls:reserved" }), "unavailable");
  assert.equal(conversationEncryption({ protocol:"unknown" }), "unavailable");
  assert.equal(conversationEncryption(room), "unavailable");
  assert.ok(encryptionText.legacy.startsWith("Older messages"));
});

test("verification is bound to the current device, epoch, roster, transport and room", () => {
  for (const state of ["opening","offline","verify","error","ready"]) {
    assert.equal(conversationEncryption(room,{...view,state}),
      ({opening:"initializing",offline:"verify",verify:"verify",error:"unavailable",ready:"verified"})[state]);
  }
  for (const patch of [{room:"another"},{device:"b"},{epoch:0},{encryptedOnly:false}])
    assert.equal(conversationEncryption(room,{...view,verifiedSession:{...verifiedSession,...patch}}),"unavailable");
  for (const patch of [{verifiedSession:null},{members:["b"]},{members:["a","a"]},{pins:{b:"peer"}},{members:["a","b","c"]}])
    assert.equal(conversationEncryption(room,{...view,...patch}), "unavailable");
  assert.equal(conversationEncryption(room,{...view,verifiedSession:{...verifiedSession,rotating:true}}),"initializing");
  assert.equal(conversationEncryption(room,{...view,online:false}), "verified");
  assert.equal(conversationEncryption(room,{...view,verificationFailed:true}), "unavailable");
  assert.equal(conversationEncryption(room,{...view,verifiedSession:{...verifiedSession,mismatch:{b:true}}}),"mismatch");
  assert.equal(conversationEncryption(room,{state:"setup"}),"initializing");
});

test("a group waits for the actual MLS membership, including membership changes", () => {
  const group = {...room,group:{members:["a","b","c"]}};
  assert.equal(conversationEncryption(group,view),"initializing");
  assert.equal(conversationEncryption(group,{...view,state:"opening"},{profile:true}),"initializing");
  assert.equal(conversationEncryption(group,{...view,members:["a","b","d"],pins:{...view.pins,d:"D"}}),"initializing");
  assert.equal(conversationEncryption(group,{...view,members:["a","b","c"],pins:{...view.pins,c:"C"}}),"verified");
});

test("a profile may show a saved session after leaving the chat without enabling sends", () => {
  const closed = {...view,state:"opening"};
  const status = patch => conversationEncryption(room,{...closed,...patch},{profile:true});
  assert.equal(conversationEncryption(room,closed),"initializing");
  assert.equal(status({}),"verified");
  assert.equal(status({verifiedSession:null}),"initializing");
  assert.equal(status({verifiedSession:{...verifiedSession,room:"other"}}),"initializing");
  assert.equal(status({verifiedSession:{...verifiedSession,rotating:true}}),"initializing");
  assert.equal(status({verifiedSession:{...verifiedSession,mismatch:{b:true}}}),"mismatch");
  assert.equal(status({verificationFailed:true}),"unavailable");
});

test("only verified chats show verified status and legacy warnings are scoped to mixed history", () => {
  const bundle = buildSync({
    entryPoints: [fileURLToPath(new URL("../src/utility/EncryptionStatus.jsx",import.meta.url))],
    bundle:true, platform:"node", packages:"external", jsx:"automatic", format:"cjs", write:false,
  });
  const compiled = {};
  new Function("module","require",bundle.outputFiles[0].text)(compiled,createRequire(import.meta.url));
  const render = props => renderToStaticMarkup(createElement(compiled.exports.default,props));
  assert.match(render({room,view}),/data-encryption="verified"/);
  assert.match(render({room,view}),/Messages and media are end-to-end encrypted/);
  assert.doesNotMatch(render({room,view}),/Older messages/);
  assert.match(render({room:{...room,hasLegacyHistory:true},view}),/Older messages/);
  for (const state of ["opening","verify","error"]) {
    const markup = render({room,view:{...view,state}});
    assert.ok(markup.includes(encryptionText[conversationEncryption(room,{state})]));
    assert.doesNotMatch(markup,/data-encryption="verified"|Messages and media are end-to-end encrypted/);
  }
  assert.match(render({room:{name:"ordinary"}}),/readable by the server/);
  assert.match(render({account:{}}),/currently inactive/);
  assert.doesNotMatch(render({account:{directory:{rows:[room],runtime:{}}}}),/Messages and media are end-to-end encrypted/);
});
