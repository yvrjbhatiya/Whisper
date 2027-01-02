import { useEffect, useRef } from "react";
import { useIsPresent } from "framer-motion";
import MotionPanel from "./MotionPanel";
import { FiLogOut, FiPaperclip, FiTrash2 } from "react-icons/fi";

export default function ConfirmationDialog({ title, children, confirmLabel, busyLabel, busy, error, icon = "clear", onConfirm, onClose }) {
  const panelRef = useRef(null);
  const present = useIsPresent();
  const cancelRef = useRef(null);
  const busyRef = useRef(busy);
  const closeRef = useRef(onClose);
  busyRef.current = busy;
  closeRef.current = onClose;
  useEffect(() => {
    if (!present) return;
    const previous = document.activeElement;
    cancelRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (!busyRef.current) closeRef.current(); }
      if (event.key !== "Tab") return;
      const buttons = [...(panelRef.current?.querySelectorAll("button:not(:disabled)") || [])];
      if (!buttons.length) { event.preventDefault(); return; }
      if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons[buttons.length - 1].focus(); }
      else if (!event.shiftKey && document.activeElement === buttons[buttons.length - 1]) { event.preventDefault(); buttons[0].focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("keydown", onKeyDown); previous?.focus?.(); };
  }, [present]);
  useEffect(() => { if (busy) panelRef.current?.focus(); }, [busy]);
  const Icon = icon === "file" ? FiPaperclip : icon === "leave" ? FiLogOut : FiTrash2;
  const fileChoice = icon === "file";
  return <MotionPanel fromScale={1} className="fixed inset-0 z-[110] flex items-end justify-center bg-ink-950/60 dialog-inset backdrop-blur-sm sm:items-center" onPointerDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="confirm-action-title" aria-describedby="confirm-action-description" className="motion-dialog max-h-full w-full max-w-sm overflow-y-auto rounded-3xl border border-fog-200 bg-white p-4 text-ink-900 shadow-2xl outline-none dark:border-white/10 dark:bg-coal-raised dark:text-white sm:p-6">
      <span className={`mb-4 grid h-12 w-12 place-items-center rounded-2xl ${fileChoice ? "bg-iris-500/10 text-iris-600 dark:text-iris-300" : "bg-red-500/10 text-red-600 dark:text-red-400"}`}><Icon size={24} /></span>
      <h2 id="confirm-action-title" className="font-display text-xl font-bold tracking-tight">{title}</h2>
      <div id="confirm-action-description" className="mt-2 text-sm leading-6 text-ink-700 dark:text-neutral-200">{children}</div>
      {error && <p role="alert" className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      <div className="mt-6 flex flex-wrap gap-2"><button ref={cancelRef} type="button" disabled={busy} onClick={onClose} className="min-h-[var(--ui-target)] flex-1 basis-[6rem] rounded-xl border border-fog-300 bg-white px-4 py-2.5 text-sm font-semibold text-ink-800 transition hover:bg-fog-100 disabled:opacity-50 dark:border-white/15 dark:bg-coal dark:text-neutral-100 dark:hover:bg-white/10">Cancel</button><button type="button" disabled={busy} onClick={onConfirm} className={`min-h-[var(--ui-target)] flex-1 basis-[6rem] rounded-xl px-4 py-2.5 text-sm font-semibold transition disabled:opacity-50 ${fileChoice ? "bg-iris-600 text-ink-950 hover:bg-iris-700" : "bg-red-600 text-white hover:bg-red-700"}`}>{busy ? busyLabel : confirmLabel}</button></div>
    </section>
  </MotionPanel>;
}
