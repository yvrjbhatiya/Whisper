import { useEffect } from "react";
import MotionPanel from "./MotionPanel";
import { useIsPresent } from "framer-motion";
import { FiX } from "react-icons/fi";

function Modal({ title, subtitle, onClose, children, icon: Icon, hideHeader = false, hideCloseButton = false }) {
  const present = useIsPresent();
  useEffect(() => {
    if (!present) return undefined;
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, present]);

  return (
    <MotionPanel
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 dialog-inset backdrop-blur-sm sm:items-center"
      onMouseDown={(e) => !hideCloseButton && e.target === e.currentTarget && onClose()}
      onClick={(e) => hideCloseButton && e.target === e.currentTarget && onClose()}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="scroll-thin max-h-full w-full max-w-md overflow-y-auto rounded-3xl border border-white/70 bg-white p-4 text-ink-900 shadow-2xl dark:border-white/10 dark:bg-coal-raised dark:text-white sm:p-6">
        {hideHeader ? !hideCloseButton && <div className="flex justify-end"><button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-full text-ink-500 transition hover:bg-fog-100 dark:text-neutral-400 dark:hover:bg-white/10"><FiX size={20} /></button></div> : Icon ? <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-iris-500/10 text-iris-600 dark:text-iris-300"><Icon size={21} /></span>
          <div className="min-w-0 flex-1"><h2 className="font-display text-xl font-bold tracking-tight">{title}</h2>{subtitle && <p className="mt-1 text-sm text-ink-500 dark:text-neutral-400">{subtitle}</p>}</div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-500 transition hover:bg-fog-100 dark:text-neutral-400 dark:hover:bg-white/10"><FiX size={20} /></button>
        </div> : <><h2 className="font-display text-2xl font-bold tracking-tight">{title}</h2>{subtitle && <p className="mt-1 text-sm text-ink-600/70 dark:text-neutral-300/70">{subtitle}</p>}</>}
        <div className={hideHeader ? (hideCloseButton ? "" : "mt-1") : "mt-4 sm:mt-5"}>{children}</div>
      </div>
    </MotionPanel>
  );
}

export const fieldClass =
  "w-full rounded-xl border border-fog-300 bg-fog-50 px-4 py-3 text-base outline-none transition placeholder:text-ink-600/55 focus:border-iris-500 focus:ring-4 focus:ring-iris-500/15 dark:border-white/15 dark:bg-coal-raised dark:placeholder:text-neutral-300/55";

export const primaryBtn =
  "rounded-xl bg-iris-600 px-2 py-1.5 font-semibold text-ink-950 shadow-lg shadow-iris-600/25 transition hover:bg-iris-500 active:scale-[.98] disabled:opacity-50";

export const ghostBtn =
  "rounded-xl px-2 py-1.5 font-semibold text-ink-700 transition hover:bg-fog-100 dark:text-neutral-200 dark:hover:bg-white/10";

export default Modal;
