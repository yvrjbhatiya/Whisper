import test from "node:test";
import assert from "node:assert/strict";
import { conversationRows } from "../src/lib/conversationRows.js";

const source = {name:"dm",peerId:"b",peerAvatar:"old",isDirect:true,unreadCount:2,muted:true};
const entry = {name:"mls:dm",source:"dm",isDirect:true,peer:"b",protocol:"mls"};

test("private row combines counts and keeps original identity and local encrypted preview", () => {
  const latest = {text:"Hello",timestamp:500};
  const [row,other] = conversationRows([source,{name:"public"}],{dm:{text:"older"}},
    [entry],{"mls:dm":3},{"mls:dm":latest});
  assert.equal(row.name,"dm");
  assert.equal(row.encryptedRoom,entry.name);
  assert.equal(row.securePreview,latest);
  assert.equal(row.unreadCount,5);
  assert.equal(row.peerAvatar,"old");
  assert.equal(row.muted,true);
  assert.equal(other.name,"public");
  assert.equal(source.protocol,undefined);
});

test("groups remain pinned and addressable in custom filters even when older history was cleared", () => {
  const group = {name:"g",isPrivate:true,icon:"xx",pinned:true,historyCleared:true,unreadCount:5};
  const rows = conversationRows([source,group],{},[entry,{name:"mls:g",source:"g",isDirect:false,protocol:"mls"}]);
  assert.deepEqual(rows.map(r=>r.name),["g","dm"]);
  assert.equal(rows[0].unreadCount,0);
  assert.equal(rows[0].icon,"xx");
  assert.equal(rows[0].encryptedRoom,"mls:g");
});

test("matching titles or an inconsistent peer do not combine unrelated histories", () => {
  assert.equal(conversationRows([source],{},[{...entry,peer:"other"}]).length,2);
  assert.equal(conversationRows([source],{},[{...entry,source:"elsewhere"}]).length,2);
  assert.equal(conversationRows([{...source,kicked:true}],{},[entry])[0].encryptedRoom,undefined);
  assert.deepEqual(conversationRows([source],{}),[source]);
});
