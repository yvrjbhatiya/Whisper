import { useEffect } from "react";
import { createPortal } from "react-dom";
import SheetPanel from "./SheetPanel";
import { useIsPresent } from "framer-motion";
import { FiX } from "react-icons/fi";

function Modal({
  title,
  subtitle,
  onClose,
  children,
  icon: Icon,
  hideHeader = false,
  hideCloseButton = false,
}) {
  const present = useIsPresent();

  useEffect(() => {
    if (!present) return undefined;

    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };

    window.addEventListener("keydown", onKey);

    return () =>
      window.removeEventListener("keydown", onKey);
  }, [onClose, present]);

  return createPortal(
    <div inert={present ? undefined : ""} className="sheet-host fixed inset-0 z-[100] flex h-[100dvh] w-full items-end justify-center sm:items-center sm:p-4">

      {/* Full-screen backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 bg-black/45"
      />

      {/* Animated modal */}
      <SheetPanel onClose={onClose}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="scroll-thin relative z-10 max-h-[85dvh] w-full min-w-0 max-w-md overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-4 text-ink-900 outline-none dark:bg-coal-raised dark:text-white sm:rounded-2xl"
        style={{
          paddingBottom:
            "max(16px, env(safe-area-inset-bottom))",
        }}
      >
        {/* Header */}
        {!hideHeader ? (
          <div className="mb-3 flex items-center justify-between gap-3">
            {Icon && (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-iris-500/10 text-iris-600 dark:text-iris-300">
                <Icon size={20} />
              </span>
            )}

            <div className="min-w-0 flex-1">
              <h2 className="text-base font-semibold">
                {title}
              </h2>

              {subtitle && (
                <p className="mt-1 text-xs leading-relaxed text-ink-500 dark:text-neutral-400">
                  {subtitle}
                </p>
              )}
            </div>

            {!hideCloseButton && (
              <button
                type="button"
                aria-label="Close"
                onClick={onClose}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors hover:bg-fog-100 dark:hover:bg-white/10"
              >
                <FiX size={19} />
              </button>
            )}
          </div>
        ) : (
          !hideCloseButton && (
            <div className="mb-3 flex justify-end">
              <button
                type="button"
                aria-label="Close"
                onClick={onClose}
                className="grid h-9 w-9 place-items-center rounded-full transition-colors hover:bg-fog-100 dark:hover:bg-white/10"
              >
                <FiX size={19} />
              </button>
            </div>
          )
        )}

        {/* Content */}
        <div className="min-w-0">
          {children}
        </div>
      </SheetPanel>
    </div>,
    document.body
  );
}

export const fieldClass =
  "w-full rounded-xl border border-fog-300 bg-fog-50 px-4 py-3 text-base outline-none transition placeholder:text-ink-600/55 focus:border-iris-500 focus:ring-2 focus:ring-iris-500/15 dark:border-white/15 dark:bg-coal dark:placeholder:text-neutral-300/55";

export const primaryBtn =
  "min-h-11 rounded-xl bg-iris-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-iris-500 disabled:opacity-50";

export const ghostBtn =
  "min-h-11 rounded-xl px-4 py-2.5 text-sm font-medium text-ink-700 transition-colors hover:bg-fog-100 dark:text-neutral-200 dark:hover:bg-white/10";

export default Modal;
