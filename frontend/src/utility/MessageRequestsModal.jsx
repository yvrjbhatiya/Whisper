import Modal from "./Modal";
import Avatar from "./Avatar";
import { FiRefreshCw } from "react-icons/fi";

export default function MessageRequestsModal({
  requests,
  loading,
  error,
  busy,
  onRetry,
  onAction,
  onClose,
}) {
  const incoming = requests.filter(
    (request) => request.direction === "incoming",
  );
  const outgoing = requests.filter(
    (request) => request.direction === "outgoing",
  );
  const row = (request) => (
    <li
      key={request.name}
      className="rounded-xl border border-fog-200 p-3 dark:border-white/10"
    >
      <div className="flex items-center gap-3">
        <Avatar avatar={request.peer.avatar} size={40} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{request.peer.displayName}</p>
          <p className="truncate text-xs text-ink-600 dark:text-neutral-300">
            @{request.peer.username}
          </p>
        </div>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        {request.direction === "incoming" ? (
          <>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => onAction(request, "decline")}
              className="rounded-lg border border-fog-300 px-3 py-2 text-sm font-semibold disabled:opacity-50 dark:border-white/15"
            >
              Decline
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => onAction(request, "accept")}
              className="rounded-lg bg-iris-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy === request.name ? "Please wait…" : "Accept"}
            </button>
          </>
        ) : (
          <>
            <span className="mr-auto self-center text-xs text-ink-600 dark:text-neutral-300">
              Waiting for acceptance
            </span>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => onAction(request, "cancel")}
              className="rounded-lg border border-fog-300 px-3 py-2 text-sm font-semibold disabled:opacity-50 dark:border-white/15"
            >
              Cancel request
            </button>
          </>
        )}
      </div>
    </li>
  );
  return (
    <Modal
      title="Message requests"
      subtitle="New direct chats start after the recipient accepts."
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="flex justify-end">
          <button type="button" onClick={onRetry} disabled={loading} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-fog-200 px-3 text-sm font-semibold text-iris-600 transition hover:bg-fog-100 disabled:opacity-60 dark:border-white/15 dark:text-iris-300 dark:hover:bg-white/10">
            <FiRefreshCw size={16} className={loading ? "animate-spin" : ""} />
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
        {error && !loading && <p role="status" className="text-sm text-ink-600 dark:text-neutral-300">Couldn't refresh requests. Please try again.{requests.length > 0 ? " Showing the last loaded requests." : ""}</p>}
        <div className="scroll-thin max-h-[55dvh] space-y-4 overflow-y-auto">
        {loading && !requests.length ? (
          <p
            role="status"
            className="text-sm text-ink-600 dark:text-neutral-300"
          >
            Loading requests…
          </p>
        ) : !requests.length && !error ? (
          <p className="text-sm text-ink-600 dark:text-neutral-300">
            No requests yet.
          </p>
        ) : requests.length > 0 ? (
          <>
            {incoming.length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold">Received</h3>
                <ul className="space-y-2">{incoming.map(row)}</ul>
              </section>
            )}
            {outgoing.length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold">Sent</h3>
                <ul className="space-y-2">{outgoing.map(row)}</ul>
              </section>
            )}
          </>
        ) : null}
        </div>
      </div>
    </Modal>
  );
}
