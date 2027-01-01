import { useSyncExternalStore } from "react";
import { FiAlertTriangle, FiLock, FiShield } from "react-icons/fi";
import { accountEncryption, conversationEncryption, encryptionText } from "../lib/encryptionStatus";

export function ContactEncryptionStatus({ chat }) {
  const view = useSyncExternalStore(chat.runtime.subscribe, chat.runtime.snapshot);
  return <EncryptionStatus room={chat.entry} view={view} profile />;
}

export default function EncryptionStatus({ room, view, account, compact, showLabel = true, profile = false }) {
  const state = account ? accountEncryption(account.directory, account.unavailable) : conversationEncryption(room, view, { profile });
  const verified = state === "verified";
  const Icon = verified ? FiLock : ["unavailable","verify","mismatch"].includes(state) ? FiAlertTriangle : FiShield;
  const text = account && state === "unavailable" ? "Encrypted chats are unavailable on this device. Ordinary chats are server-readable." :
    state === "legacy" ? "Legacy chat. Messages and media in this conversation are readable by the server." : encryptionText[state];

  if (compact) return <p className="flex items-center gap-1 text-xs text-ink-500 dark:text-neutral-400"
    role="status" data-encryption={state} data-mls-verified={verified ? "" : undefined} title={text}>
    <Icon className="shrink-0" aria-hidden="true"/>
    <span className="truncate">{verified ? "End-to-end encrypted" + (room.fixture ? " · MLS staging" : "") + (view.online ? "" : " · Offline") : text}</span>
  </p>;
  return <div role="status" data-encryption={state} className="flex items-start gap-2 text-xs leading-relaxed text-ink-600 dark:text-neutral-400">
    {showLabel && <Icon size={16} className={`mt-px shrink-0 ${verified ? "text-iris-600 dark:text-iris-300" : ""}`} aria-hidden="true" />}
    <p>{showLabel && <><span className="font-semibold">Message encryption</span><br /></>}
      {text}
      {verified && room.hasLegacyHistory === true && <><br />{encryptionText.legacy}</>}
    </p>
  </div>;
}
