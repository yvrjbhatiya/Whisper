import { useActions } from "../lib/useActions";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { FiArrowLeft, FiCopy, FiCornerUpLeft, FiEdit2, FiSearch, FiTrash2, FiX } from "react-icons/fi";
import { GoShareAndroid } from "react-icons/go";
import EncryptionStatus from "./EncryptionStatus";
import InputBox from "./InputBox";
import Messages from "./Messages";
import PrivatePreview from "./PrivatePreview";

function Thumbnail({row,runtime,open}) {
  const [url,setUrl] = useState("");
  const element = useRef();
  const current = useRef(row);
  current.current = row;
  useEffect(() => {
    let disposed = false, src;
    const observer = new IntersectionObserver(([item]) => {
      if (!item.isIntersecting) return;
      observer.disconnect();
      runtime.download(current.current,true).then(blob => {
        if (disposed) return;
        src = URL.createObjectURL(blob);
        setUrl(src);
      }).catch(() => {});
    });
    observer.observe(element.current);
    return () => {
      disposed = true;
      observer.disconnect();
      if (src) URL.revokeObjectURL(src);
    };
  },[runtime,row.privateFile.id]);
  const {w,h} = row.media.info.thumbnail_info;
  return <button ref={element} type="button" aria-label="Open preview" onClick={() => open(row,true)}
    className="block w-44 max-w-full overflow-hidden rounded-xl bg-black/10" style={{aspectRatio:Math.max(.7,Math.min(2,w/h || 1))}}>
    {url && <img src={url} alt={row.media.name} className="h-full w-full object-cover"/>}
  </button>;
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
          <strong>{entry.roster.names[row.userId]} · {new Date(row.timestamp).toLocaleString()}</strong><p>{row.text}</p>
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

function DevicePanel({runtime,entry,owner,view}) {
  const {names,admin,device} = entry.roster;
  const accounts = [...new Set(view.members.map(id => id.split(".")[0]))];
  const confirm = (action,id,label) => {
    if (window.confirm(label+" and rotate encryption keys?")) runtime.change(action,id);
  };
  return <div className="max-h-[48%] shrink-0 overflow-auto px-4 py-2 text-sm">
    <EncryptionStatus room={entry} view={view} />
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
        <input readOnly aria-label={deviceLabel(entry,id)+" verified code"} value={view.pins[id]} className="w-full bg-transparent font-mono text-xs" onFocus={event => event.target.select()}/>
      </div>;
    })}
    <button disabled={!view.online} onClick={runtime.candidates} className="py-2 font-semibold">Check requests</button>
    {view.candidates?.map(id => <form key={id} onSubmit={event => {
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

function Conversation({runtime,entry,owner,view,onBack}) {
  const [reply,setReply] = useState(null);
  const [edit,setEdit] = useState(null);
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
  function download(row,show) {
    const id = row.privateFile.id;
    const allowed = () => alive.current && !document.hidden && currentRows.current.some(item => item.privateFile?.id === id);
    return transfers.run(id, async () => {
      if (!allowed()) return;
      if (show) latestPreview.current = id;
      try {
        const blob = await runtime.download(row);
        if (!allowed()) return;
        if (show && row.media.playable) {
          if (latestPreview.current === id) setPreview({name:row.media.name,blob,id});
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
    if (!row.privateFile) return runtime.send({type:"text",text:row.text,forwarded:true});
    try {
      const blob = await runtime.download(row);
      if (!alive.current) return false;
      const file = new File([blob],row.media.name,{type:blob.type});
      return await runtime.sendMedia({id:crypto.randomUUID(),file,document:row.media.kind === "m.file",
        command:{kind:row.media.voice ? "voice" : "attachment",text:row.text}},undefined,true);
    } catch { setNotice("Could not verify this attachment for forwarding."); return false; }
  }
  const actions = useRef();
  const field = useRef();
  const draft = useRef(view.draft);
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
  const send = async (text,quoted) => {
    const original = draft.current;
    const ok = await runtime.send({type:"text",text,reply:quoted?._id});
    if (ok && draft.current === original && original.trim() === text) changed("");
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
  return <>
    <header className="safe-t page-gutter flex min-h-14 items-center gap-1 border-b border-fog-200 bg-white dark:border-white/10 dark:bg-coal-header">
      {button(selection ? "Close selection" : search !== null ? "Close search" : "Back to chats",<FiArrowLeft size={21}/>,back)}
      {selection ? <>
        <span className="min-w-0 flex-1">{selection.count}</span>
        {selection.canReply && button("Reply",<FiCornerUpLeft size={20}/>,() => actions.current?.("reply"))}
        {selection.canEdit && button("Edit message",<FiEdit2 size={19}/>,() => actions.current?.("edit"))}
        {button("Copy message",<FiCopy size={19}/>,() => actions.current?.("copy"))}
        {button("Forward message",<GoShareAndroid size={20}/>,() => actions.current?.("forward"))}
        {button("Delete message",<FiTrash2 size={20}/>,() => actions.current?.("delete"))}
      </> : search !== null ? <input type="search" autoFocus autoComplete="off" spellCheck={false}
        aria-label="Search loaded messages" placeholder="Search loaded messages" className="min-w-0 flex-1 bg-transparent p-2"
        value={search} onChange={event => setSearch(event.target.value)} /> : <>
        <div className="min-w-0 flex-1"><h2 className="truncate font-semibold"><button type="button" aria-label={entry.group ? "Group members" : "Encryption devices"} onClick={() => setMembers(!members)}>{entry.displayName}</button></h2>
          <EncryptionStatus room={entry} view={view} compact />
        </div>
        {button("Search messages",<FiSearch size={20}/>,() => setSearch(""))}
      </>}
    </header>
    {members && <DevicePanel runtime={runtime} entry={entry} owner={owner} view={view}/>}
    {view.warning && <p role="alert" className="p-2 text-sm">{view.warning}</p>}
    {notice && <button className="p-2 text-xs" onClick={() => setNotice("")}>{notice}</button>}
    <Messages arrivalHandler={runtime.arrivalHandler} messages={view.rows} userId={owner} user="You" isDirect={entry.isDirect} privateActions currentRoom={entry.name}
      onPrivateDownload={download} pendingTransfers={transfers.pending}
      privateThumbnail={row => <Thumbnail row={row} runtime={runtime} open={download}/>}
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
      hasOlder={view.older >= 0} loadingPage={view.loading} onLoadOlder={runtime.older}/>
    {preview && <PrivatePreview preview={preview} onClose={closePreview} />}
    {forward && <div role="dialog" aria-label="Forward securely" className="motion-dialog flex items-center gap-2 p-3 text-sm">
      {button("Cancel forwarding",<FiX/>,() => setForward(null))}
      <span className="flex-1">Forward to this verified chat?</span>
      <button className="p-2 font-semibold text-iris-600 dark:text-iris-300" onClick={async () => {
        setForward(null);
        for (const row of forward) if (!await forwardRow(row)) break;
      }}>Forward</button>
    </div>}
    <InputBox privateTextOnly privateEmoji privateMedia onSendMedia={sendFiles} currentRoom={entry.name} inputRef={field} clipboard={{}}
      privateDraft={view.draft} onPrivateDraft={changed} onSendMessage={send}
      replying={reply} onCancelReply={() => setReply(null)}
      editing={edit} onCancelEdit={() => setEdit(null)}
      onSubmitEdit={(row,text) => runtime.send({type:"edit",target:row._id,text})}/>
  </>;
}

export default function MlsRoom({directory,entry,onBack}) {
  const {runtime,owner} = directory;
  const view = useSyncExternalStore(runtime.subscribe,runtime.snapshot);
  useEffect(() => runtime.open(),[runtime]);
  const showConversation = view.state === "ready";
  return <section className="screen-content h-app flex min-h-0 flex-col bg-fog-50 text-ink-900 dark:bg-coal dark:text-white">
    {!showConversation && <header className="safe-t page-gutter flex min-h-14 items-center gap-3 bg-white dark:bg-coal-header">
      <button aria-label="Back to chats" onClick={onBack} className="grid h-11 w-11 place-items-center"><FiArrowLeft size={21}/></button>
      <h2 className="flex-1 truncate font-semibold">{entry.displayName}</h2>
    </header>}
    {!showConversation && <div className="px-4 py-2"><EncryptionStatus room={entry} view={view} /></div>}
    {view.error && <p className="p-2 text-center text-sm" role="alert">{view.error}
      <button className="ml-2 font-semibold" onClick={runtime.retry}>Retry</button></p>}
    {view.state === "verify" && <Verification runtime={runtime} entry={entry} code={view.code} required={view.required} warning={view.warning}/>}
    {view.state === "offline" && <p className="m-auto p-5 text-sm">Reconnect to verify these devices.</p>}
    {showConversation && <Conversation runtime={runtime} entry={entry} owner={owner} view={view} onBack={onBack}/>}
  </section>;
}
