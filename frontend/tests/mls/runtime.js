import { startSession as directorySession } from "../../src/lib/mlsSession.js";
import { currentSessionToken } from "../../src/lib/sessionToken.js";
import { conversationEncryption, hasVerifiedSession } from "../../src/lib/encryptionStatus.js";
import { historyPage, privateTimeline } from "../../src/lib/mlsTimeline.js";
import { nativeStage } from "../../src/lib/mlsPlatform.js";
import { device } from "./device.js";
import { validDevice, accountOf } from "./roster.js";

function parse(data, owner) {
  if (data.version !== 3 || data.owner !== String(owner) || !/^[a-f0-9]{24}$/.test(data.session) ||
      !/^[a-f0-9]{24}$/.test(data.peer) || data.peer === data.owner || typeof data.creator !== "boolean" ||
      !/^mls-fixture-[a-f0-9-]{36}$/.test(data.room) || typeof data.title !== "string") throw new Error("Invalid directory");
  const {participants:initial,known,device,admin} = data;
  if (!Array.isArray(known) || new Set(known).size !== known.length || known.length > 8 ||
      !known.includes(owner) || known.some(id => !validDevice(id) || id.length !== 24) ||
      !Array.isArray(initial) || initial.some((id,i) => id !== known[i]) ||
      (data.group ? initial.length < 3 : initial.length !== 2) || !initial.includes(data.peer) ||
      !validDevice(device) || accountOf(device) !== owner || admin !== initial[0] ||
      data.creator !== (device === admin)) throw new Error("Invalid roster");
  const names = Object.fromEntries(known.map((id,i) => [id,["Alice","Bob","Charlie","Diana","Evan","Finn","Gia","Hana"][i]]));
  const roster = {initial,known,device,admin,names,joining:!initial.includes(device)};
  const group = data.group ? {admin,names,others:initial.filter(id => id !== device)} : null;
  return {owner:data.owner, session:data.session, rows:[{
    name:data.room, displayName:data.title, peer:data.peer, creator:data.creator, protocol:"mls", isPrivate:true, isDirect:!group,group,roster,
  }]};
}

export function startSession(options) {
  if (import.meta.env.MODE !== "mls-stage" ||
      import.meta.env.VITE_STAGE_AUTH_EMULATOR !== "true") return;
  return directorySession({...options,parse,path:"/probe/directory",storage:"mls-directory",
    createRuntime:(directory,report,deny) => runtime(directory,report,deny,options.currentToken)});
}

function runtime(directory,report,deny,token) {
  const entry = directory.rows[0];
  const me = directory.owner;
  let session, controller, opening, current = false, ended = false, status = "";
  const arrivalHandler = {current:null};
  const arrival = id => {
    if (current && snapshot.state === "ready" && !document.hidden) arrivalHandler.current?.(entry.name,id);
  };
  const listeners = new Set();
  let snapshot = {state:"opening",rows:[],older:-1};
  const canSend = () => current && !ended && session && conversationEncryption(entry,snapshot) === "verified";
  const patch = changes => {
    if (ended) return;
    snapshot = {...snapshot,...changes};
    listeners.forEach(listener => listener());
  };
  function pause() {
    session?.offline();
    patch({online:false});
  }
  function suspend() {
    controller?.abort();
    session = opening = null;
    patch({state:"opening",rows:[],draft:"",code:null,online:false,pins:null,verifiedSession:null,verificationFailed:false,candidates:[],required:null,warning:""});
  }
  directory.events.addEventListener("suspend",suspend);

  function connect() {
    if (opening) return opening;
    if (ended || !entry) return Promise.reject(new Error("Room unavailable"));
    controller = new AbortController();
    const {signal} = controller;
    status = "";
    const timeline = privateTimeline({me,names:entry.roster.names,peerName:entry.displayName,current:() => current && snapshot.state === "ready" && !document.hidden,
      report:count => { if (!signal.aborted) report(entry.name,count); },
      update(row,append) {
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
      origin:nativeStage ? "http://127.0.0.1:5000" : location.origin,
      getToken:() => currentSessionToken(token.current),
      adapter:{...timeline,arrival,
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
          if (!signal.aborted) patch({members:Object.keys(pins),pins,verifiedSession,candidates:[],warning:""});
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
      if (saved) {
        await client.local(timeline.unread);
        client.wake();
      }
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

  async function display() {
    if (ended || !current) return;
    const attempt = connect();
    const valid = () => opening === attempt && current && !ended;
    try {
      const {client,timeline,saved} = await attempt;
      if (!valid()) return;
      if (!saved) {
        if (!directory.authorized) { patch({state:"offline"}); return; }
        const code = await client.register();
        if (valid()) patch({state:"verify",code,error:""});
        return;
      }
      await client.local(async db => {
        const [page,draft] = await Promise.all([historyPage(db),db.read(":draft")]);
        if (!valid()) return;
        if (!hasVerifiedSession(entry,snapshot)) throw new Error("Missing verified MLS session");
        patch({...page,state:"ready",draft:draft?.text || "",error:status,online:directory.authorized});
        await timeline.opened(db);
      });
    } catch {
      if (valid() || (!opening && current && !ended))
        patch({state:"error",error:"Cannot open this device. Check connection and device registration."});
    }
  }

  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    arrivalHandler,
    snapshot:() => snapshot,
    open() {
      current = true;
      void display();
      return () => { current = false; patch({rows:[],state:"opening",draft:"",code:null}); };
    },
    pause,
    resumeOffline() {
      if (current && !ended && snapshot.state === "opening") void display();
    },
    async resume() {
      if (ended || !entry) return;
      if (!session) await connect();
      session?.online();
      if (!snapshot.online) patch({online:true});
      if (current && ["opening","offline","error"].includes(snapshot.state)) void display();
    },
    end() {
      ended = true;
      suspend();
      listeners.clear();
      directory.events.removeEventListener("suspend",suspend);
    },
    async verify(pin) {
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
    async download(row,small) {
      if (!session || !current || snapshot.state !== "ready") throw new Error("Unavailable");
      const client = session;
      const blob = await client.download(row,small);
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
        const action = {type:"media",version:1,text:command.text?.trim() || file.name,
          media:sealed.media,file:sealed.file,reply,forwarded};
        arrival(id);
        await client.send(JSON.stringify(action),id,sealed.upload);
        return true;
      } catch {
        if (session === client) patch({warning:"Could not encrypt or save the file. Choose a supported file up to 3 MiB."});
        return false;
      }
    },
    async send(action) {
      if (!canSend()) return false;
      const id = crypto.randomUUID();
      const initial = action.type === "text";
      if (initial) arrival(id);
      if (initial) patch({rows:snapshot.rows.concat({_id:id,clientMessageId:id,userId:me,user:"You",
        text:action.text,timestamp:Date.now(),pendingState:"pending",forwarded:action.forwarded,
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
    retry() {
      if (snapshot.state === "ready") session?.wake();
      else void display();
    },
  };
}
