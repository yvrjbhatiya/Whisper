import { lazy, Suspense, useState, useSyncExternalStore } from "react";
import { FiChevronRight, FiLock, FiAlertTriangle, FiUnlock } from "react-icons/fi";
import { hasVerifiedSession } from "../lib/encryptionStatus";

const Verification = lazy(() => import("./VerifyEncryption"));

export function EncryptionNotice({ chat, day }) {
  const [open,setOpen] = useState(false);
  const card = "mx-auto w-[84%] max-w-md rounded-lg px-3 py-2 text-center text-xs leading-snug shadow-sm";
  return <div className="space-y-2.5 pb-3 text-center">
    <span className="inline-block rounded-lg bg-white px-2.5 py-1 text-[0.6875rem] font-medium text-ink-500 shadow-sm dark:bg-coal-raised dark:text-neutral-400">
      {day}
    </span>
    {chat ? <button type="button" onClick={() => setOpen(true)}
      className={card + " block bg-amber-50 text-amber-900 dark:bg-coal-raised dark:text-amber-200"}>
      <FiLock aria-hidden="true" size={12} className="mr-1 inline-block align-[-1px]" />
      Messages and media are end-to-end encrypted. Only people in this chat can read or listen to them.{" "}
      <span className="font-semibold">Learn more</span>
    </button> : <p className={card + " bg-white text-ink-600 dark:bg-coal-raised dark:text-neutral-300"}>
      <FiUnlock aria-hidden="true" size={12} className="mr-1 inline-block align-[-1px]" />
      These older messages were sent before end-to-end encryption was enabled.
    </p>}
    {chat && open && <Suspense fallback={null}>
      <Verification chat={chat} onClose={() => setOpen(false)}/>
    </Suspense>}
  </div>;
}

function Row({ children, onClick, warning }) {
  const Icon = warning ? FiAlertTriangle : FiLock;
  return <button type="button" onClick={onClick}
    className="flex min-h-14 w-full items-center gap-3 py-3 text-left">
    <Icon size={18} className="shrink-0 text-ink-500 dark:text-neutral-400" />
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-medium">Encryption</span>
      <span className="mt-0.5 block text-xs leading-relaxed text-ink-500 dark:text-neutral-400">{children}</span>
    </span>
    <FiChevronRight size={16} className="shrink-0 text-ink-400" />
  </button>;
}

function ChatRow({ entry, runtime, onClick }) {
  const view = useSyncExternalStore(runtime.subscribe,runtime.snapshot);
  const proof = view.verifiedSession;
  const mismatch = Object.keys(proof?.mismatch || {}).length > 0;
  const active = !view.verificationFailed && ["ready","opening"].includes(view.state) &&
    !proof?.rotating && hasVerifiedSession(entry,view);
  return <Row onClick={onClick} warning={mismatch || view.verificationFailed}>
    {mismatch ? "Device codes differ. Tap to check." : active ?
      "Messages and media are end-to-end encrypted. Tap to verify." :
      "Tap to check encryption for this chat."}
  </Row>;
}

export default function EncryptionRow({ chat, entries, directory, fallback, settingRow: SettingRow, contactName }) {
  const [open,setOpen] = useState(false);
  const single = chat || (entries?.length === 1 && {entry:entries[0],runtime:directory.runtime.room(entries[0].name)});
  if (!single && !entries?.length && !SettingRow) return fallback;
  const show = () => setOpen(true);
  return <>
    {SettingRow ? <SettingRow icon={FiLock} label="Encryption" description="Tap to verify" onClick={show} /> :
      single ? <ChatRow {...single} onClick={show}/> :
      <Row onClick={show}>Choose a chat to verify its end-to-end encryption.</Row>}
    {open && <Suspense fallback={<p role="status" className="text-xs">Opening verification…</p>}>
      <Verification chat={single} entries={entries} directory={directory} contactName={contactName} onClose={() => setOpen(false)}/>
    </Suspense>}
  </>;
}
