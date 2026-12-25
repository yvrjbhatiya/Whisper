import { useEffect, useState } from "react";
import { FiCheck, FiCopy, FiEye, FiEyeOff } from "react-icons/fi";
import { writeText } from "../lib/useMessageClipboard";

export default function GroupIdPill({ inviteId }) {
  const [visible, setVisible] = useState(false);
  const [feedback, setFeedback] = useState("");
  const toggleLabel = visible ? "Hide group ID" : "Show group ID";

  useEffect(() => {
    const hide = () => { if (document.hidden) setVisible(false); };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);

  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(""), feedback === "copied" ? 1800 : 4000);
    return () => clearTimeout(timer);
  }, [feedback]);

  const copy = async () => {
    try {
      await writeText(inviteId);
      setFeedback("copied");
    } catch {
      setFeedback("failed");
    }
  };

  return (
    <div className="mt-4 w-full max-w-[18rem] [container-type:inline-size]">
      <div role="group" aria-label="Group ID" className="flex items-center rounded-full bg-fog-50 pl-4 pr-0.5 ring-1 ring-inset ring-fog-200 dark:bg-white/5 dark:ring-white/10">
        <div className="group-id-content flex min-w-0 flex-1 items-center gap-2">
          <span className="shrink-0 text-xs font-medium text-ink-600 dark:text-neutral-300">Group ID</span>
          <span aria-live="polite" className="min-w-0 break-all border-l border-fog-200 pl-2 font-mono text-[0.8125rem] font-semibold tracking-wide dark:border-white/15">
            {visible ? inviteId : <><span aria-hidden="true" className="text-ink-400 dark:text-neutral-400">••••••••</span><span className="sr-only">Hidden</span></>}
          </span>
        </div>
        <button type="button" aria-label={toggleLabel} title={toggleLabel} onClick={() => setVisible((value) => !value)}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-500 transition hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-iris-400 dark:text-neutral-300 dark:hover:bg-white/10">
          {visible ? <FiEyeOff size={17} /> : <FiEye size={17} />}
        </button>
        <button type="button" aria-label="Copy group ID" title="Copy group ID" onClick={copy}
          className="group grid h-11 w-11 shrink-0 place-items-center rounded-full focus-visible:ring-2 focus-visible:ring-iris-400">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-iris-500/10 text-iris-600 transition group-hover:bg-iris-500/20 group-active:scale-95 dark:bg-iris-500/15 dark:text-iris-300">
            {feedback === "copied" ? <FiCheck size={18} /> : <FiCopy size={16} />}
          </span>
        </button>
      </div>
      <span role="status" className={feedback === "failed" ? "mt-2 block text-xs text-red-600 dark:text-red-400" : "sr-only"}>
        {feedback === "copied" ? "Group ID copied" : feedback === "failed" ? "Couldn’t copy the group ID. Try again." : ""}
      </span>
    </div>
  );
}
