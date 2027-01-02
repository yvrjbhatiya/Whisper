import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { FiArrowLeft, FiCheck, FiChevronRight, FiCopy, FiHash, FiLock, FiShare2 } from "react-icons/fi";
import { MdQrCodeScanner } from "react-icons/md";
import { hasVerifiedSession } from "../lib/encryptionStatus";
import DeviceQR from "./DeviceQR";

const accent = "text-iris-600 dark:text-iris-300";
const muted = "text-ink-500 dark:text-neutral-400";
const action = "flex min-h-14 w-full items-center gap-5 px-1 text-left text-base active:opacity-70";
const label = (entry,id) => {
  const [account,device] = id.split(".");
  return (entry.roster.names[account] || "Member") + (device ? " · " + device.slice(0,8) : "");
};

function Phones({ checking, active }) {
  return <div aria-hidden="true" className="relative mx-auto h-32 w-32">
    <div className={"absolute inset-0 rounded-full " + (checking ?
      "border border-dashed border-current motion-safe:animate-spin" : "bg-iris-500/15")}>
      {checking && <div className="absolute bottom-0 left-1/2 h-2 w-2 rounded-full bg-iris-500" />}
    </div>
    <svg viewBox="0 0 128 128" className="relative h-full w-full" fill="none">
      {[64,36].map((x,i) => <g key={x} transform={`translate(${x} ${24+i*17})`}>
        <rect width="33" height="61" rx="5" fill="white" stroke="#192329" strokeWidth="2"/>
        <path d="M12 56h10" stroke="#192329" strokeWidth="2" strokeLinecap="round"/>
        <rect x="12" y="14" width="17" height="8" rx="1" className={active ? "fill-iris-500" : "fill-neutral-300"}/>
        <rect x="5" y="26" width="13" height="8" rx="1" fill="#dadfe1"/>
      </g>)}
    </svg>
    {active && <span className="absolute bottom-0 right-0 grid h-11 w-11 place-items-center rounded-full bg-iris-500 text-ink-950">
      <FiLock size={24}/>
    </span>}
  </div>;
}

function DeviceCheck({ entry, runtime, view, method, onMethod, onBack, checkedAt }) {
  const proof = view.verifiedSession;
  const own = proof.device;
  const peers = view.members.filter(id => id !== own);
  const [id,select] = useState(() => peers.find(item => proof.mismatch?.[item]) ||
    peers.find(item => proof.checked?.[item] !== view.pins[item]) || peers[0]);
  const [busy,setBusy] = useState(false);
  const [result,setResult] = useState("");
  const pending = useRef(false);
  const checked = member => proof.checked?.[member] === view.pins[member];
  const mismatch = Object.keys(proof.mismatch || {}).length > 0;
  const verified = peers.every(checked) && !mismatch;
  const compare = async code => {
    if (pending.current || !code) return;
    pending.current = true;
    setBusy(true);
    try {
      const match = await runtime.compare(id,code,proof);
      setResult(match ? "Device code verified." : entry.roster.automatic ? "Codes differ. Check with your contact." : "Codes differ. Sending paused. Check the device with its owner.");
    } catch { setResult("Couldn’t check this device. Reopen verification and try again."); }
    finally { pending.current = false; setBusy(false); }
  };
  if (method) return <div className="space-y-4 px-5 py-6">
    <h3 className="text-center text-lg font-semibold">{method === "qr" ? "Scan a QR code" : "Compare device codes"}</h3>
    <label className="block text-sm">Verify this device
      <select className="mt-1 h-12 w-full rounded-xl border border-current/20 bg-white px-3 dark:bg-coal-raised"
        disabled={busy} value={id} onChange={event => { select(event.target.value); setResult(""); }}>
        {peers.map(member => <option key={member} value={member}>{label(entry,member)}{checked(member) ? " · Verified" : ""}</option>)}
      </select>
    </label>
    {method === "qr" ? <DeviceQR key={id} entry={entry} own={own} pin={view.pins[own]} peer={id}
      compare={compare} busy={busy}/> : <>
      <p className="text-sm">Show your public code to {label(entry,id)} in person or share it over a trusted channel.</p>
      <p className={muted + " text-xs"}>Your device code</p>
      <code className="block select-text break-all rounded-xl bg-current/5 p-3 text-sm" dir="ltr">{view.pins[own]}</code>
      <form key={id} className="space-y-3" onSubmit={event => {
        event.preventDefault();
        compare(event.currentTarget.elements.code.value.trim());
      }}>
        <label className="block text-sm">Enter their public device code
          <textarea required name="code" autoComplete="off" autoCapitalize="none" spellCheck={false}
            maxLength={256} dir="ltr" rows={3} className="mt-2 w-full rounded-xl border border-current/20 bg-transparent p-3 font-mono"/>
        </label>
        <button disabled={busy} className={accent + " min-h-11 font-semibold"}>Compare codes</button>
      </form>
    </>}
    <p role="status">{busy ? "Verifying…" : result || (checked(id) ? "Identity verified on this device." :
      proof.mismatch?.[id] ? (entry.roster.automatic ? "Security codes differ." : "Device codes differ. Sending is paused.") : "")}</p>
    <button type="button" onClick={onBack} className={accent + " min-h-11 font-medium"}>Back to verification</button>
  </div>;
  return <>
    <section className="space-y-5 px-5 py-9 text-center" role="status">
      <Phones active={!mismatch}/>
      <h3 className="mx-auto max-w-xs text-xl font-medium leading-relaxed">
        {mismatch ? (entry.roster.automatic ? "Security codes differ." : "Device codes differ. Sending is paused.") : verified ? "Device identities verified" :
          proof.changed ? "Devices or members changed" : "End-to-end encryption is active"}
      </h3>
      {!mismatch && checkedAt && <p className={muted + " text-sm"}>
        Keys checked on this device · <time dateTime={checkedAt.toISOString()}>
          {checkedAt.toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"})}
        </time>
      </p>}
      <p className={"text-sm " + muted}>{mismatch ? "Compare the codes with your contact in person." :
        verified ? "All other device codes match your checks." :
        proof.changed ? "Check the new device codes with their owners before sharing sensitive information." :
        "Encryption starts automatically. For extra assurance, you can compare codes with the other person."}</p>
      {!view.online && <p className={"text-xs " + muted}>Offline · Showing saved device information</p>}
    </section>
    <section className="border-y border-current/10 px-5 py-6">
      <h3 className={muted + " mb-2 text-sm"}>Ways to verify encryption</h3>
      <button className={action} onClick={() => onMethod("qr")}><MdQrCodeScanner size={22} className={muted}/>Scan a QR code</button>
      <button className={action} onClick={() => onMethod("code")}><FiHash size={21} className={muted}/>Compare device codes</button>
      {peers.length > 1 && peers.map(member => <p key={member} className={muted + " py-1 text-xs"}>
        {label(entry,member)} · {checked(member) ? "Verified" : proof.mismatch?.[member] ? "Mismatch" : "Unchecked"}
      </p>)}
    </section>
  </>;
}

function RoomCheck({ entry, runtime, method, onMethod, onBack }) {
  const view = useSyncExternalStore(runtime.subscribe,runtime.snapshot);
  const [check,setCheck] = useState(null);
  const state = check?.runtime === runtime ? check.state : "checking";
  const [shared,setShared] = useState("");
  useEffect(() => {
    let current = true;
    runtime.inspectIdentity().then(ok => {
      if (current) setCheck({runtime,state:ok ? "checked" : "missing",
        epoch:runtime.snapshot().verifiedSession?.epoch,time:new Date()});
    }).catch(() => { if (current) setCheck({runtime,state:"error"}); });
    return () => { current = false; };
  },[runtime]);
  const proof = view.verifiedSession;
  const ready = state === "checked" && !view.verificationFailed && !proof?.rotating &&
    ["ready","opening"].includes(view.state) && hasVerifiedSession(entry,view);
  const share = async () => {
    const text = view.pins[proof.device];
    try {
      if (navigator.share) await navigator.share({title:"Whisper public device code",text});
      else { await navigator.clipboard.writeText(text); setShared("Your public device code was copied."); }
    } catch (error) {
      if (error.name !== "AbortError") setShared("Couldn’t share. Select your code under Compare device codes.");
    }
  };
  return <>
    <Header title={entry.isDirect ? "You, " + entry.displayName : entry.displayName} onBack={onBack}>
      {ready && <button onClick={share} className="grid h-11 w-11 place-items-center" aria-label={navigator.share ? "Share your public device code" : "Copy your public device code"}>
        {navigator.share ? <FiShare2 size={20}/> : shared.startsWith("Your") ? <FiCheck size={20}/> : <FiCopy size={20}/>}
      </button>}
    </Header>
    <div className="safe-b min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="mx-auto max-w-lg">
        {ready && shared && <p role="status" className="px-4 pt-3 text-center text-sm">{shared}</p>}
        {ready ? <DeviceCheck key={proof.epoch} checkedAt={check.epoch === proof.epoch ? check.time : null}
          {...{entry,runtime,view,method,onMethod,onBack}}/> :
          <section className="space-y-6 px-6 py-10 text-center" role="status">
            <Phones checking={state === "checking"}/>
            <p>{state === "checking" ? "Verifying…" : state === "missing" ?
              "Open this chat to finish setting up encryption on this device." :
              "Couldn’t verify this session. Check the chat for device changes and try again."}</p>
          </section>}
        {!method && <details className="px-6 py-8 text-sm leading-relaxed">
          <summary className={accent + " cursor-pointer list-none text-center font-semibold"}>Learn how this works</summary>
          <p className="mt-4">Whisper checks this chat’s saved encryption keys on your device. To confirm who owns a device, scan its code in person or compare public codes over a trusted channel. Each phone has its own code. Check both ways.</p>
          <p className="mt-2">Signing in or changing your password cannot restore lost encryption keys. Older messages sent before encryption was enabled may be readable by the server.</p>
        </details>}
      </div>
    </div>
  </>;
}

function Header({ title, onBack, children }) {
  return <header className="safe-t flex min-h-[calc(60px+var(--safe-top))] shrink-0 items-center gap-1 border-b border-current/10 px-2 dark:bg-coal-header">
    <button onClick={onBack} aria-label="Back" className="grid h-11 w-11 place-items-center"><FiArrowLeft size={22}/></button>
    <div className="min-w-0 flex-1"><h2 className="font-medium">Verify encryption</h2><p className="truncate text-xs">{title}</p></div>
    {children}
  </header>;
}

export default function VerifyEncryption({ chat, entries, directory, contactName, onClose }) {
  const dialog = useRef(null);
  const [room,setRoom] = useState(null);
  const [method,setMethod] = useState("");
  const selected = entries?.find(item => item.name === room);
  const current = chat || (selected && {entry:selected,runtime:directory.runtime.room(room)});
  const back = useCallback(() => {
    if (method) setMethod("");
    else if (room && !chat) setRoom(null);
    else onClose();
  },[method,room,chat,onClose]);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  },[]);
  useEffect(() => {
    window.__whisperCloseEncryption = back;
    return () => { if (window.__whisperCloseEncryption === back) delete window.__whisperCloseEncryption; };
  },[back]);
  return createPortal(<dialog ref={dialog} aria-label="Verify encryption" onCancel={event => {event.preventDefault();back();}}
    className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none bg-white p-0 text-ink-900 dark:bg-coal dark:text-neutral-100">
    <div className="h-app flex flex-col">
      {current ? <RoomCheck key={current.entry.name + current.entry.session} {...current} method={method} onMethod={setMethod} onBack={back}/> : contactName ? <>
        <Header title={"You, " + contactName} onBack={back}/>
        <section className="mx-auto max-w-lg space-y-6 px-6 py-10 text-center" role="status">
          <Phones />
          <p>There’s no encrypted session to verify for this chat.</p>
          <p className={muted}>Device codes will appear here once encryption is set up. Older messages stay unchanged.</p>
        </section>
      </> : <>
        <Header title="Choose a chat" onBack={back}/>
        <div className="safe-b mx-auto w-full max-w-lg overflow-y-auto px-5">
          {entries.map(entry => <button key={entry.name} onClick={() => setRoom(entry.name)} className={action}>
            <FiLock className={muted}/><span className="min-w-0 flex-1 truncate">{entry.displayName}</span><FiChevronRight/>
          </button>)}
        </div>
      </>}
    </div>
  </dialog>,document.body);
}
