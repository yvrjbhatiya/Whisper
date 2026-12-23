import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmationContext } from "../lib/confirmation";
import ConfirmationDialog from "./ConfirmationDialog";

export default function ConfirmationProvider({ children }) {
  const [dialog, setDialog] = useState(null);
  const pending = useRef(null);
  const confirm = useCallback((options) => {
    if (pending.current) return Promise.resolve(false);
    return new Promise((resolve) => { pending.current = resolve; setDialog(options); });
  }, []);
  const finish = useCallback((answer) => {
    const resolve = pending.current;
    if (!resolve) return;
    pending.current = null;
    setDialog(null);
    resolve(answer);
  }, []);
  useEffect(() => () => { if (pending.current) { pending.current(false); pending.current = null; } }, []);
  useEffect(() => {
    if (!dialog) return undefined;
    const close = () => finish(false);
    window.__whisperCloseConfirmation = close;
    return () => { if (window.__whisperCloseConfirmation === close) delete window.__whisperCloseConfirmation; };
  }, [dialog, finish]);
  return <ConfirmationContext.Provider value={confirm}>{children}{dialog && <ConfirmationDialog title={dialog.title} confirmLabel={dialog.confirmLabel || "Confirm"} icon={dialog.icon} onConfirm={() => finish(true)} onClose={() => finish(false)}><p className="break-words">{dialog.description}</p></ConfirmationDialog>}</ConfirmationContext.Provider>;
}
