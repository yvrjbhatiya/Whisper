import { notify } from "../lib/notify";
import { AnimatePresence } from "framer-motion";
import MotionPanel from "./MotionPanel";
import { useActions } from "../lib/useActions";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FiArrowLeft, FiCopy, FiCornerUpLeft, FiDownload, FiEdit2, FiFileText, FiPlay, FiSearch, FiTrash2, FiX } from "react-icons/fi";
import { formatMediaDuration } from "../lib/messageLayout";
import useGifPlayback from "./useGifPlayback";
import VoiceMessage from "./VoiceMessage";
import { GoShareAndroid } from "react-icons/go";
import { clearChatNotification } from "../lib/pushNotifications";
import EncryptionStatus from "./EncryptionStatus";
import EncryptionRow from "./EncryptionRow";
import { conversationEncryption } from "../lib/encryptionStatus";
import InputBox from "./InputBox";
import Messages from "./Messages";
import { withReceipts } from "../lib/mlsTimeline";
import { captionable, mediaCaption, messageLabel } from "../lib/messageLabel";
import StickerArt from "./StickerArt";
import PrivatePreview from "./PrivatePreview";
import Avatar from "./Avatar";
import RoomIcon from "./RoomIcon";
import { FiMoreVertical } from "react-icons/fi";

function PrivateAttachment({row,runtime,open,downloading,mine,avatar,timestamp,onPlaybackChange,online,onGifPreview}) {
  const {info,kind,name} = row.media;
  const disabled = downloading || Boolean(row.pendingState);
  const save = <button type="button" disabled={disabled} aria-busy={downloading}
    aria-label={`Save ${name}`} onClick={() => open(row)}
    className="ui-action grid shrink-0 place-items-center rounded-full">
    {downloading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <FiDownload size={17}/>}
  </button>;
  if (info.thumbnail_file) return <Thumbnail key={row.privateFile.id} row={row} runtime={runtime} online={online} open={open} mine={mine} disabled={disabled} timestamp={timestamp} onGifPreview={onGifPreview}/>;
  if (kind === "m.audio" && !row.pendingState) return <div className="flex items-center">
    <div className="min-w-0 flex-1">
      <VoiceMessage key={row.privateFile.id} id={row.privateFile.id} privateSource={() => runtime.download(row)}
        duration={Number.isFinite(info.duration) ? info.duration / 1000 : 0} onPlaybackChange={onPlaybackChange}
        mine={mine} avatar={avatar} metadata={timestamp}/>
    </div>
  </div>;
  const type = name.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase() || "File";
  const size = info.size < 1048576 ? Math.max(1,Math.round(info.size/1024))+" KB" : (info.size/1048576).toFixed(1)+" MB";
  return <div className="message-file-card flex items-center">
    <button type="button" disabled={disabled} onClick={() => open(row,row.media.playable)}
      className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-black/10 dark:bg-white/10"><FiFileText size={18}/></span>
      <span className="min-w-0"><span className="block truncate text-sm font-medium">{name}</span>
        <span className="block truncate text-xs opacity-75">{size} · {type}</span></span>
    </button>
    {save}
  </div>;
}

function Thumbnail({row,runtime,open,disabled,timestamp,mine,online,onGifPreview}) {
  const [visible,setVisible] = useState(false);
  const [image,setImage] = useState(null);
  const [attempt,setAttempt] = useState(0);
  const [failed,setFailed] = useState(false);
  const element = useRef();
  const current = useRef(row);
  current.current = row;
  const {w,h,duration,mimetype} = row.media.info;
  const video = row.media.kind === "m.video";
  const inline = row.media.kind === "m.sticker" || mimetype === "image/gif";
  const manual = !video && !inline && !mine;
  const canvas = useRef(null);
  const gif = mimetype === "image/gif" && image?.full;
  useGifPlayback(gif,canvas);
  useEffect(() => {
    const observer = new IntersectionObserver(([item]) => setVisible(item.isIntersecting));
    observer.observe(element.current);
    return () => observer.disconnect();
  },[]);
  useEffect(() => {
    if (!visible || image?.full || (image && (video || !attempt))) return;
    let disposed = false;
    const load = async () => {
      const cachedOnly = manual && !attempt;
      const original = !video && await runtime.download(current.current,false,cachedOnly);
      if (disposed) return;
      if (!original && !video && !cachedOnly) throw new Error("Missing image");
      const blob = original || await runtime.download(current.current,true);
      if (!disposed) {
        setImage({url:URL.createObjectURL(blob),full:original});
        setFailed(false);
      }
    };
    load().catch(() => { if (!disposed) setFailed(true); });
    return () => { disposed = true; };
  },[visible,runtime,online,manual,video,image,attempt]);
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url); },[image]);
  const ratio = Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? Math.max(.33,Math.min(4,w/h)) : 4/3;
  const waiting = manual && !image?.full;
  const busy = waiting && attempt > 0 && !failed;
  const action = () => {
    if (waiting || (failed && !video)) {
      setFailed(false);
      setAttempt(value => value+1);
    } else if (mimetype === "image/gif" && image?.full && onGifPreview) {
      onGifPreview(image.full,element.current,() => open(row,false,image.full));
    } else open(row,true,image?.full,element.current);
  };
  return <div className="message-visual" style={{width:row.media.kind === "m.sticker" ? "var(--ui-sticker)" : "var(--ui-media)",aspectRatio:ratio}}>
    <button ref={element} type="button" data-reply-swipe="true" aria-busy={busy}
      aria-label={waiting ? "Download image" : failed && !video ? "Retry image" : "Open preview"}
      onClick={action} disabled={disabled || busy || (!video && !image && !failed && !waiting)}
      className="relative grid h-full w-full place-items-center overflow-hidden">
      {gif ? <canvas ref={canvas} role="img" aria-label={row.media.name} className="absolute inset-0 h-full w-full object-contain"/> : image && <img src={image.url} alt={row.media.name}
        className={"absolute inset-0 h-full w-full " + (waiting ? "scale-110 object-cover blur-md" : "object-contain")}/>}
      {(video || waiting || failed) && <span className="absolute grid h-11 w-11 place-items-center rounded-full bg-black/50 text-white">
        {video ? <FiPlay/> : busy ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent"/> : <FiDownload size={21}/>}
      </span>}
    </button>
    {video && Number.isFinite(duration) && <span className="message-video-duration">{formatMediaDuration(duration/1000)}</span>}
    {timestamp && <span className={row.media.kind === "m.sticker" ? "message-emoji-pill" : "message-visual-overlay"}>{timestamp}</span>}
  </div>;
}

function deviceLabel(entry,id) {
  const [account,endpoint] = id.split(".");
  return entry.roster.names[account] + (endpoint ? " · "+endpoint.slice(0,8) : "");
}

function Verification({ runtime, entry, code, required, warning }) {
  const joining = entry.roster.joining;
  const others = joining ? required : entry.group?.others;
  const waiting = joining && !required;
  const [busy,setBusy] = useState(false);
  return <form className="m-auto w-full max-w-sm space-y-4 overflow-y-auto p-5 text-sm" onSubmit={async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (waiting) return runtime.admission();
    const value = others ? Object.fromEntries(others.map(id => [id,form.get(id).trim()])) :
      form.get("peer").trim();
    if (!value || busy) return;
    setBusy(true);
    try { await runtime.verify(value); }
    finally { setBusy(false); }
  }}>
    <h3 className="text-base font-semibold">Verify devices</h3>
    <p>Compare these public codes in person or over a trusted call. {entry.group || joining ? "Check every participant and code before verifying." : "Enter the code shown on "+entry.displayName+"’s device."}</p>
    <label className="block">Your device code
      <input readOnly className="mt-1 w-full rounded-xl bg-fog-100 p-3 font-mono text-xs dark:bg-coal-raised"
        onFocus={event => event.target.select()} value={code} />
    </label>
    {waiting ? <p>Ask your verified device or the group admin to approve this code. Sign-in alone does not unlock messages.</p> : others ? others.map(id => <label key={id} className="block">
      {deviceLabel(entry,id)} device code
      <input name={id} autoComplete="off" spellCheck={false} required className="mt-1 w-full rounded-xl border bg-transparent p-3 font-mono text-xs" />
    </label>) : <label className="block">Other device code
      <input name="peer" autoComplete="off" spellCheck={false} required className="mt-1 w-full rounded-xl border bg-transparent p-3 font-mono text-xs" />
    </label>}
    {!joining && <p>{entry.creator ? "Verify first once all devices show their codes." : "Wait for the creator to verify first."}</p>}
    {warning && <p role="alert">{warning}</p>}
    <button disabled={busy} className="w-full rounded-xl bg-iris-500 p-3 font-semibold text-ink-900">{waiting ? "Check approval" : "Verify device"}</button>
  </form>;
}

function saveFile(row,blob) {
  const link = document.createElement("a");
  link.download = row.media.name.replace(/[\\/\u202a-\u202e\u2066-\u2069]/g,"_").slice(0,200);
  link.href = URL.createObjectURL(blob.slice(0,blob.size,"application/octet-stream"));
  try { link.click(); }
  finally { URL.revokeObjectURL(link.href); }
}

function Recovery({runtime,entry,online}) {
  const [page,setPage] = useState(0);
  const offset = page*40;
  const downloads = useActions(null, 2);
  const details = useRef();
  const revision = useRef(0);
  const clear = () => {
    revision.current++;
    setResult(null);
    setPage(0);
    setError(false);
    setBusy(false);
    details.current?.querySelector("form")?.reset();
  };
  const [busy,setBusy] = useState(false);
  const [result,setResult] = useState(null);
  const [error,setError] = useState(false);
  const recover = async (code,remove = false) => {
    if (busy) return;
    setBusy(true);
    setError(false);
    const request = ++revision.current;
    try {
      const snapshot = await runtime.recovery(code,remove);
      if (request === revision.current) {
        setResult(snapshot);
        setPage(Math.max(0,Math.ceil((snapshot?.entries?.length || 0)/40)-1));
      }
    } catch { if (request === revision.current) setError(true); }
    finally { if (request === revision.current) setBusy(false); }
  };
  const download = (row, index) => {
    const request = revision.current;
    const allowed = () => details.current?.open && request === revision.current && !document.hidden;
    return downloads.run(index, async () => {
      if (!allowed()) return;
      setError(false);
      try {
        const blob = await runtime.archivedFile(row,result.id);
        if (allowed()) saveFile(row,blob);
      } catch { if (allowed()) setError(true); }
    });
  };
  return <details ref={details} className="py-2" onToggle={event => {
    if (!event.currentTarget.open) clear();
  }}>
    <summary className="cursor-pointer font-semibold">History recovery</summary>
    <p className="my-2">Read-only snapshot for 30 days. Includes up to 4,000 recent history entries and 400 files (64 MiB total). Excludes drafts and device keys. Keep the code private and separate from your password.</p>
    {result ? <>
      {typeof result === "string" ? <label>Save recovery code now
        <input readOnly aria-label="Recovery code" className="w-full bg-transparent py-2 font-mono text-xs" onFocus={event => event.target.select()} value={result}/>
      </label> : <div aria-label="Recovered history" className="space-y-2 break-words">
        {offset > 0 && <button onClick={() => setPage(page-1)}>Earlier messages</button>}
        {result.entries.slice(offset,offset+40).map((row,index) => <div key={offset+index}>
          <strong>{entry.roster.names[row.userId]} · {new Date(row.timestamp).toLocaleString()}</strong><p>{messageLabel(row) || row.text}</p>
          {messageLabel(row) && row.caption && <p>{row.caption}</p>}
          {row.stickerId && <div className="grid h-28 w-28 place-items-center"><StickerArt key={row.stickerId} id={row.stickerId} /></div>}
          {row.privateFile && <button className="py-2 font-semibold" disabled={busy || !online || downloads.pending.has(offset + index)} aria-busy={downloads.pending.has(offset + index)}
            onClick={() => download(row, offset + index)}>Save recovered {row.media.name}</button>}
        </div>)}
        {offset+40 < result.entries.length && <button onClick={() => setPage(page+1)}>Later messages</button>}
        <button className="block py-2 text-red-500" disabled={busy || !online || downloads.pending.size > 0} onClick={() => {
          if (window.confirm("Permanently delete this encrypted snapshot and its saved attachments?")) recover(result.id,true);
        }}>Delete snapshot</button>
      </div>}
      <button className="py-2 font-semibold" onClick={clear}>Close recovery</button>
    </> : <>
      <button disabled={!online || busy} className="py-2 font-semibold" onClick={() => recover()}>Create snapshot</button>
      <form onSubmit={event => {
        event.preventDefault();
        const field = event.currentTarget.elements.archive;
        const code = field.value.trim();
        field.value = "";
        recover(code);
      }}>
        <input name="archive" type="password" autoComplete="off" required placeholder="Enter recovery code" aria-label="Enter recovery code"
          className="w-full rounded-xl border bg-transparent p-2"/>
        <button disabled={!online || busy} className="py-2 font-semibold">Recover history</button>
      </form>
    </>}
    {error && <p role="alert">Snapshot unavailable. Check your code, history size and connection.</p>}
  </details>;
}

function CompareCode({runtime,id,proof,pin,name}) {
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  const mismatch = proof.mismatch?.[id];
  if (proof.checked?.[id] === pin) return <p className="py-1 text-xs">Identity verified on this device</p>;
  return <details open={mismatch || undefined}>
    <summary className="cursor-pointer py-2 font-semibold text-iris-600 dark:text-iris-300">Verify identity</summary>
    <form className="space-y-2" onSubmit={async event => {
      event.preventDefault();
      const code = event.currentTarget.elements.code.value.trim();
      if (!code || busy) return;
      setBusy(true);
      try { await runtime.compare(id,code); setFailed(false); }
      catch { setFailed(true); }
      finally { setBusy(false); }
    }}>
      <label>Ask {name} for their device code in person or on a trusted call.
        <input required name="code" autoComplete="off" spellCheck={false} placeholder="Enter their code"
          className="my-1 w-full rounded-xl border bg-transparent p-3 font-mono text-xs"/>
      </label>
      {mismatch && <p role="alert">Codes differ. Check with your contact.</p>}
      {failed && <p role="alert">Couldn’t check this device. Try again.</p>}
      <button disabled={busy} className="px-2 py-2 font-semibold">Compare codes</button>
    </form>
  </details>;
}

function DevicePanel({runtime,entry,owner,view,source,onHistory,onPreference}) {
  const {names,admin,device} = entry.roster;
  const accounts = [...new Set(view.members.map(id => id.split(".")[0]))];
  const confirm = (action,id,label) => {
    if (window.confirm(label+" and rotate encryption keys?")) runtime.change(action,id);
  };
  return <div className="max-h-[48%] shrink-0 overflow-auto px-4 py-2 text-sm">
    <EncryptionRow chat={{entry,runtime}} />
    {source && <div className="flex flex-wrap gap-4 border-b border-current/10 py-2 font-medium">
      {onHistory && <button onClick={onHistory}>Older messages · Read only</button>}
      <button onClick={() => onPreference("pinned")}>{source.pinned ? "Unpin" : "Pin"}</button>
      <button onClick={() => onPreference("muted")}>{source.muted ? "Unmute" : "Mute"}</button>
    </div>}
    {entry.autoSetup && <p className="py-2 text-xs">First connections use device keys from Whisper. Compare codes to check who owns them.</p>}
    {view.members.map(id => {
      const account = id.split(".")[0];
      return <div key={id} className="py-1">
        <div className="flex items-center justify-between">
          <span>{deviceLabel(entry,id)}{entry.group && account === admin ? " · Admin" : ""}{id === device ? " · This device" : ""}</span>
          {account === owner && id !== device &&
            <button disabled={!view.online} className="p-2 text-red-500" onClick={() => confirm("revoke",id,"Revoke "+deviceLabel(entry,id))}>Revoke device</button>}
          {entry.group && owner === admin && account !== owner && accounts.length > 2 &&
            id === view.members.find(item => item.split(".")[0] === account) &&
            <button disabled={!view.online} className="p-2 text-red-500" onClick={() => confirm("remove",id,"Remove all devices for "+names[account])}>Remove {names[account]}</button>}
        </div>
        <input readOnly aria-label={deviceLabel(entry,id)+(entry.autoSetup ? " device code" : " verified code")} value={view.pins[id]} className="w-full bg-transparent font-mono text-xs" onFocus={event => event.target.select()}/>
        {id !== device && entry.autoSetup && <CompareCode key={view.pins[id]} runtime={runtime} id={id} name={deviceLabel(entry,id)}
          proof={view.verifiedSession} pin={view.pins[id]}/>}
      </div>;
    })}
    {entry.group?.members?.filter(id=>!accounts.includes(id) && runtime.canInvite(id)).map(id=>
      <button key={id} type="button" className="block py-2 font-semibold" disabled={!view.online}
        onClick={()=>runtime.approveContact(id).catch(()=>notify.error("Couldn’t connect this member."))}>
        Connect {names[id]} via personal chat
      </button>)}
    {!entry.roster.automatic && <button disabled={!view.online} onClick={runtime.candidates} className="py-2 font-semibold">Check requests</button>}
    {!entry.roster.automatic && view.candidates?.map(id => <form key={id} onSubmit={event => {
      event.preventDefault();
      runtime.change("add",id,event.currentTarget.elements.pin.value.trim());
    }}>
      <label>Confirm {deviceLabel(entry,id)}’s public code in person or on a trusted call
        <input required name="pin" aria-label="Verify new device code" autoComplete="off" spellCheck={false} className="my-1 w-full rounded-xl border bg-transparent p-2 font-mono text-xs"/>
      </label>
      <button disabled={!view.online} className="py-2 font-semibold">{id.split(".")[0] === owner ? "Link device" : "Add "+names[id.split(".")[0]]}</button>
    </form>)}
    <Recovery runtime={runtime} entry={entry} online={view.online}/>
  </div>;
}

function Conversation({activity,runtime,entry,owner,view,onBack,picker,profiles,source,onHistory,onDetails,onPreference,onOpenProfile}) {
  const [reply,setReply] = useState(null);
  const [edit,setEdit] = useState(null);
  const messages = useMemo(() => withReceipts(view.rows,owner,view.receipts),[view.rows,owner,view.receipts]);
  const [members,setMembers] = useState(false);
  const [selection,setSelection] = useState(null);
  const [forward,setForward] = useState(null);
  const [search,setSearch] = useState(null);
  const [notice,setNotice] = useState("");
  const [preview,setPreview] = useState(null);
  const closePreview = useCallback(() => setPreview(null),[]);
  const transfers = useActions(null, 2);
  const latestPreview = useRef(null);
  const currentRows = useRef(view.rows);
  currentRows.current = view.rows;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  },[]);
  useEffect(() => {
    if (preview && !view.rows.some(row => row.privateFile?.id === preview.id)) setPreview(null);
  },[preview,view.rows]);
  function download(row,show,available,thumbnail) {
    const id = row.privateFile.id;
    const allowed = () => alive.current && !document.hidden && currentRows.current.some(item => item.privateFile?.id === id);
    return transfers.run(id, async () => {
      if (!allowed()) return;
      if (show) latestPreview.current = id;
      try {
        const blob = available || await runtime.download(row);
        if (!allowed()) return;
        if (show && row.media.playable) {
          if (latestPreview.current === id) setPreview({name:row.media.name,blob,id,thumbnail});
        } else saveFile(row,blob);
      } catch { if (allowed()) setNotice("File unavailable or integrity check failed. Reconnect and retry."); }
    });
  }
  async function sendFiles(room,items) {
    if (room !== entry.name) return false;
    for (const item of items) {
      if (!await runtime.sendMedia(item,reply?._id)) return false;
    }
    setReply(null);
    return true;
  }
  async function forwardRow(row) {
    if (row.stickerId) return runtime.send({type:"sticker",stickerId:row.stickerId,caption:row.caption || undefined,forwarded:true});
    if (!row.privateFile) return runtime.send({type:"text",text:row.text,forwarded:true,caption:row.caption || undefined,giphyCredit:row.giphyCredit,gifRatio:row.gifRatio});
    try {
      const blob = await runtime.download(row);
      if (!alive.current) return false;
      const file = new File([blob],row.media.name,{type:blob.type});
      return await runtime.sendMedia({id:crypto.randomUUID(),file,document:row.media.kind === "m.file",
        command:{kind:row.media.voice ? "voice" : row.media.kind === "m.sticker" ? "sticker" : "attachment",text:mediaCaption(row)}},undefined,true);
    } catch { setNotice("Could not verify this attachment for forwarding."); return false; }
  }
  const actions = useRef();
  const field = useRef();
  const opening = view.state === "opening";
  const settingUp = view.state === "setup";
  const encryption = conversationEncryption(entry,view);
  const securing = encryption === "initializing";
  const draft = useRef(view.draft);
  useLayoutEffect(() => { draft.current = view.draft; },[view.draft]);
  const timer = useRef();
  const changed = text => {
    draft.current = text;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; runtime.draft(text); },200);
  };
  useEffect(() => {
    const flush = () => {
      if (!timer.current) return;
      clearTimeout(timer.current);
      timer.current = null;
      runtime.draft(draft.current);
    };
    document.addEventListener("visibilitychange",flush);
    return () => { document.removeEventListener("visibilitychange",flush); flush(); };
  },[runtime]);
  const send = async (text,quoted,giphyCredit,gifRatio) => {
    const original = draft.current;
    const ok = await runtime.send({type:"text",text,reply:quoted?._id,giphyCredit,gifRatio});
    if (ok && giphyCredit === undefined && draft.current === original && original.trim() === text) changed("");
    return ok;
  };
  const button = (label,icon,action) => <button type="button" className="grid h-10 w-10 shrink-0 place-items-center rounded-full active:scale-90"
    aria-label={label} onClick={action}>{icon}</button>;
  const back = () => {
    if (selection) actions.current?.("close");
    else if (search !== null) setSearch(null);
    else if (members) setMembers(false);
    else onBack();
  };
  const mismatch = Object.keys(view.verifiedSession?.mismatch || {}).length > 0;
  const title = entry.isDirect && profiles?.[entry.peer]?.displayName || entry.displayName;
  const toggleMembers = () => setMembers(value => !value);
  useEffect(() => {
    if (!members && search === null && !forward) return;
    const close = () => {
      if (forward) setForward(null);
      else if (search !== null) setSearch(null);
      else setMembers(false);
    };
    window.__whisperClosePrivateMenu = close;
    return () => { if (window.__whisperClosePrivateMenu === close) delete window.__whisperClosePrivateMenu; };
  },[members,search,forward]);
  return <>
    <header data-chat-header data-encryption={encryption} data-mls-verified={encryption === "verified" ? "" : undefined}
      className="safe-t page-gutter flex min-h-[calc(60px+var(--safe-top))] shrink-0 items-center gap-2 border-b border-fog-200 bg-white/95 dark:border-white/10 dark:bg-coal-header">
      {button(selection ? "Close selection" : search !== null ? "Close search" : "Back to chats",<FiArrowLeft size={21}/>,back)}
      <div className="grid min-w-0 flex-1">
      <AnimatePresence initial={false}>
      <MotionPanel key={selection ? "selection" : search !== null ? "search" : "title"}
        origin="left center" fromScale={search !== null ? .97 : .99}
        className="col-start-1 row-start-1 flex min-w-0 items-center gap-2">
      {selection ? <>
        <span className="min-w-0 flex-1">{selection.count}</span>
        {selection.canReply && button("Reply",<FiCornerUpLeft size={20}/>,() => actions.current?.("reply"))}
        {selection.canEdit && button(selection.captionable ? "Edit caption" : "Edit message",<FiEdit2 size={19}/>,() => actions.current?.("edit"))}
        {button("Copy message",<FiCopy size={19}/>,() => actions.current?.("copy"))}
        {button("Forward message",<GoShareAndroid size={20}/>,() => actions.current?.("forward"))}
        {button("Delete message",<FiTrash2 size={20}/>,() => actions.current?.("delete"))}
      </> : search !== null ? <input type="search" autoFocus autoComplete="off" spellCheck={false}
        aria-label="Search loaded messages" placeholder="Search loaded messages" className="min-w-0 flex-1 bg-transparent p-2"
        value={search} onChange={event => setSearch(event.target.value)} /> : <>
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl text-left"
          disabled={settingUp && !onDetails} onClick={onDetails || toggleMembers} aria-label={entry.group ? "View group details" : "View profile"}>
          {entry.isDirect ? <Avatar name={title} avatar={profiles?.[entry.peer]?.avatar ?? source?.peerAvatar} size={40}/> :
            <RoomIcon icon={source?.icon} size={40}/>}
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate ui-heading font-bold leading-tight tracking-tight">{title}</span>
            {(view.online || opening) && activity}
          </span>
        </button>
        {!settingUp && button("Search messages",<FiSearch size={20}/>,() => setSearch(""))}
        {!settingUp && button(entry.group ? "Group members" : "Encryption devices",<FiMoreVertical size={20}/>,toggleMembers)}
      </>}
      </MotionPanel>
      </AnimatePresence>
      </div>
    </header>
    {opening ? <div className="chat-wallpaper min-h-0 flex-1" aria-busy="true"/> : <>
    {encryption === "unavailable" && <div className="px-4 py-2"><EncryptionStatus room={entry} view={view} /></div>}
    {members && !settingUp && <DevicePanel runtime={runtime} entry={entry} owner={owner} view={view} source={source} onHistory={onHistory} onPreference={onPreference}/>}
    {!members && entry.roster.automatic && !settingUp && entry.roster.joining && view.state==="ready" &&
      <p className="p-2 text-center text-xs">Earlier messages may be unavailable on this device.</p>}
    {!members && entry.roster.automatic && entry.group && view.state==="ready" &&
      entry.group.members?.some(id=>!view.members.some(d=>d.split(".")[0]===id)) &&
      <p className="p-2 text-center text-xs">{entry.group.members.filter(id=>!view.members.some(d=>d.split(".")[0]===id)).map(id=>entry.roster.names[id]).join(", ")} · Waiting to join</p>}
    {!members && (mismatch || view.verifiedSession?.changed) &&
      <button onClick={toggleMembers} className="bg-amber-500/10 p-2 text-center text-xs">
        {entry.roster.automatic ? (mismatch ? "Security codes differ. Check with your contact." : "Security code changed. Tap to compare.") : mismatch ? "Device codes differ. Sending paused. Check codes" : "Devices or members changed. Review identities"}
      </button>}
    {view.warning && <p role="alert" className="p-2 text-sm">{view.warning}</p>}
    {notice && <button className="p-2 text-xs" onClick={() => setNotice("")}>{notice}</button>}
    {settingUp ? <div className="chat-wallpaper min-h-0 flex-1" /> : <Messages onViewingLatest={runtime.viewingLatest} arrivalHandler={runtime.arrivalHandler} messages={messages} userId={owner} user="You" isDirect={entry.isDirect} privateActions currentRoom={entry.name}
      encryptedChat={encryption === "verified" ? {entry,runtime} : null}
      profiles={profiles} pendingTransfers={transfers.pending}
      onOpenProfile={onOpenProfile}
      privateAttachment={props => <PrivateAttachment {...props} runtime={runtime} online={view.online} open={download}/>}
      search={search || ""} onSelectionChange={setSelection} selectionActionsRef={actions}
      onReply={row => { setReply(row); field.current?.focus(); }} onStartEdit={setEdit}
      onReact={(target,emoji,op) => runtime.send({type:"reaction",target,emoji:op === "remove" ? "" : emoji})}
      onForwardMessage={rows => setForward(Array.isArray(rows) ? rows : [rows])}
      onCopy={async row => {
        try { await navigator.clipboard.writeText(row.text); setNotice("Copied to clipboard"); }
        catch { setNotice("Could not copy this message."); }
      }}
      onDeleteMessage={target => runtime.send({type:"delete",target})}
      onHideMessage={row => runtime.hide(row._id).catch(() => setNotice("Could not hide this message."))}
      hasOlder={view.older >= 0} loadingPage={view.loading} onLoadOlder={runtime.older}/>}
    {preview && <PrivatePreview key={preview.id} preview={preview} onClose={closePreview} onSave={() => saveFile({media:preview},preview.blob)} />}
    {forward && <div role="dialog" aria-label="Forward securely" className="motion-dialog flex items-center gap-2 p-3 text-sm">
      {button("Cancel forwarding",<FiX/>,() => setForward(null))}
      <span className="flex-1">Forward {forward.length === 1 && messageLabel(forward[0]) ? messageLabel(forward[0])+" " : ""}to this {entry.autoSetup ? "encrypted" : "verified"} chat?</span>
      <button className="p-2 font-semibold text-iris-600 dark:text-iris-300" onClick={async () => {
        setForward(null);
        for (const row of forward) if (!await forwardRow(row)) break;
      }}>Forward</button>
    </div>}
    {securing && <div role="status" className="px-4 py-2 text-center text-xs text-ink-600 dark:text-neutral-400">
      {view.online && entry.roster.automatic && settingUp ? (entry.roster.joining ? "Joining this chat automatically. Earlier messages may be unavailable." : "Waiting for device keys. You can type while setup continues.") : view.online ? (entry.group ? "Securing the group…" : "Securing this chat…") + " You can type while devices connect." : navigator.onLine ? "Connecting securely..." : "Waiting for your internet connection..."}
      {settingUp && view.code && <button type="button" className="ml-2 font-semibold" onClick={runtime.manualApproval}>Other options</button>}
      {!settingUp && entry.group && entry.creator && <button type="button" className="ml-2 font-semibold" onClick={toggleMembers}>Members</button>}
      {settingUp && onHistory && <button type="button" className="ml-2 font-semibold" onClick={onHistory}>Older messages</button>}
    </div>}
    {mismatch && !entry.roster.automatic ? <button onClick={toggleMembers} className="p-3 text-sm">Review device codes to resume sending</button> :
    !entry.canSend ? <p role="status" className="p-3 text-center text-sm">You cannot send messages in this group.</p> :
    <InputBox account={owner} typingRoom={entry.fixture || securing ? undefined : entry.source} privateTextOnly privateEmoji privateMedia={!securing} sendDisabled={securing} picker={picker} onSendMedia={sendFiles} currentRoom={entry.name} inputRef={field} clipboard={{}}
      mentionMembers={entry.group ? (source?.memberIds || []).filter(id=>id !== owner && entry.roster.names[id])
        .map(id=>({id,username:entry.roster.names[id],displayName:profiles?.[id]?.displayName,avatar:profiles?.[id]?.avatar})) : []}
      privateDraft={view.draft} onPrivateDraft={changed} onSendMessage={send}
      onSendSticker={(stickerId,quoted) => runtime.send({type:"sticker",stickerId,reply:quoted?._id})}
      replying={reply} onCancelReply={() => setReply(null)}
      editing={edit} onCancelEdit={() => setEdit(null)}
      onSubmitEdit={(row,text) => runtime.send({type:captionable(row) ? "caption" : "edit",target:row._id,text})}/>}
    </>}
  </>;
}

function useRoomPicker(runtime) {
  const input = useRef(null);
  const [, refresh] = useState(0);
  return useMemo(() => {
    let choice, result;
    function finish(event) {
      const files = Array.from(event.currentTarget.files || []);
      event.currentTarget.value = "";
      if (!choice) return;
      result = { ...choice, files };
      choice = null;
      refresh(n => n + 1);
    }
    return {
      input, finish,
      open(source, kind, previous) {
        const node = input.current;
        if (!node || !source || runtime.snapshot().state !== "ready") return;
        node.accept = source.accept;
        node.multiple = source.multiple;
        if (source.hasAttribute("capture")) node.setAttribute("capture", source.getAttribute("capture"));
        else node.removeAttribute("capture");
        choice = { kind, previous };
        result = null;
        node.click();
      },
      previous() { return (choice || result)?.previous || null; },
      take() {
        if (!result || runtime.snapshot().state !== "ready") return;
        const selection = result;
        result = null;
        return selection;
      },
    };
  }, [runtime]);
}

export default function MlsRoom({activity,directory,entry,onBack,profiles,source,onHistory,onDetails,onPreference,onOpenProfile}) {
  const {owner} = directory;
  const runtime = directory.runtime.room(entry.name);
  const picker = useRoomPicker(runtime);
  const view = useSyncExternalStore(runtime.subscribe,runtime.snapshot);
  useLayoutEffect(() => runtime.open(),[runtime]);
  useEffect(() => {
    if (entry.source && view.state === "ready" && !view.verificationFailed && !document.hidden)
      void clearChatNotification(entry.source,owner,{id:"ffffffffffffffffffffffff",timestamp:Date.now()});
  }, [entry.source,owner,view.state,view.verificationFailed]);
  const showConversation = view.state === "ready" || view.state === "opening" || view.state === "setup";
  return <section className="screen-content private-chat-screen h-app flex min-h-0 flex-col bg-[#f2f2f2] text-ink-900 dark:bg-coal dark:text-neutral-100">
    {!showConversation && <header className="safe-t page-gutter flex min-h-14 items-center gap-3 bg-white dark:bg-coal-header">
      <button aria-label="Back to chats" onClick={onBack} className="grid h-11 w-11 place-items-center"><FiArrowLeft size={21}/></button>
      <h2 className="flex-1 truncate font-semibold">{entry.displayName}</h2>
    </header>}
    {!showConversation && <div className="px-4 py-2"><EncryptionStatus room={entry} view={view} /></div>}
    {view.error && <p className="p-2 text-center text-sm" role="alert">{view.error}
      <button className="ml-2 font-semibold" onClick={runtime.retry}>Retry</button></p>}
    {view.state === "verify" && <Verification runtime={runtime} entry={entry} code={view.code} required={view.required} warning={view.warning}/>}
    {!showConversation && onHistory && <button className="p-3 text-sm" onClick={onHistory}>Older messages · Read only</button>}
    {entry.canSend && <input hidden type="file" ref={picker.input} onChange={picker.finish} onCancel={picker.finish}/>}
    {showConversation && <Conversation activity={activity} runtime={runtime} entry={entry} owner={owner} view={view} onBack={onBack} picker={picker} profiles={profiles}
      source={source} onHistory={onHistory} onDetails={onDetails} onPreference={onPreference} onOpenProfile={onOpenProfile}/>}
  </section>;
}
