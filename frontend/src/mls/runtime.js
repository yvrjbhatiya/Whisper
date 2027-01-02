import {refill,takePackage} from "./reserve.js";
import { startSession as directorySession } from "../lib/mlsSession.js";
import { currentSessionToken } from "../lib/sessionToken.js";
import { conversationEncryption, hasVerifiedSession } from "../lib/encryptionStatus.js";
import { historyPage, privateTimeline } from "../lib/mlsTimeline.js";
import { messageLabel } from "../lib/messageLabel.js";
import { API_URL } from "../lib/config.js";
import { nativeStage } from "../lib/mlsPlatform.js";
import { groupSetup, directChannel, memberAdded } from "./groupSetup.js";
import { device } from "./device.js";
import { validDevice, accountOf, maxMembers } from "./roster.js";

const fixture = import.meta.env.MODE === "mls-stage";
function parse(data, owner) {
  if (data.version !== 3 || data.owner !== String(owner) || !/^[a-f0-9]{24}$/.test(data.session) ||
      !/^[a-f0-9]{24}$/.test(data.peer) || data.peer === data.owner || typeof data.creator !== "boolean" ||
      !(fixture ? /^mls-fixture-[a-f0-9-]{36}$/ : /^mls:[a-f0-9]{24}$/).test(data.room) || typeof data.title !== "string") throw new Error("Invalid directory");
  const {participants:initial,known,device,admin} = data;
  if (!Array.isArray(known) || new Set(known).size !== known.length || known.length > (fixture ? 8 : 100) ||
      !known.includes(owner) || known.some(id => !validDevice(id) || id.length !== 24) ||
      !Array.isArray(initial) || initial.some((id,i) => id !== known[i]) ||
      (data.group ? initial.length < 2 || initial.length > maxMembers : initial.length !== 2) || !initial.includes(data.peer) ||
      !validDevice(device) || accountOf(device) !== owner || admin !== initial[0] ||
      data.creator !== (device === admin)) throw new Error("Invalid roster");
  const names = !fixture ? data.names : Object.fromEntries(known.map((id,i) => [id,["Alice","Bob","Charlie","Diana","Evan","Finn","Gia","Hana"][i]]));
  const roster = {automatic:!fixture && data.automatic===true,reserve:data.reserve,initial,known,device,admin,names,joining:!initial.includes(device)};
  if (data.members && (!Array.isArray(data.members) || data.members.length > maxMembers ||
      new Set(data.members).size !== data.members.length || !data.members.every(id=>known.includes(id)) ||
      !data.members.includes(owner) || !data.members.includes(admin))) throw new Error("Invalid group members");
  const group = data.group ? {admin,names,partial:data.partial===true,members:data.members,others:initial.filter(id => id !== device)} : null;
  return {owner:data.owner, session:data.session, rows:[{
    name:data.room, source:data.source, session:data.session, fixture, autoSetup:!fixture || data.autoSetup === true,
    canSend:fixture || data.canSend === true,
    displayName:data.title, peer:data.peer, creator:data.creator, protocol:"mls", isPrivate:true, isDirect:!group,group,roster,
  }]};
}

export function startSession(options) {
  if (fixture && import.meta.env.VITE_STAGE_AUTH_EMULATOR !== "true") return;
  const provision = !fixture && options.automatic && ((data,access,token)=>refill({
    owner:data.owner,session:data.session,count:data.reserveCount,access,
    async publish(packages) {
      const response = await fetch(API_URL+"/api/mls/v1/reserve",{method:"PUT",redirect:"error",credentials:"omit",
        headers:{Authorization:"Bearer "+await currentSessionToken(token),"Content-Type":"application/json"},
        signal:AbortSignal.timeout(15000),body:JSON.stringify({packages})});
      if (!response.ok) throw new Error("Key package refill unavailable");
    },
  }));
  return directorySession({...options, provision, parse:fixture ? parse : parseRooms,
    path:fixture ? "/probe/directory" : "/api/mls/v1/directory"+(provision ? "?automatic=1" : ""),storage:"mls-directory",
    createRuntime:(directory,report,deny) => {
      const clients = new Map(directory.rows.map(entry => [entry.name,runtime(directory,report,deny,options.currentToken,entry)]));
      const all = method => Promise.allSettled(Array.from(clients.values(),client=>client[method]()));
      return {
        room:name=>clients.get(name),
        memberAdded:(...args)=>options.automatic ? directory.changed() : memberAdded(directory,...args),
        resume:()=>all("resume"), pause:()=>all("pause"), resumeOffline:()=>all("resumeOffline"), end:()=>all("end"),
      };
    }});
}

function parseRooms(data,owner) {
  if (data?.version !== 1 || data.owner !== String(owner) || !Array.isArray(data.rows) ||
      !/^[a-f0-9]{24}$/.test(data.session) || new Set(data.rows.map(row=>row.room)).size !== data.rows.length ||
      new Set(data.rows.map(row=>row.source)).size !== data.rows.length)
    throw new Error("Invalid MLS directory");
  const rows = data.rows.map(row => {
    if (!row.source || typeof row.source !== "string" || !row.names || typeof row.group !== "boolean" ||
        !row.known.every(id=>typeof row.names[id] === "string")) throw new Error("Invalid MLS room");
    return parse({...row,version:3,owner:data.owner,session:data.session},owner).rows[0];
  });
  return {rows,owner:data.owner,session:data.session};
}

function runtime(directory,report,deny,token,entry) {
  const me = directory.owner;
  let session, controller, opening, current = false, ended = false, status = "";
  let watchdog, displaying, setupTimer, viewRevision = 0;
  const active = client => Boolean(client && session === client && !ended && directory.authorized && !document.hidden);
  const groups = entry.roster.automatic ? {refresh:client=>client?.wake(),stop:()=>{}} : groupSetup(directory,entry,()=>snapshot,active);
  const automatic = entry.autoSetup && (entry.roster.automatic || !entry.roster.joining || Boolean(groups.join));
  let setupDelay = 1200, viewingLatest = true;
  function stopWatch() {
    clearTimeout(setupTimer);
    clearTimeout(watchdog);
    watchdog = null;
  }
  function watch() {
    if (fixture || ended || !current || document.hidden || !directory.authorized || watchdog) return;
    // Poll faster only while the active room has lost its realtime channel.
    const missingSocket = directory.socketConnected === false;
    watchdog = setTimeout(() => {
      watchdog = null;
      if (!current || ended || document.hidden || !directory.authorized) return;
      if (snapshot.state === "ready" && navigator.onLine) session?.catchUpIfIdle(missingSocket ? 2000 : 12000);
      watch();
    },missingSocket ? 3000 : 15000);
  }
  function socketState() {
    if (!current) return;
    clearTimeout(watchdog);
    watchdog = null;
    watch();
  }
  const arrivalHandler = {current:null};
  let latestHint;
  // Reuse the local selection while its encrypted copy is uploading.
  const previews = new Map();
  const arrival = id => {
    if (!current && !document.hidden && !ended && directory.authorized) latestHint = id;
    if (current && snapshot.state === "ready" && !document.hidden) arrivalHandler.current?.(entry.name,id);
  };
  const listeners = new Set();
  let snapshot = {state:"opening",rows:[],older:-1};
  const canSend = () => current && !ended && entry.canSend && session && conversationEncryption(entry,snapshot) === "verified";
  const patch = changes => {
    if (ended) return;
    snapshot = {...snapshot,...changes};
    listeners.forEach(listener => listener());
  };
  function pause() {
    groups.stop();
    stopWatch();
    session?.offline();
    patch({online:false});
  }
  function suspend() {
    previews.clear();
    latestHint = undefined;
    viewRevision++;
    stopWatch();
    groups.stop();
    controller?.abort();
    session = opening = displaying = null;
    patch({state:"opening",rows:[],draft:"",code:null,online:false,pins:null,verifiedSession:null,verificationFailed:false,candidates:[],required:null,warning:""});
  }
  directory.events.addEventListener("suspend",suspend);
  directory.events.addEventListener("socket-state",socketState);

  function connect() {
    if (opening) return opening;
    if (ended || !entry) return Promise.reject(new Error("Room unavailable"));
    controller = new AbortController();
    const {signal} = controller;
    status = "";
    const timeline = privateTimeline({me,names:entry.roster.names,peerName:entry.displayName,current:() => current && viewingLatest && snapshot.state === "ready" && !document.hidden,
      report:count => { if (!signal.aborted) report(entry.name,count); },
      preview:label => { if (!signal.aborted) report(entry.name,undefined,label); },
      update(row,append) {
        if (!row.pendingState || row.hidden || row.deleted) previews.delete(row._id);
        if (append && !signal.aborted && latestHint === row._id) {
          latestHint = undefined;
          const label = messageLabel(row);
          if (!current && !document.hidden && directory.authorized && row.authenticated && row.userId !== me && label)
            directory.events.dispatchEvent(new CustomEvent("received-media", { detail: {entry,label} }));
        }
        if (signal.aborted || !current || snapshot.state !== "ready") return;
        const i = snapshot.rows.findIndex(item => item._id === row._id);
        if (i < 0 && !append) return;
        const rows = snapshot.rows.slice();
        if (i >= 0 && (row.hidden || rows[i].seq !== row.seq)) rows.splice(i,1);
        if (!row.hidden) {
          if (i >= 0 && snapshot.rows[i].seq === row.seq) rows[i] = row;
          else {
            let at = rows.length;
            while (at > 0 && row.seq && (rows[at-1].seq ?? Infinity) > row.seq) at--;
            rows.splice(at,0,row);
          }
        }
        patch({rows});
      },
    });
    opening = device({me:entry.roster.device,directory:entry.roster,group:entry.group,peer:entry.peer,room:entry.name,session:directory.session,signal,
      origin:fixture ? (nativeStage ? "http://127.0.0.1:5000" : location.origin) : API_URL,
      getToken:() => currentSessionToken(token.current),
      adapter:{...timeline,arrival,
        recheck:()=>{ if (!signal.aborted) void directory.changed(); },
        takePackage:entry.roster.reserve && (save=>takePackage(directory.access,directory.session,entry.name,entry.roster.reserve,save)),
        checkIdentity:fixture ? undefined : pins=>directory.checkIdentity(entry,pins),
        introduction:room=>{
          if (!signal.aborted) directory.runtime.room(room)?.setup();
        },
        receipts(receipts) {
          if (signal.aborted) return;
          timeline.updateReceipts(receipts);
          patch({receipts});
        },
        progress(id,percent) {
          if (signal.aborted || !current) return;
          const i = snapshot.rows.findIndex(row => row._id === id && row.pendingState);
          if (i < 0 || snapshot.rows[i].uploadProgress === percent) return;
          const rows = snapshot.rows.slice();
          rows[i] = {...rows[i],uploadProgress:percent};
          patch({rows});
        },
        verificationFailed(value) {
          if (!signal.aborted && Boolean(snapshot.verificationFailed) !== value) patch({verificationFailed:value});
        },
        invalidState() {
          if (signal.aborted) return;
          suspend();
          patch({state:"error",error:"Unable to verify this device’s saved encryption state."});
        },
        members:(pins,verifiedSession) => {
          if (!signal.aborted) patch({members:Object.keys(pins),pins,verifiedSession,
            ...(snapshot.verifiedSession?.epoch !== verifiedSession.epoch && {candidates:[],warning:""})});
          if (!entry.roster.automatic && !signal.aborted && !verifiedSession.rotating) groups.refresh(session);
        },
        unsupported:() => patch({warning:"An unsupported encrypted message was retained on this device."}),
        conflict:() => patch({warning:"A new message arrived. Check the member list and retry this change."}),
        denied:() => { if (!signal.aborted) deny(); },status:message => {
        if (signal.aborted) return;
        status = message;
        if (message !== snapshot.error) patch({error:message});
      }},
    }).then(async client => {
      signal.throwIfAborted();
      session = client;
      if (directory.authorized) client.online();
      const saved = await client.restore();
      signal.throwIfAborted();
      await client.local(timeline.unread);
      if (saved) client.wake();
      return {client,timeline,saved};
    }).catch(error => {
      if (!signal.aborted) {
        controller.abort();
        session = opening = null;
      }
      throw error;
    });
    return opening;
  }

  function display() {
    if (displaying) return displaying;
    const task = showHistory(viewRevision).finally(() => { if (displaying === task) displaying = null; });
    displaying = task;
    return task;
  }

  function resumeInvitations() {
    if (!entry.isDirect || fixture || ended) return;
    for (const row of directory.rows) {
      if (!row.group?.members?.includes(entry.peer)) continue;
      const invited = row.creator ? !row.roster.initial.includes(entry.peer) :
        row.roster.joining && row.roster.admin === entry.peer;
      if (invited) directory.runtime.room(row.name)?.setup();
    }
  }

  async function setup(link) {
    if (link.saved || !automatic || !active(link.client)) return;
    if (link.settingUp) return link.settingUp;
    link.settingUp = (groups.join ? groups.join(link) : link.client.setup()).then(async ready => {
      if (!ready || link.client !== session) return;
      link.saved = true;
      await link.client.local(link.timeline.unread);
      resumeInvitations();
    }).finally(() => {
      link.settingUp = null;
      if (link.retrySetup && !link.saved && active(link.client)) { link.retrySetup = false; setupHint(); }
    });
    return link.settingUp;
  }

  function setupHint() {
    if (!automatic || ended || !directory.authorized || document.hidden) return;
    void connect().then(async link => {
      if (!active(link.client)) return;
      if (link.settingUp) {
        link.retrySetup = true;
        return;
      }
      if (link.saved) { groups.refresh(link.client); return; }
      await setup(link);
      if (!active(link.client)) return;
      if (link.saved && current && snapshot.state !== "ready") void display();
      else if (!link.saved && !current && setupDelay <= 9600) {
        clearTimeout(setupTimer);
        setupTimer = setTimeout(setupHint,setupDelay);
        setupDelay *= 2;
      }
    }).catch(()=>{ /* Opening the room surfaces enrollment failures. */ });
  }

  async function showHistory(revision) {
    if (ended || !current) return;
    const attempt = connect();
    const valid = () => revision === viewRevision && opening === attempt && current && !ended;
    try {
      const link = await attempt;
      const {client,timeline} = link;
      if (!valid()) return;
      if (!link.saved && automatic && directory.authorized) {
        clearTimeout(setupTimer);
        await setup(link);
        if (!valid()) return;
        if (!link.saved) {
          if (snapshot.state !== "setup" || !snapshot.online) {
            const draft = await client.local(db=>db.read(":draft"));
            if (!valid()) return;
            patch({state:"setup",online:true,error:"",code:link.code,draft:draft?.text || ""});
          }
          if (directory.authorized && !document.hidden) {
            setupTimer = setTimeout(() => { if (valid() && !document.hidden) void display(); },setupDelay);
            setupDelay = Math.min(30000,setupDelay*2);
          }
          return;
        }
      }
      if (!link.saved) {
        if (!directory.authorized || (!fixture && !entry.roster.automatic && entry.roster.joining)) {
          const draft=await client.local(db=>db.read(":draft"));
          if (valid()) patch({state:"setup",online:false,draft:draft?.text || "",error:directory.authorized ? "Waiting for the updated secure chat service." : ""});
          return;
        }
        const code = await client.register();
        if (valid()) patch({state:"verify",code,error:""});
        return;
      }
      await client.local(async db => {
        const [page,draft,cached] = await Promise.all([historyPage(db),db.read(":draft"),db.read(":receipts")]);
        if (!valid()) return;
        if (!hasVerifiedSession(entry,snapshot)) throw new Error("Missing verified MLS session");
        patch({...page,receipts:cached?.receipts,state:"ready",draft:draft?.text || "",error:status,online:directory.authorized});
        if (viewingLatest && !document.hidden) await timeline.opened(db);
      });
      if (valid()) void client.reportReceipt();
    } catch (error) {
      if (revision === viewRevision && current && !ended && (opening === attempt || !opening) && entry.roster.automatic &&
          (error instanceof TypeError || error.name==="TimeoutError" || error.status===429 || error.status>=500)) {
        patch({state:"setup",online:false,error:"Could not connect to secure chat. Retrying automatically."});
        clearTimeout(setupTimer);
        setupTimer=setTimeout(()=>{ if (current && !ended && !document.hidden) void display(); },setupDelay);
        setupDelay=Math.min(30000,setupDelay*2);
        return;
      }
      if (revision === viewRevision && current && !ended && (opening === attempt || !opening))
        patch({state:"error",error:error.status === 409
          ? "This device conflicts with its saved identity. Secure chat could not start."
          : "Could not validate this device or its saved chat keys."});
    }
  }

  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    arrivalHandler,
    setup:setupHint,
    async codes(room,pins,approve=false) {
      if (!entry.isDirect || ended || !directory.authorized || document.hidden) return null;
      const link = await connect();
      if (link.saved && active(link.client)) return link.client.groupCodes(room,pins,approve);
      return null;
    },
    canInvite:id=>Boolean(!entry.roster.automatic && entry.creator && entry.group?.members?.includes(id) &&
      !entry.roster.initial.includes(id) && directChannel(directory,id)),
    async approveContact(id) {
      if (!entry.group || !entry.creator || !entry.group.members?.includes(id) ||
          entry.roster.initial.includes(id) || ended || !directory.authorized || document.hidden) return false;
      await connect();
      if (!active(session)) return false;
      const dm = directChannel(directory,id);
      if (!dm || !await dm.codes(entry.name,undefined,true)) {
        patch({warning:"Open the personal chat and check the device before inviting this member."});
        return false;
      }
      patch({warning:""});
      groups.refresh(session);
      return true;
    },
    hint(id,frame) {
      if (id && session?.sentHere(id)) return;
      if (id) arrival(id);
      if (frame && frame.id === id && session?.receive?.(frame)) return;
      session?.wake();
    },
    snapshot:() => snapshot,
    viewingLatest(value) {
      if (viewingLatest === value) return;
      viewingLatest = value;
      if (!value || !current || document.hidden || snapshot.state !== "ready") return;
      void opening?.then(async link => {
        if (link.client !== session || !current || !viewingLatest || document.hidden) return;
        await link.client.local(link.timeline.opened);
        void link.client.reportReceipt();
      }).catch(() => {});
    },
    open() {
      viewingLatest = true;
      latestHint = undefined;
      current = true;
      setupDelay = 1200;
      watch();
      void display();
      if (!fixture && directory.authorized) session?.catchUpIfIdle(1000);
      return () => {
        viewRevision++;
        displaying = null;
        current = false;
        previews.clear();
        stopWatch();
        patch({rows:[],state:"opening",draft:"",code:null});
      };
    },
    pause,
    resumeOffline() {
      if (ended) return;
      if (current && ["opening","offline"].includes(snapshot.state)) void display();
      else if (!fixture && !opening && !document.hidden) return connect();
    },
    async resume() {
      if (ended || !entry) return;
      const catchUp = !fixture && session && snapshot.online;
      const link = await connect();
      if (!active(link.client)) return;
      link.client.online();
      if (catchUp) session?.wake();
      // The creator may have published the Welcome while we were offline.
      // That room is no longer pending on the server, but our enrollment is.
      if ((entry.roster.automatic && !link.saved) || groups.join || (automatic && !fixture && !link.saved && !link.settingUp &&
          await link.client.local(db=>db.read(":enrollment")))) setupHint();
      else if (!entry.roster.automatic) groups.refresh(session);
      watch();
      if (!snapshot.online) patch({online:true});
      if (current && ["opening","offline","error","setup"].includes(snapshot.state)) void display();
    },
    end() {
      ended = true;
      directory.events.removeEventListener("socket-state",socketState);
      suspend();
      listeners.clear();
      directory.events.removeEventListener("suspend",suspend);
    },
    async inspectIdentity() {
      const link = await connect();
      if (!link.saved || ended || link.client !== session) return false;
      await link.client.inspectIdentity();
      return !ended && session === link.client && !snapshot.verificationFailed && hasVerifiedSession(entry,snapshot);
    },
    async compare(member,code,proof) {
      if (!session || ended || snapshot.verificationFailed || !hasVerifiedSession(entry,snapshot) ||
          snapshot.verifiedSession.rotating || (proof ? proof !== snapshot.verifiedSession : !current || snapshot.state !== "ready"))
        throw new Error("Room unavailable");
      const match = await session.compare(member,code,{epoch:snapshot.verifiedSession.epoch,pin:snapshot.pins[member]});
      if (match) resumeInvitations();
      return match;
    },
    async verify(pin) {
      if (automatic && !groups.join) return;
      const attempt = opening;
      try {
        const link = await attempt;
        await link.client.verify(pin,entry.creator);
        if (attempt !== opening) return;
        link.saved = true;
        await display();
      } catch {
        if (attempt !== opening) return;
        suspend();
        patch({state:"error",error:"Verification failed. Check the code and confirm the other device has finished setup."});
      }
    },
    manualApproval() {
      if (!groups.join || !current || snapshot.state !== "setup" || !snapshot.code) return;
      clearTimeout(setupTimer);
      patch({state:"verify"});
    },
    async admission() {
      const client = session;
      try {
        const required = await client.admission();
        if (client === session) patch({required,warning:required ? "" : "Waiting for approval. Check again after linking."});
      } catch { if (client === session) patch({warning:"Reconnect and check approval again."}); }
    },
    async candidates() {
      const client = session;
      try {
        const candidates = await client.candidates();
        if (client === session) patch({candidates,warning:candidates.length ? "" : "No requests waiting."});
      } catch { if (client === session) patch({warning:"Could not check requests."}); }
    },
    async change(operation,target,code) {
      const client = session;
      if (!current || !client || !directory.authorized) return;
      try {
        patch({warning:""});
        await client.change(operation,target,code);
      } catch {
        if (client === session) patch({warning:"Could not change devices. Check the code and finish pending sends first."});
      }
    },
    async archivedFile(row,archive) {
      const client = session;
      if (!client || !archive || !current || !directory.authorized || snapshot.state !== "ready") throw new Error("Offline");
      const blob = await client.download(row,false,archive);
      if (session !== client || !current || document.hidden) throw new Error("Closed");
      return blob;
    },
    async recovery(code,remove = false) {
      const client = session;
      if (!current || !client || !directory.authorized || snapshot.state !== "ready") throw new Error("Offline");
      const result = await client.recovery(code,remove);
      if (client !== session || !current) throw new Error("Closed");
      return result;
    },
    async older() {
      if (snapshot.older < 0 || snapshot.loading) return;
      patch({loading:true});
      try {
        const client = session;
        const cursor = snapshot.older;
        await client.local(async db => {
          const page = await historyPage(db,cursor);
          if (session !== client || !current || snapshot.state !== "ready" || snapshot.older !== cursor) return;
          const ids = new Set(snapshot.rows.map(row => row._id));
          patch({rows:page.rows.filter(row => !ids.has(row._id)).concat(snapshot.rows),older:page.older});
        });
      } catch { patch({error:"Could not open earlier messages."}); }
      finally { patch({loading:false}); }
    },
    async download(row,small,localOnly = false) {
      if (!session || !current || snapshot.state !== "ready") throw new Error("Unavailable");
      const client = session;
      const preview = previews.get(row._id);
      const blob = !small && row.pendingState && preview?.id === row.privateFile?.id
        ? preview.file : await client.download(row,small,undefined,localOnly);
      if (session !== client || !current || !snapshot.rows.some(item => item._id === row._id &&
          item.privateFile?.id === row.privateFile?.id)) throw new Error("Media closed");
      return blob;
    },
    async sendMedia({file,command,document,id},reply,forwarded = false) {
      const client = session;
      if (!canSend()) return false;
      try {
        patch({warning:""});
        const mode = document ? "document" : command.kind === "voice" ? "voice" : command.kind === "sticker" ? "sticker" : "media";
        const sealed = await client.seal(file,mode);
        if (session !== client || !canSend()) return false;
        const action = {type:"media",version:1,text:command.text?.trim() || file.name,caption:command.text?.trim() || undefined,
          media:sealed.media,file:sealed.file,reply,forwarded};
        if (sealed.media.kind === "m.image" || sealed.media.kind === "m.sticker") {
          if (previews.size >= 2) previews.delete(previews.keys().next().value);
          previews.set(id,{id:sealed.file.id,file});
        }
        arrival(id);
        await client.send(JSON.stringify(action),id,sealed.upload);
        return true;
      } catch {
        previews.delete(id);
        if (session === client) patch({warning:"Could not encrypt or save the file. Choose a supported file up to 3 MiB."});
        return false;
      }
    },
    async send(action) {
      if (!canSend()) return false;
      const id = crypto.randomUUID();
      const initial = action.type === "text" || action.type === "sticker";
      if (initial) arrival(id);
      if (initial) patch({rows:snapshot.rows.concat({_id:id,clientMessageId:id,userId:me,user:"You",
        text:action.type === "sticker" ? "Sticker" : action.text,stickerId:action.stickerId,
        giphyCredit:action.giphyCredit,gifRatio:action.gifRatio,caption:action.caption,timestamp:Date.now(),pendingState:"pending",forwarded:action.forwarded,
        replyTo:action.reply && {id:action.reply}})});
      try {
        await session.send(JSON.stringify({...action,version:1}),id);
        return true;
      } catch {
        patch({rows:snapshot.rows.filter(row => row._id !== id),error:"Could not save this change. Check your device storage."});
        return false;
      }
    },
    draft(text) {
      session?.local(db => db.saveDraft(text,entry.peer)).catch(() => patch({error:"Unable to save draft."}));
    },
    async hide(id) {
      const link = await opening;
      await link.client.local(db => link.timeline.hide(db,id));
    },
    async deleteForMe(clearSource) {
      const link = await connect();
      await link.client.local(async db => {
        if (current || ended || session !== link.client || !directory.authorized)
          throw new Error("Chat unavailable");
        await link.timeline.deleteForMe(db,clearSource);
        latestHint = undefined;
        patch({rows:[],older:-1,unread:0});
      });
    },
    retry() {
      if (snapshot.state === "ready") session?.wake();
      else void display();
    },
  };
}
