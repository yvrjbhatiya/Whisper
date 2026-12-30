import assert from "node:assert/strict";
import test from "node:test";
import {
  createApplicationMessage, createCommit, createGroup, defaultCredentialTypes, defaultProposalTypes,
  generateKeyPackage, getCiphersuiteImpl, getGroupMembers, joinGroup, processKeyPackage, processMessage,
} from "ts-mls";
import { identity, suiteName, utf8, text } from "./wire.js";

test("removed MLS leaf cannot open the next application message even with access to relay bytes",async () => {
  const cipherSuite = await getCiphersuiteImpl(suiteName);
  const packages = await Promise.all(["owner","member","removed"].map(name =>
    generateKeyPackage({cipherSuite,credential:{credentialType:defaultCredentialTypes.basic,identity:utf8(name)}})));
  const context = {cipherSuite,authService:{
    batchSize:3,
    async validateCredentialBatch(batch) {
      const known = leaf => packages.some(({publicPackage:{leafNode}}) =>
        identity(leafNode) === identity(leaf) && Buffer.from(leafNode.signaturePublicKey).equals(leaf.signaturePublicKey));
      return batch.flat().every(known) ? {kind:"ok"} : {kind:"error",error:"Unknown member"};
    },
  }};
  const initial = await createGroup({context,groupId:utf8("local-rotation"),keyPackage:packages[0].publicPackage,
    privateKeyPackage:packages[0].privatePackage});
  const replacement = await generateKeyPackage({cipherSuite,
    credential:{credentialType:defaultCredentialTypes.basic,identity:utf8("member")}});
  await assert.rejects(processKeyPackage({context,state:initial,keyPackage:replacement.publicPackage}),/Unknown member/);
  const extraProposals = await Promise.all(packages.slice(1).map(p =>
    processKeyPackage({context,state:initial,keyPackage:p.publicPackage})));
  const added = await createCommit({context,state:initial,extraProposals,ratchetTreeExtension:true});
  const [recipient,former] = await Promise.all(packages.slice(1).map(p => joinGroup({context,
    keyPackage:p.publicPackage,privateKeys:p.privatePackage,welcome:structuredClone(added.welcome.welcome)})));
  const before = await createApplicationMessage({context,state:added.newState,message:utf8("before")});
  const damaged = structuredClone(before.message);
  damaged.privateMessage.ciphertext[0] ^= 1;
  await assert.rejects(processMessage({context,state:structuredClone(former),message:damaged}));
  const authorized = await processMessage({context,state:former,message:structuredClone(before.message)});
  assert.equal(text(authorized.message),"before");
  await assert.rejects(processMessage({context,state:structuredClone(authorized.newState),message:structuredClone(before.message)}));
  const removed = getGroupMembers(before.newState).map(identity).indexOf("removed");
  const change = await createCommit({context,state:before.newState,
    extraProposals:[{proposalType:defaultProposalTypes.remove,remove:{removed}}]});
  const accepted = await processMessage({context,state:recipient,message:structuredClone(change.commit)});
  assert.equal(accepted.actionTaken,"accept");
  assert.deepEqual(getGroupMembers(accepted.newState).map(identity),["owner","member"]);
  const after = await createApplicationMessage({context,state:change.newState,message:utf8("after")});
  const delivered = await processMessage({context,state:accepted.newState,message:structuredClone(after.message)});
  assert.equal(text(delivered.message),"after");
  await assert.rejects(processMessage({context,state:structuredClone(authorized.newState),message:structuredClone(after.message)}));
  const revoked = await processMessage({context,state:authorized.newState,message:structuredClone(change.commit)})
    .catch(() => null);
  if (revoked?.newState) await assert.rejects(processMessage({context,state:revoked.newState,message:after.message}));
});
