import {
  joinGroupExternal, createGroupInfoWithExternalPubAndRatchetTree, senderTypes, contentTypes,
  base64ToBytes, bytesToBase64, clientStateDecoder, clientStateEncoder, createApplicationMessage,
  createCommit, createGroup, decode, defaultCredentialTypes, encode, generateKeyPackage,
  getCiphersuiteImpl, getGroupMembers, getLeafNodeAt, getOwnLeafNode, joinGroup,
  processKeyPackage, processMessage, protocolVersions, wireformats, zeroOutUint8Array,
  privateKeyPackageEncoder, privateKeyPackageDecoder, defaultProposalTypes,
} from "ts-mls";
import { accountOf, changeRoster, reconcileRoster, validDevice, maxDevices, maxMembers, devicesPerAccount } from "./roster.js";
import { InvalidAction } from "../lib/mlsTimeline.js";
import { uploadWindow } from "./uploadWindow.js";
import { mediaTransport } from "./media.js";
import { io } from "socket.io-client";
import { openMlsQueue } from "../lib/mlsQueue.js";
import { identity, validId, pack, readFrame, suiteName, text, utf8, validateFrame } from "./wire.js";

const fixture = import.meta.env.MODE === "mls-stage" || import.meta.env.MODE === "mls-probe";
const native = location.origin === "https://localhost" && window.Capacitor?.getPlatform() === "android";
if (!isSecureContext || !navigator.locks || (fixture ? !native && location.hostname !== "127.0.0.1" : location.protocol !== "https:")) throw new Error("Unsupported origin");

// Refresh on an authenticated sync, without a background timer or delaying
// an already queued send. Each device maintains its own refresh deadline.
const refreshInterval = 7 * 24 * 60 * 60 * 1000;
const suite = getCiphersuiteImpl(suiteName);
const encodeState = state => {
  const bytes = encode(clientStateEncoder, state);
  try { return bytesToBase64(bytes); }
  finally { bytes.fill(0); }
};
const decodeState = data => {
  const bytes = base64ToBytes(data);
  return decode(clientStateDecoder, bytes);
};

export async function device({ me, peer, room, token, origin, session, adapter, getToken, signal, group, directory }) {
  if (fixture && (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || (!native && origin !== location.origin)))
    throw new Error("Invalid fixture origin");
  if (!fixture && (!adapter || !session || !/^mls:[a-f0-9]{24}$/.test(room) || !/^https:\/\//.test(origin) || new URL(origin).origin !== origin)) throw new Error("Invalid secure endpoint");
  const base = fixture ? origin+"/probe" : origin+"/api/mls/v1/"+room;
  const scope = !fixture ? "whisper-mls-v1:"+me+":"+room+":"+session : (native ? "whisper-matrix-stage-1:" : "") + "whisper-mls-probe:" + me + ":" + room + (session ? ":" + session + ":" + peer : "");
  const participants = directory?.initial || [me,peer];
  const known = directory?.known || participants;
  const admin = directory?.admin;
  const automatic = !fixture && directory?.automatic===true;
  const autoQuery = automatic ? "?automatic=1" : "";
  const joining = !participants.includes(me);
  let admission, rejoinAt, publishing;
  const permitted = id => validDevice(id) && known.includes(accountOf(id));
  const others = participants.filter(id => id !== me);
  const cipherSuite = await suite;
  const db = await navigator.locks.request(scope,() => openMlsQueue(scope,room));
  const locked = fn => navigator.locks.request(scope, () => {
    signal?.throwIfAborted();
    return fn();
  });
  if (signal?.aborted) { db.close(); signal.throwIfAborted(); }
  const socket = fixture ? io(origin, {auth:getToken ? done => getToken().then(value => done({token:value}), () => done({})) : {token},
    path:"/mls-socket", forceNew:true, autoConnect:false, transports:["websocket"]}) : null;
  const received = [];
  let failure;
  let verificationFailed = false;
  let keys;
  let connected = !adapter;
  let network = new AbortController();
  const networkSignal = timeout => {
    const signals = [network.signal,signal].filter(Boolean);
    if (AbortSignal.any) return AbortSignal.any([...signals,AbortSignal.timeout(timeout)]);
    return network.signal;
  };
  const requireOnline = () => {
    signal?.throwIfAborted();
    if (!connected) throw new Error("Offline");
  };
  const media = adapter && mediaTransport({base,scope,signal,progress:adapter.progress,getUpload:db.upload,
    async authorize() {
      requireOnline();
      const bearer = await getToken();
      requireOnline();
      if (!bearer) throw new Error("Missing authorization");
      return bearer;
    },
  });
  async function request(path, wire) {
    requireOnline();
    const bearer = getToken ? await getToken() : token;
    requireOnline();
    const response = await fetch(base + "/" + path, {
      method:wire ? "PUT" : "GET", cache:"no-store", credentials:"omit", redirect:"error",
      signal:networkSignal(path.startsWith("events?") ? 10000 : 30000), headers:{Authorization:"Bearer " + bearer, "Content-Type":"application/json"},
      body:wire ? JSON.stringify(path.startsWith("change") || path === "external" || path === "receipt" ? wire : {wire}) : undefined,
    });
    if ((path.startsWith("change") || path==="external") && response.status === 409) return 409;
    if (!response.ok) {
      if ([401,403].includes(response.status)) adapter?.denied();
      throw Object.assign(new Error("Request refused " + response.status),{status:response.status});
    }
    return wire && path!=="external" ? response.status : response.json();
  }

  function context(pins) {
    function trusted(leaf) {
      const user = identity(leaf);
      return permitted(user) && bytesToBase64(leaf.signaturePublicKey) === pins[user];
    }
    const authService = {
      batchSize:12,
      async validateCredentialBatch(batches) {
        return batches.flat().every(trusted) ? {kind:"ok"} : {kind:"error",error:"Unverified identity"};
      },
    };
    return {cipherSuite, authService, trusted, pins};
  }

  function verify(state, ctx, epoch) {
    const devices = Object.keys(ctx.pins);
    const count = devices.length;
    const accounts = new Map();
    for (const id of devices) {
      const account = accountOf(id);
      accounts.set(account,(accounts.get(account) || 0) + 1);
      if (accounts.get(account) > devicesPerAccount) throw new Error("Too many devices");
    }
    const roster = getGroupMembers(state);
    if (text(state.groupContext.groupId) !== room || state.groupContext.epoch !== BigInt(epoch) ||
        accounts.size < 2 || accounts.size > (group ? maxMembers : 2) || count > maxDevices ||
        new Set(Object.values(ctx.pins)).size !== count || roster.length !== count || new Set(roster.map(identity)).size !== count || identity(getOwnLeafNode(state)) !== me ||
        !roster.every(ctx.trusted)) throw new Error("Incorrect verified roster");
  }

  let trust = {};
  function changedRoster(previous,pins,priorPins) {
    const mismatch = Object.fromEntries(Object.keys(previous?.mismatch || {}).filter(id => pins[id]).map(id => [id,true]));
    // Adding an account to a group does not change existing device keys.
    // Keep actual device-change warnings and previous mismatches intact.
    const added = Object.keys(pins).filter(id=>!priorPins[id]);
    if (group && added.length === 1 && added[0] === accountOf(added[0]) &&
        Object.entries(priorPins).every(([id,pin])=>pins[id] === pin && accountOf(id) !== added[0]))
      return {...previous,mismatch};
    return {checked:{},changed:true,mismatch};
  }
  function reportVerified(pins,epoch,rotating = false) {
    if (!adapter || signal.aborted) return;
    adapter.members(pins, {room,device:me,epoch,rotating,...trust,
      encryptedOnly:Boolean(media && typeof media.seal === "function" && typeof media.download === "function" && typeof Worker !== "undefined")});
  }

  let checkedPins;
  async function checkIdentity(pins) {
    if (!adapter?.checkIdentity) return;
    const key = JSON.stringify(pins);
    if (key === checkedPins) return;
    await adapter.checkIdentity(pins);
    checkedPins = key;
  }

  async function enroll() {
    if (keys || await db.read(":state")) throw new Error("Device already exists");
    if (adapter?.takePackage && !await db.read(":enrollment"))
      await adapter.takePackage(value=>db.save(value));
    const cached = await db.read(":enrollment");
    if (cached) {
      keys = {publicPackage:readFrame(cached.wire,wireformats.mls_key_package).keyPackage,
        privatePackage:decode(privateKeyPackageDecoder,base64ToBytes(cached.secret))};
    } else {
      keys = await generateKeyPackage({ cipherSuite, credential:{credentialType:defaultCredentialTypes.basic,identity:utf8(me)} });
      const secret = encode(privateKeyPackageEncoder,keys.privatePackage);
      try {
        await db.save({id:":enrollment",secret:bytesToBase64(secret),wire:pack({version:protocolVersions.mls10,
          wireformat:wireformats.mls_key_package,keyPackage:keys.publicPackage})});
      } finally { secret.fill(0); }
    }
    return {pin:bytesToBase64(keys.publicPackage.leafNode.signaturePublicKey),
      wire:pack({version:protocolVersions.mls10,wireformat:wireformats.mls_key_package,keyPackage:keys.publicPackage})};
  }

  async function establish(peerPin, creator, substitute, packages) {
    if (!keys || await db.read(":state")) throw new Error("Invalid enrollment");
    const { publicPackage:keyPackage, privatePackage:privateKeys } = keys;
    const pins = {[me]:bytesToBase64(keyPackage.leafNode.signaturePublicKey)};
    if (joining && (!admission || creator)) throw new Error("Admission required");
    const required = joining ? admission.devices.filter(id => id !== me) : others;
    for (const member of required) pins[member] = group || joining ? peerPin[member] : peerPin;
    if (new Set(Object.values(pins)).size !== required.length+1) throw new Error("Repeated device");
    const ctx = context(pins);
    let state, welcome;
    if (creator) {
      const initial = await createGroup({context:ctx,groupId:utf8(room),keyPackage,privateKeyPackage:privateKeys});
      const additions = await Promise.all(others.map(async member => {
        const wire = packages?.[member] || substitute || (await request(group ? "package?member="+member : "package")).wire;
        const remote = readFrame(wire, wireformats.mls_key_package).keyPackage;
        if (identity(remote.leafNode) !== member) throw new Error("Unexpected peer");
        if (!ctx.trusted(remote.leafNode)) throw new Error("Unverified identity");
        return processKeyPackage({context:ctx,state:initial,keyPackage:remote});
      }));
      const result = await createCommit({context:ctx,state:initial,extraProposals:additions,ratchetTreeExtension:true});
      state = result.newState;
      welcome = pack(result.welcome);
      result.consumed.forEach(zeroOutUint8Array);
    } else {
      const wire = joining ? admission.wire : (await request("welcome")).wire;
      state = await joinGroup({context:ctx, welcome:readFrame(wire,wireformats.mls_welcome).welcome,keyPackage,privateKeys});
    }
    const epoch = admission?.epoch || 1;
    verify(state,ctx,epoch);
    await checkIdentity(pins);
    const saved = {id:":state", pins, admin, epoch, refreshedAt:Date.now(), state:encodeState(state), cursor:admission?.cursor || "", order:0, welcome};
    trust = saved.trust = {checked:packages ? {} : pins};
    await db.commit([saved],[":enrollment",":first-use"]);
    keys = null;
    if (creator) await publishWelcome(saved);
    reportVerified(saved.pins, saved.epoch);
  }

  async function publishWelcome(saved) {
    if (!saved.welcome) return;
    await request("welcome"+autoQuery,saved.welcome);
    delete saved.welcome;
    await db.save(saved);
  }

  async function firstUse() {
    if (joining || !adapter || !admin || !others.length) throw new Error("Approval required");
    if (await db.read(":state")) {
      const {saved} = await load();
      trust = saved.trust || {};
      await publishWelcome(saved);
      reportVerified(saved.pins,saved.epoch,Boolean(saved.rotation));
      return true;
    }
    if (!keys) {
      const own = await enroll();
      try { await request(fixture ? "package" : "package?identities=1"+(automatic ? "&automatic=1" : ""),own.wire); }
      catch (error) { keys = null; throw error; }
    }
    const first = await db.read(":first-use") || {id:":first-use",pins:{}};
    const packages = {};
    // Only the creator needs a KeyPackage. Late recipients can still check
    // public credentials after the relay has retired the invitation packages.
    if (!fixture && me !== admin) {
      const {pins} = await request("identities");
      for (const member of others) {
        const pin=pins?.[member];
        if (!pin) continue;
        if (typeof pin !== "string" || pin.length>160 || first.pins[member] && first.pins[member]!==pin)
          throw Object.assign(new Error("Device identity changed"),{status:409});
        if (!first.pins[member]) {
          first.pins[member]=pin;
          await db.save(first);
        }
      }
      if (others.some(member=>!pins?.[member])) return false;
      try {
        await establish(group ? first.pins : first.pins[peer],false,undefined,packages);
        return true;
      } catch (error) {
        if (error.status===404) return false;
        throw error;
      }
    }
    // One directory read per device for large groups, including partial retries.
    // Each package still passes the same per-member checks below.
    const batch = group && !fixture && (automatic || participants.length > 8) ? (await request("packages")).packages : null;
    const bundles = await Promise.all(others.map(async member => {
      if (batch) return batch[member] ? {wire:batch[member]} : null;
      try { return await request("package?member="+member); }
      catch (error) {
        if (error.status === 404) return null;
        throw error;
      }
    }));
    for (const [i,member] of others.entries()) {
      const bundle = bundles[i];
      if (!bundle) continue;
      const leaf = readFrame(bundle.wire,wireformats.mls_key_package).keyPackage.leafNode;
      const pin = bytesToBase64(leaf.signaturePublicKey);
      if (identity(leaf) !== member || (first.pins[member] && first.pins[member] !== pin))
        throw Object.assign(new Error("Device identity changed"),{status:409});
      if (!first.pins[member]) {
        first.pins[member] = pin;
        await db.save(first);
      }
      packages[member] = bundle.wire;
    }
    if (bundles.includes(null)) {
      if (automatic && group && bundles.some(Boolean)) adapter.recheck?.();
      return false;
    }
    try {
      await establish(group ? first.pins : first.pins[peer],me === admin,undefined,packages);
      return true;
    } catch (error) {
      if (error.status === 404 && me !== admin) return false;
      throw error;
    }
  }

  async function load(record) {
    try {
      const saved = record ?? await db.read(":state");
      if (!saved || saved.admin !== admin) throw new Error("Unlinked device or group owner changed");
      const ctx = context(saved.pins);
      const state = decodeState(saved.state);
      verify(state,ctx,saved.epoch);
      await checkIdentity(saved.pins);
      return {saved,ctx,state};
    } catch (error) {
      adapter?.invalidState?.();
      throw error;
    }
  }

  function transition(pins,actor,target,operation,wire,managed=false) {
    if (operation==="refresh") {
      if (actor!==target || !pins[actor] || wire) throw new Error("Invalid key update");
      return {removed:[],pins};
    }
    const {removed} = (managed ? reconcileRoster : changeRoster)({devices:Object.keys(pins),actor,target,operation,admin,group});
    const next = {...pins};
    for (const id of removed) delete next[id];
    let packageToAdd;
    if (operation === "add") {
      if (!permitted(target)) throw new Error("Unknown account");
      packageToAdd = readFrame(wire,wireformats.mls_key_package).keyPackage;
      if (identity(packageToAdd.leafNode) !== target) throw new Error("Wrong device");
      next[target] = bytesToBase64(packageToAdd.leafNode.signaturePublicKey);
    }
    return {removed,pins:next,packageToAdd};
  }

  async function changeMembership(operation,target,code,managed=false) {
    requireOnline();
    const {saved,state} = await load();
    if (verificationFailed || !automatic && Object.keys(saved.trust?.mismatch || {}).length) throw new Error("Identity mismatch");
    if (saved.rotation || (!managed && (await db.load()).length)) throw new Error("Pending operation");
    const addition = operation === "add";
    const refresh = operation === "refresh";
    if (refresh && (fixture || target!==me)) throw new Error("Invalid refresh");
    const bundle = addition && (await request("package?member="+encodeURIComponent(target)+(managed ? "&automatic=1" : ""))).wire;
    const {removed,pins,packageToAdd} = transition(saved.pins,me,target,operation,bundle,managed);
    const ctx = context({...saved.pins,...pins});
    const extraProposals = [];
    if (addition) {
      if (pins[target] !== code) throw new Error("Unverified identity");
      extraProposals.push(await processKeyPackage({context:ctx,state,keyPackage:packageToAdd}));
    } else {
      for (const leaf of removed) {
        const index = state.ratchetTree.findIndex(node => node?.leaf && identity(node.leaf) === leaf) / 2;
        if (!Number.isInteger(index) || index < 0) throw new Error("Unknown member");
        extraProposals.push({proposalType:defaultProposalTypes.remove,remove:{removed:index}});
      }
    }
    const id = crypto.randomUUID();
    const result = await createCommit({context:ctx,state,authenticatedData:utf8(id),extraProposals,ratchetTreeExtension:addition,
      ...(refresh && {leafNodePatch:{}})});
    verify(result.newState,context(pins),saved.epoch+1);
    const wire = pack(result.commit);
    validateFrame(operation,wire,room,me,id,{epoch:saved.epoch});
    const payload = {id,wire,target,operation,cursor:saved.cursor};
    if (addition) payload.welcome = pack(result.welcome);
    saved.rotation = {payload,pins,managed,next:encodeState(result.newState),rejected:encodeState(result.newStateOnReject)};
    await db.save(saved);
    reportVerified(saved.pins, saved.epoch, true);
    result.consumed.forEach(zeroOutUint8Array);
  }

  async function finishRotation() {
    const saved = await db.read(":state");
    if (!saved.rotation) return;
    const {payload,pins,next,rejected,managed} = saved.rotation;
    const status = await request("change"+(saved.rotation.managed ? "?automatic=1" : ""),payload);
    delete saved.rotation;
    if (status === 409) {
      saved.state = rejected;
      verify(decodeState(rejected),context(saved.pins),saved.epoch);
      await db.save(saved);
      reportVerified(saved.pins, saved.epoch);
      // Another device can win the epoch or lose its session mid-sync.
      // Process its changes first and defer our refresh to a later sync.
      if (payload.operation === "refresh") refreshRetryAt = Date.now() + 60000;
      else if (!managed) adapter.conflict();
      return;
    }
    verify(decodeState(next),context(pins),saved.epoch + 1);
    await checkIdentity(pins);
    if (payload.operation === "refresh") {
      saved.refreshedAt = Date.now();
      trust = saved.trust || {};
    } else {
      saved.membershipEpoch = saved.epoch + 1;
      trust = changedRoster(saved.trust,pins,saved.pins);
    }
    // Retain the exact public roster at admission for an offline invitee.
    const records = [{...saved,pins,trust,state:next,epoch:saved.epoch+1}];
    if (group && payload.operation === "add" && payload.target === accountOf(payload.target))
      records.push({id:":admitted:"+payload.target,pins,epoch:saved.epoch+1});
    await db.commit(records);
    reportVerified(pins, saved.epoch + 1);
  }

  // Public group codes travel as application data in an existing authenticated
  // one-to-one channel. They never appear in the timeline, previews or pushes.
  function originalPair(saved) {
    return !fixture && !group && me === accountOf(me) && peer === accountOf(peer) &&
      Object.keys(saved.pins).length === 2 && Boolean(saved.pins[me] && saved.pins[peer]);
  }
  function directReady(saved) {
    return originalPair(saved) && !verificationFailed && !saved.rotation &&
      !saved.trust?.changed && !Object.keys(saved.trust?.mismatch || {}).length;
  }
  const groupId = id => typeof id === "string" && /^mls:[a-f0-9]{24}$/.test(id);
  async function enqueue(body, id = crypto.randomUUID(), upload, introduction) {
    if (verificationFailed) throw new Error("Unverified incoming event");
    if (typeof body !== "string" || !body.length || body.length > (adapter ? 14000 : 2000)) throw new Error("Invalid text");
    if (upload) {
      const prior = await db.read(":row:"+id);
      if (prior?.row?.userId === accountOf(me) && prior.row.privateFile) return;
    }
    const {saved,ctx,state} = await load();
    if (saved.rotation) throw new Error("Membership change in progress");
    if (!automatic && Object.keys(saved.trust?.mismatch || {}).length) throw new Error("Identity mismatch");
    if (introduction && !directReady(saved)) throw new Error("Untrusted contact");
    const bytes = utf8(body);
    const start = performance.now();
    try {
      const result = await createApplicationMessage({context:ctx, state, message:bytes, authenticatedData:utf8(id)});
      const wire = pack(result.message);
      const ms = performance.now() - start;
      validateFrame("application",wire,room,me,id,{epoch:state.groupContext.epoch});
      saved.state = encodeState(result.newState);
      result.consumed.forEach(zeroOutUint8Array);
      const change = introduction ? {records:[introduction],publish(){}} : await adapter?.prepare(db,body,id,accountOf(me));
      const job = {id,time:++saved.order,wire,epoch:Number(state.groupContext.epoch)};
      // Kept only inside the authenticated local queue record. Never send
      // this field to the relay or rebuild an operation across a roster change.
      if (!fixture && !introduction) job.retryBody = body;
      if (introduction) job.quiet = true;
      if (upload) job.files = change.files;
      await db.commit([job,saved,...change?.records || []],change?.remove,upload);
      change?.publish();
      return {id,ms};
    } finally { bytes.fill(0); }
  }

  const recentSends = new Set();
  const submit = async frame => {
    requireOnline();
    if (!fixture) {
      const bearer = await getToken();
      requireOnline();
      recentSends.add(frame.id);
      if (recentSends.size > 32) recentSends.delete(recentSends.values().next().value);
      const response = await fetch(base+"/send",{method:"PUT",credentials:"omit",redirect:"error",cache:"no-store",
        signal:networkSignal(30000),
        headers:{Authorization:"Bearer "+bearer,"Content-Type":"application/json"},body:JSON.stringify(frame)});
      return response.ok ? response.json() : {status:response.status};
    }
    if (!socket.connected) throw new Error("Disconnected");
    return socket.timeout(12000).emitWithAck("probe:send",frame);
  };
  async function reissueAfterRefresh(id,epoch) {
    const job = await db.read(id);
    if (!job?.retryBody || job.epoch !== epoch) return false;
    const {saved,ctx,state} = await load();
    if (epoch >= saved.epoch || epoch < (saved.membershipEpoch || 1) ||
        saved.rotation || verificationFailed || Object.keys(saved.trust?.mismatch || {}).length) return false;
    const bytes = utf8(job.retryBody);
    try {
      const result = await createApplicationMessage({context:ctx,state,message:bytes,authenticatedData:utf8(id)});
      const wire = pack(result.message);
      validateFrame("application",wire,room,me,id,{epoch:saved.epoch});
      saved.state = encodeState(result.newState);
      result.consumed.forEach(zeroOutUint8Array);
      await db.commit([{...job,wire,epoch:saved.epoch},saved]);
      return wire;
    } finally { bytes.fill(0); }
  }

  let uploads;
  async function drain() {
    if (!connected || (fixture && !socket.connected)) return;
    const jobs = await db.load();
    if (!jobs.length) return;
    const {saved} = await load();
    for (const [index,{id,wire,files,epoch,quiet}] of jobs.entries()) {
      if (!automatic && (Object.keys(saved.trust?.mismatch || {}).length || Object.keys(trust.mismatch || {}).length)) return;
      if (files && epoch === saved.epoch) {
        uploads.prepare(jobs.slice(index),saved.epoch,network.signal);
        if (!uploads.ready(id)) return;
      }
      let ack = await submit({id,wire,...(quiet && {quiet:true})});
      if (adapter && ack.status === 409 && epoch < saved.epoch) {
        // Submit the exact original first. Only a definite rejection can
        // trigger re-encryption, with the same id and unchanged membership.
        const replacement = await locked(() => reissueAfterRefresh(id,epoch));
        if (!replacement) {
          uploads.forget(id);
          await locked(() => adapter.stale(db,id));
          continue;
        }
        if (files) await media.upload(id,files,await db.upload(id),network.signal);
        ack = await submit({id,wire:replacement});
      }
      if (ack.status === 401 || ack.status === 403) adapter?.denied();
      if (ack.status !== 200 || ack.id !== id || !Number.isSafeInteger(ack.seq) || ack.seq < 1) throw new Error("Pending send retained");
      if (adapter) await locked(() => adapter.confirm(db,id,ack.seq));
      else await db.finish(id);
      uploads?.forget(id);
    }
  }

  // Only GroupInfo and the public external commit leave the device. A
  // restart retries the same id and candidate state, never a fresh branch.
  async function rejoin(info) {
    let pending=await db.read(":external");
    if (!pending) {
      if (!info) return false;
      const {groupInfo}=readFrame(info.info,wireformats.mls_group_info);
      if (text(groupInfo.groupContext.groupId)!==room || groupInfo.groupContext.epoch!==BigInt(info.epoch) ||
          !Object.keys(info.pins).some(d=>accountOf(d)===accountOf(me)) || info.pins[me])
        throw new Error("Wrong group information");
      const id=crypto.randomUUID();
      const pins={...info.pins,[me]:bytesToBase64(keys.publicPackage.leafNode.signaturePublicKey)};
      const ctx=context(pins);
      const {commit,newState}=await joinGroupExternal({context:ctx,groupInfo,keyPackage:keys.publicPackage,
        privateKeys:keys.privatePackage,resync:false,authenticatedData:utf8(id)});
      verify(newState,ctx,info.epoch+1);
      await checkIdentity(pins);
      pending={id:":external",payload:{id,wire:pack(commit)},record:{id:":state",admin,pins,
        epoch:info.epoch+1,order:0,state:encodeState(newState),refreshedAt:Date.now(),trust:{checked:{}}}};
      await db.save(pending);
    }
    const response=await request("external",pending.payload);
    if (response===409) {
      await db.finish(":external");
      return false;
    }
    if (!Number.isSafeInteger(response.seq) || response.seq<1) throw new Error("Missing admission cursor");
    const saved={...pending.record,cursor:response.seq.toString(16).padStart(24,"0")};
    await load(saved);
    await db.commit([saved],[":external",":enrollment",":first-use"]);
    trust=saved.trust;
    keys=null;
    reportVerified(saved.pins,saved.epoch);
    return true;
  }

  async function acceptExternal(event,saved,state) {
    const {publicMessage}=readFrame(event.wire,wireformats.mls_public_message);
    const data=publicMessage.content;
    if (!validId(event.id) || event.target!==event.sender || !permitted(event.sender) ||
        !Object.keys(saved.pins).some(id=>accountOf(id)===accountOf(event.sender)) ||
        data.contentType!==contentTypes.commit || data.sender.senderType!==senderTypes.new_member_commit ||
        text(data.groupId)!==room || data.epoch!==BigInt(saved.epoch) ||
        identity(data.commit.path.leafNode)!==event.sender ||
        bytesToBase64(data.commit.path.leafNode.signaturePublicKey)!==event.pin)
      throw new Error("Incorrect external sender");
    reconcileRoster({devices:Object.keys(saved.pins),actor:me,target:event.sender,operation:"add",group,admin});
    const pins={...saved.pins,[event.sender]:event.pin};
    const ctx=context(pins);
    const result=await processMessage({context:ctx,state,message:{publicMessage,version:protocolVersions.mls10,
      wireformat:wireformats.mls_public_message},callback:change=>
      change.kind==="commit" && change.senderLeafIndex===undefined && change.proposals.length===1 &&
      change.proposals[0].proposal.proposalType===defaultProposalTypes.external_init ? "accept" : "reject"});
    if (result.kind!=="newState" || result.actionTaken!=="accept" || text(result.aad)!==event.id)
      throw new Error("Invalid rejoin");
    verify(result.newState,ctx,saved.epoch+1);
    await checkIdentity(pins);
    trust=changedRoster(saved.trust,pins,saved.pins);
    await db.save({...saved,pins,trust,state:encodeState(result.newState),epoch:saved.epoch+1,
      membershipEpoch:saved.epoch+1,cursor:event._id});
    result.consumed.forEach(zeroOutUint8Array);
    reportVerified(pins,saved.epoch+1);
  }

  async function accept(event,record) {
    const {saved,state,ctx} = await load(record);
    if (!Number.isSafeInteger(event.seq) || event.seq < 1 || event._id !== event.seq.toString(16).padStart(24,"0") ||
        event._id <= saved.cursor || saved.rotation || event.room !== room || event.sender === me || (!saved.pins[event.sender] && !(automatic && event.operation==="external")))
      throw new Error("Incorrect routing");
    if (automatic && event.operation==="external") return acceptExternal(event,saved,state);
    const membership = Object.hasOwn(event,"target");
    const message = validateFrame(membership ? event.operation : "application",event.wire,room,event.sender,event.id,
      {epoch:saved.epoch});
    const start = performance.now();
    if (membership) {
      const {removed,pins} = transition(saved.pins,event.sender,event.target,event.operation,event.package,automatic && event.automatic===true);
      if (!pins[me]) throw new Error("This device has been removed");
      const result = await processMessage({context:context({...saved.pins,...pins}),state,message,callback:change => {
        if (change.kind !== "commit" || identity(getLeafNodeAt(state,change.senderLeafIndex)) !== event.sender) return "reject";
        const proposals = change.proposals.map(item => item.proposal);
        if (event.operation === "refresh") return proposals.length===0 ? "accept" : "reject";
        if (event.operation === "add") {
          const [add] = proposals;
          if (proposals.length !== 1 || add.proposalType !== defaultProposalTypes.add) return "reject";
          const leaf = add.add.keyPackage.leafNode;
          return identity(leaf) === event.target && bytesToBase64(leaf.signaturePublicKey) === pins[event.target] ? "accept" : "reject";
        }
        const matches = proposals.length === removed.length && proposals.every(proposal =>
          proposal.proposalType === defaultProposalTypes.remove &&
          removed.includes(identity(getLeafNodeAt(state,proposal.remove.removed))));
        return matches ? "accept" : "reject";
      }});
      if (result.kind !== "newState" || result.actionTaken !== "accept" || text(result.aad) !== event.id ||
          identity(getLeafNodeAt(state,result.senderLeafIndex)) !== event.sender) throw new Error("Invalid commit");
      verify(result.newState,context(pins),saved.epoch+1);
      await checkIdentity(pins);
      if (event.operation==="refresh") {
        const leaf = getLeafNodeAt(state,result.senderLeafIndex);
        const next = getLeafNodeAt(result.newState,result.senderLeafIndex);
        if (identity(next)!==event.sender || bytesToBase64(leaf.hpkePublicKey)===bytesToBase64(next.hpkePublicKey))
          throw new Error("Missing MLS key update");
        trust = saved.trust || {};
      } else {
        saved.membershipEpoch = saved.epoch + 1;
        trust = changedRoster(saved.trust,pins,saved.pins);
      }
      await db.save({...saved,pins,trust,epoch:saved.epoch+1,state:encodeState(result.newState),cursor:event._id});
      result.consumed.forEach(zeroOutUint8Array);
      reportVerified(pins, saved.epoch + 1);
      return;
    }
    const result = await processMessage({context:ctx,state,message});
    const ms = performance.now() - start;
    if (result.kind !== "applicationMessage" || text(result.aad) !== event.id ||
        identity(getLeafNodeAt(state,result.senderLeafIndex)) !== event.sender) throw new Error("Incorrect sender");
    try {
      const body = text(result.message);
      saved.state = encodeState(result.newState);
      saved.cursor = event._id;
      result.consumed.forEach(zeroOutUint8Array);
      if (adapter) {
        if (!fixture && !group && body.startsWith('{"type":"group-codes",')) {
          let info;
          try { info = JSON.parse(body); }
          catch { await db.save(saved); return; }
          // Retain authenticated codes during a mismatch, but never use or share
          // them until the same direct epoch passes directReady again.
          if (info.version === 1 && groupId(info.room) && originalPair(saved) && event.sender === peer &&
              info.pins && typeof info.pins === "object" && !Array.isArray(info.pins) &&
              Object.keys(info.pins).length <= maxDevices && Object.hasOwn(info.pins,peer) &&
              Object.entries(info.pins).every(([id,pin])=>validDevice(id) && typeof pin === "string" && pin.length > 0 && pin.length < 160)) {
            await db.commit([saved,{id:":codes:"+info.room,pins:info.pins,epoch:saved.epoch}]);
            if (directReady(saved)) adapter.introduction?.(info.room);
          } else await db.save(saved);
          return;
        }
        let change;
        try { change = await adapter.prepare(db,body,event.id,accountOf(event.sender),true,event.seq); }
        catch (error) {
          if (!(error instanceof InvalidAction || error instanceof SyntaxError)) throw error;
          await db.commit([saved,{id:":unsupported:"+event.id,body,sender:event.sender}]);
          adapter.unsupported();
          return;
        }
        await db.commit([saved,...change.records]);
        change.publish();
      } else {
        await db.commit([saved,{id:":received:" + event.id,body}]);
        received.push({id:event.id,body,ms});
      }
    } finally { result.message.fill(0); }
  }

  let receiptsSupported = false, reporting = false, reportAgain = false;
  async function reportReceipt() {
    if (!receiptsSupported || !connected || signal?.aborted || verificationFailed) return;
    if (reporting) { reportAgain = true; return; }
    reporting = true;
    try {
      do {
        reportAgain = false;
        const history = await db.read(":history");
        const seq = history?.received;
        if (!seq) return;
        const read = !history.unread;
        const previous = await db.read(":reported");
        if (previous?.seq >= seq && (!read || previous.read)) continue;
        await request("receipt",{seq,read});
        await db.save({id:":reported",seq,read});
      } while (reportAgain);
    } catch { /* Retry on the next successful sync. */ }
    finally { reporting = false; }
  }

  let nextRefresh = Infinity, refreshRetryAt = 0;
  async function sync() {
    for (;;) {
      const {cursor,refreshedAt} = await db.read(":state");
      const response = await request("events?after=" + cursor + (fixture ? "" : "&receipts=1&refresh=1"+(automatic ? "&automatic=1" : "")));
      nextRefresh = !fixture && response.refresh===true ? (refreshedAt || 0)+refreshInterval : Infinity;
      const page = Array.isArray(response) ? response : response.page;
      for (const event of page) {
        if (adapter) await locked(async () => {
          try {
            await accept(event);
          } catch (error) {
            verificationFailed = true;
            adapter.verificationFailed(true);
            throw error;
          }
          if (verificationFailed) {
            verificationFailed = false;
            adapter.verificationFailed(false);
          }
        });
        else await accept(event);
      }
      if (!fixture && adapter && Array.isArray(response.receipts)) {
        receiptsSupported = true;
        const receipts = response.receipts.filter(item=>item && known.includes(item.user) && item.user !== accountOf(me) &&
          Number.isSafeInteger(item.delivered) && Number.isSafeInteger(item.read) && item.read <= item.delivered);
        const cached = await db.read(":receipts");
        if (JSON.stringify(cached?.receipts) !== JSON.stringify(receipts)) {
          await db.save({id:":receipts",receipts});
          adapter.receipts?.(receipts);
        }
      }
      if (page.length < 40) {
        void reportReceipt();
        if (automatic && response.action) return response.action;
        if (automatic && response.publish && !publishing) {
          publishing=locked(async()=>{
            const {saved,state}=await load();
            if (saved.epoch!==response.publish || saved.rotation) return;
            const groupInfo=await createGroupInfoWithExternalPubAndRatchetTree(state,[],cipherSuite);
            return pack({wireformat:wireformats.mls_group_info,version:protocolVersions.mls10,groupInfo});
          }).then(wire=>wire && request("group-info",wire)).catch(()=>{}).finally(()=>{publishing=null;});
        }
        return;
      }
    }
  }

  if (adapter) {
    let running, again, retry, rotationPending, backoff = 1000, ready = false, pull = false;
    let lastPull = -Infinity;
    const incoming = [];
    const acceptLive = async frame => {
      const saved = await db.read(":state");
      if (!saved || saved.rotation || verificationFailed) return false;
      const cursor = parseInt(saved.cursor || "0",16);
      if (frame.seq <= cursor) return true;
      // Own sends can leave cursor gaps too. Never skip ahead on a hint.
      if (frame.seq !== cursor+1 || !connected) return false;
      await accept(frame,saved);
      return true;
    };
    const wake = (receive = true) => {
      pull ||= receive;
      if (!ready || !connected || signal.aborted) return;
      if (running) { again = true; return; }
      clearTimeout(retry);
      retry = null;
      if (fixture && !socket.connected) { socket.connect(); return; }
      const attempt = network;
      running = (async () => {
        do {
          again = false;
          if (rotationPending) { await locked(finishRotation); rotationPending = false; }
          const hadLive = incoming.length > 0;
          while (incoming.length && !pull && !verificationFailed) {
            const frame = incoming.shift();
            try { if (!await locked(()=>acceptLive(frame))) pull = true; }
            catch { pull = true; }
          }
          if (hadLive && !pull && !verificationFailed) void reportReceipt();
          if (pull || verificationFailed) {
            incoming.length = 0;
            pull = false;
            const action = await sync();
            if (action && !verificationFailed) {
              await locked(async()=>{
                const saved=await db.read(":state");
                if (saved.rotation || action.epoch!==saved.epoch) return;
                await changeMembership(action.operation,action.target,action.pin,true);
                rotationPending=true;
              });
              again=pull=true;
              continue;
            }
            lastPull = performance.now();
          }
          if (verificationFailed) throw new Error("Missing verified event");
          await drain();
          if (Date.now() >= Math.max(nextRefresh,refreshRetryAt) && connected && !again && !rotationPending) {
            await locked(async()=>{
              const saved=await db.read(":state");
              if (saved.rotation || (!automatic && (saved.trust?.changed || Object.keys(saved.trust?.mismatch || {}).length)) ||
                  Date.now() < (saved.refreshedAt || 0)+refreshInterval || (await db.load()).length) return;
              // Phase in older rooms on their first upgraded sync.
              if (!saved.refreshedAt) {
                await db.save({...saved,refreshedAt:Date.now()});
              } else {
                await changeMembership("refresh",me);
                rotationPending=true;
                again=pull=true;
              }
              nextRefresh=Infinity;
            });
          }
        } while (again && connected && (!fixture || socket.connected));
        backoff = 1000;
        adapter.status("");
      })().catch(() => {
        if (!connected || signal.aborted || attempt.signal.aborted) return;
        adapter.status(verificationFailed ? "Unable to verify an incoming event. Sending is paused. Pending messages are saved." :
          "Sync interrupted. Retrying automatically. Pending messages are saved.");
        clearTimeout(retry);
        retry = setTimeout(wake,backoff);
        backoff = Math.min(30000,backoff * 2);
      }).finally(() => {
        running = null;
        if (again && !retry && connected && !signal.aborted) wake(false);
      });
    };
    uploads = uploadWindow(async ({id,files},connection) => {
      connection.throwIfAborted();
      await media.upload(id,files,await db.upload(id),connection);
    },()=>wake(false));
    const offline = () => {
      uploads.clear();
      connected = false;
      network.abort();
      incoming.length = 0;
      clearTimeout(retry);
      retry = null;
      backoff = 1000;
      socket?.disconnect();
    };
    socket?.on("probe:available",id => {
      if (ready && connected && !signal.aborted && typeof id === "string") adapter.arrival?.(id);
      wake();
    });
    socket?.on("probe:revoked",adapter.denied);
    socket?.on("connect",wake);
    socket?.on("disconnect",reason => {
      if (connected && reason === "io server disconnect") {
        clearTimeout(retry);
        retry = setTimeout(wake,1000);
      }
    });
    socket?.on("connect_error",error => {
      if (error.message === "Unauthorized session") adapter.denied();
      else if (connected) adapter.status("Waiting for connection…");
    });
    signal.addEventListener("abort",() => {
      offline();
      socket?.removeAllListeners();
      void navigator.locks.request(scope,() => db.close());
    },{once:true});
    return {
      reportReceipt,
      receive(frame) {
        if (fixture || !ready || !connected || signal.aborted || !receiptsSupported ||
            incoming.length >= 32 || frame.room !== room || frame.sender === me ||
            !Number.isSafeInteger(frame.seq) || frame.seq < 1 || !validId(frame.id) ||
            typeof frame.wire !== "string" || frame.wire.length > 32768 ||
            Object.hasOwn(frame,"target") || Object.hasOwn(frame,"operation")) return false;
        incoming.push(frame);
        wake(false);
        return true;
      },
      sentHere:id => recentSends.has(id),
      online() {
        if (connected) return;
        if (network.signal.aborted) network = new AbortController();
        connected = true;
        wake();
      }, offline, wake,
      catchUpIfIdle(age) {
        if (!running && !retry && ready && connected && performance.now() - lastPull >= age) wake();
      },
      async restore() {
        return locked(async () => {
          const record = await db.read(":state");
          if (!record) return false;
          const {saved} = await load(record);
          await publishWelcome(saved);
          rotationPending = Boolean(saved.rotation);
          trust = saved.trust || {};
          reportVerified(saved.pins, saved.epoch, rotationPending);
          ready = true;
          return true;
        });
      },
      async groupCodes(target,send,approve = false) {
        if (!groupId(target) || !ready || !connected || group) return null;
        return locked(async()=>{
          const {saved} = await load();
          if (!directReady(saved)) return null;
          const key = ":approved:"+target;
          if (approve) await db.save({id:key,epoch:saved.epoch});
          const approved = (await db.read(key))?.epoch === saved.epoch;
          const received = await db.read(":codes:"+target);
          if (send) {
            const id = ":shared:"+target;
            const prior = await db.read(id);
            if (prior?.epoch !== saved.epoch || JSON.stringify(prior.pins) !== JSON.stringify(send)) {
              await enqueue(JSON.stringify({type:"group-codes",version:1,room:target,pins:send}),
                crypto.randomUUID(),undefined,{id,epoch:saved.epoch,pins:send});
              wake(false);
            }
          }
          return {approved,pins:received?.epoch === saved.epoch ? received.pins : null};
        });
      },
      async register() {
        const own = await locked(async () => { keys = null; return enroll(); });
        await request(automatic ? "package?identities=1&automatic=1" : "package",own.wire);
        return own.pin;
      },
      async setup() {
        if (automatic && joining) {
          if (!await locked(()=>rejoin(null))) {
            if (!keys) await this.register();
            if (!await this.admission()) return false;
            if (admission.info) {
              if (!await locked(()=>rejoin(admission))) return false;
            } else await locked(()=>establish(admission.pins,false,undefined,{}));
          }
        } else if (!await locked(firstUse)) return false;
        ready = true;
        wake();
        return true;
      },
      async inspectIdentity() {
        return locked(async () => {
          const {saved} = await load();
          trust = saved.trust || {};
          reportVerified(saved.pins,saved.epoch,Boolean(saved.rotation));
        });
      },
      async compare(member,code,expected) {
        return locked(async () => {
          const {saved} = await load();
          if (saved.rotation || member === me || !saved.pins[member]) throw new Error("Device unavailable");
          if (expected && (saved.epoch !== expected.epoch || saved.pins[member] !== expected.pin))
            throw new Error("Device changed");
          const checked = {...saved.trust?.checked};
          const matches = saved.pins[member] === code;
          if (matches) checked[member] = code;
          else delete checked[member];
          const mismatch = {...saved.trust?.mismatch};
          if (matches) delete mismatch[member];
          else mismatch[member] = true;
          const changed = saved.trust?.changed && Object.keys(saved.pins).some(id => id !== me && checked[id] !== saved.pins[id]);
          const next = {checked,mismatch,changed};
          await db.save({...saved,trust:next});
          trust = next;
          reportVerified(saved.pins,saved.epoch);
          if (matches || automatic) wake();
          return matches;
        });
      },
      async verify(pin,creator,automatic = false) {
        await locked(() => establish(pin,creator,undefined,automatic ? {} : undefined));
        ready = true;
        wake();
      },
      download:media.download, seal:media.seal,
      async recovery(code,remove = false) {
        requireOnline();
        if (!ready) throw new Error("Not verified");
        const {archiveId,collectHistory,createSnapshot,openSnapshot} = await import("./recovery.js");
        const account = accountOf(me);
        const backup = !remove && code === undefined && await createSnapshot(account,room,await collectHistory(db,locked));
        const id = remove ? code : backup ? backup.id : archiveId(code);
        if (!validId(id)) throw new Error("Invalid snapshot ID");
        const bearer = await getToken();
        requireOnline();
        const response = await fetch(base+"/backup/"+id,{
          method:remove ? "DELETE" : backup ? "PUT" : "GET",cache:"no-store",credentials:"omit",redirect:"error",signal,
          headers:{Authorization:"Bearer "+bearer,"Content-Type":"application/json"},
          body:backup ? JSON.stringify({archive:backup.archive,ids:backup.ids}) : undefined,
        });
        if (!response.ok) throw new Error("Snapshot unavailable");
        if (remove) return null;
        if (backup) return backup.code;
        const size = Number(response.headers.get("Content-Length"));
        if (!size || size > 8*1024*1024) throw new Error("Invalid snapshot");
        const entries = await openSnapshot(account,room,code,await response.text());
        return {id,entries};
      },
      candidates:async () => (await request("candidates")).candidates.filter(permitted),
      async admission() {
        if (!joining) throw new Error("Unexpected admission");
        // Duplicate socket hints are not evidence that every helper is offline.
        // Give ordinary signed Adds the first opportunity, polling throughout.
        rejoinAt ??= performance.now()+3000;
        const value = await request("admission"+autoQuery+(automatic && performance.now()>=rejoinAt ? "&rejoin=1" : ""));
        if (value.pending) return null;
        if (automatic && value.info && Number.isSafeInteger(value.epoch) && value.epoch>=1 &&
            Array.isArray(value.devices) && value.devices.every(permitted) && value.devices.length<=maxDevices &&
            value.devices.every(id=>value.pins?.[id]) && Object.keys(value.pins).length===value.devices.length) {
          admission=value;
          return value.devices;
        }
        if (!Number.isSafeInteger(value.epoch) || value.epoch < 2 || !/^[a-f0-9]{24}$/.test(value.cursor) ||
            !Array.isArray(value.devices) || !value.devices.every(permitted) || value.devices.length > maxDevices ||
            !value.devices.includes(me) || !value.devices.some(id => accountOf(id) === admin) ||
            new Set(value.devices).size !== value.devices.length) throw new Error("Invalid admission");
        admission = value;
        return value.devices.filter(id => id !== me);
      },
      async change(operation,target,code) {
        await locked(() => changeMembership(operation,target,code));
        rotationPending = true;
        wake();
      },
      async send(body,id,upload) {
        if (!ready) throw new Error("Verification required");
        await locked(() => enqueue(body,id,upload));
        wake(false);
      },
      local:fn => locked(() => fn(db)),
    };
  }
  if (!fixture) throw new Error("Missing production adapter");
  const run = action => locked(action).catch(() => { failure = true; });
  socket.on("probe:available", () => run(sync));
  socket.on("connect", () => run(async () => { await drain(); await sync(); }));
  window.addEventListener("online", () => socket.connect());
  window.addEventListener("offline", () => socket.disconnect());
  return {
    enroll, request, establish:(pin, creator, substitute) => locked(() => establish(pin,creator,substitute)),
    async connect() {
      await locked(load);
      if (socket.connected) return;
      await new Promise((resolve,reject) => {
        socket.once("connect",resolve);
        socket.once("connect_error",reject);
        socket.connect();
      });
    },
    async send(body) {
      const result = await locked(() => enqueue(body));
      if (socket.connected) await locked(drain);
      return result;
    },
    accept:event => locked(() => accept(event)), submit,
    pending:async () => (await db.load()).map(({id,wire}) => ({id,wire})),
    read:id => db.read(":received:" + id).then(row => row?.body),
    received, failed:() => Boolean(failure),
  };
}
