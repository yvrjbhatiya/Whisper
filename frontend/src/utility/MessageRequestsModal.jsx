
import { useState } from "react";
import {
  FiRefreshCw,
  FiX,
  FiClock,
  FiInbox,
  FiSend,
} from "react-icons/fi";

import Modal from "./Modal";
import Avatar from "./Avatar";

export default function MessageRequestsModal({
  requests = [],
  loading,
  error,
  busy,
  onRetry,
  onAction,
  onClose,
  initialTab = "received",
}) {
  const [activeTab, setActiveTab] = useState(initialTab);

  const incoming = requests.filter(
    (request) => request.direction === "incoming"
  );

  const outgoing = requests.filter(
    (request) => request.direction === "outgoing"
  );

  const visibleRequests =
    activeTab === "received" ? incoming : outgoing;

  const tabs = [
    {
      id: "received",
      label: "Received",
      count: incoming.length,
    },
    {
      id: "sent",
      label: "Sent",
      count: outgoing.length,
    },
  ];

  // Request Row
  const renderRequest = (request) => {
    const isIncoming = request.direction === "incoming";
    const isBusy = busy === request.name;

    return (
      <li
        key={request.name}
        className="
          flex flex-wrap items-center
          gap-2.5 px-1 py-3
          sm:flex-nowrap sm:gap-3
        "
      >
        {/* Avatar */}
        <div
          className="
            flex h-11 w-11 shrink-0
            items-center justify-center
            overflow-hidden rounded-xl
            bg-fog-100 dark:bg-white/5
            sm:h-12 sm:w-12
          "
        >
          <Avatar
            name={request.peer.username}
            avatar={request.peer.avatar}
            size={48}
            className="!h-full !w-full !rounded-xl"
          />
        </div>

        {/* User Information */}
        <div className="min-w-0 flex-1 space-y-0.5">
          <p
            className="
              truncate text-sm font-semibold
              leading-tight
              text-ink-900 dark:text-white
            "
          >
            {request.peer.displayName ||
              request.peer.username}
          </p>

          <p
            className="
              truncate text-xs
              text-ink-500 dark:text-neutral-400
            "
          >
            @{request.peer.username}
          </p>

          {/* Pending Status */}
          {!isIncoming && (
            <div
              className="
                flex items-center gap-1 pt-0.5
                text-[11px] text-ink-400
                dark:text-neutral-500
              "
            >
              <FiClock size={11} />
              <span>Pending</span>
            </div>
          )}
        </div>

        {/* Request Actions */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {isIncoming ? (
            <>
              {/* Decline */}
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() =>
                  onAction(request, "decline")
                }
                aria-label="Decline request"
                title="Decline request"
                className="
                  grid h-9 w-9 place-items-center
                  rounded-lg
                  bg-fog-100 text-ink-500
                  transition
                  hover:bg-fog-200 hover:text-ink-900
                  active:scale-95
                  disabled:cursor-not-allowed
                  disabled:opacity-50
                  dark:bg-white/5
                  dark:text-neutral-400
                  dark:hover:bg-white/10
                  dark:hover:text-white
                  sm:h-10 sm:w-10
                "
              >
                <FiX size={17} />
              </button>

              {/* Accept */}
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() =>
                  onAction(request, "accept")
                }
                className="
                  inline-flex h-9 min-w-[64px]
                  items-center justify-center gap-1.5
                  rounded-lg bg-iris-600
                  px-3 text-xs font-semibold text-white
                  transition hover:bg-iris-500
                  active:scale-95
                  disabled:cursor-not-allowed
                  disabled:opacity-50
                  sm:h-10 sm:px-4 sm:text-sm
                "
              >
                {isBusy ? (
                  <FiRefreshCw
                    size={14}
                    className="animate-spin"
                  />
                ) : (
                  "Accept"
                )}
              </button>
            </>
          ) : (
            /* Cancel Sent Request */
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() =>
                onAction(request, "cancel")
              }
              className="
                inline-flex h-9 min-w-[64px]
                items-center justify-center
                rounded-lg
                border border-fog-200
                px-3 text-xs font-semibold
                text-ink-600 transition
                hover:bg-fog-100
                active:scale-95
                disabled:cursor-not-allowed
                disabled:opacity-50
                dark:border-white/10
                dark:text-neutral-300
                dark:hover:bg-white/5
                sm:h-10 sm:px-4 sm:text-sm
              "
            >
              {isBusy ? (
                <FiRefreshCw
                  size={14}
                  className="animate-spin"
                />
              ) : (
                "Cancel"
              )}
            </button>
          )}
        </div>
      </li>
    );
  };

  return (
    <Modal
      title="Message requests"
      onClose={onClose}
    >
      <div className="space-y-4">

        {/* Tabs + Refresh */}
        <div className="flex items-center gap-2">

          {/* Received / Sent Tabs */}
          <div
            role="tablist"
            aria-label="Message request type"
            className="
              grid min-w-0 flex-1 grid-cols-2
              gap-1 rounded-xl
              bg-fog-100 p-1
              dark:bg-white/5
            "
          >
            {tabs.map((tab) => {
              const selected = activeTab === tab.id;

              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="message-requests-panel"
                  onClick={() => setActiveTab(tab.id)}
                  className={`
                    flex min-h-9 min-w-0
                    items-center justify-center
                    gap-1.5 rounded-lg px-2 py-2
                    text-xs font-semibold
                    transition-all duration-200
                    sm:gap-2 sm:text-sm
                    ${
                      selected
                        ? `
                          bg-white text-iris-600
                          dark:bg-white/10
                          dark:text-iris-300
                        `
                        : `
                          text-ink-500
                          hover:text-ink-900
                          dark:text-neutral-400
                          dark:hover:text-white
                        `
                    }
                  `}
                >
                  <span className="truncate">
                    {tab.label}
                  </span>

                  {/* Request Count */}
                  <span
                    className={`
                      inline-flex min-w-5
                      items-center justify-center
                      rounded-full px-1.5 py-0.5
                      text-[10px] font-bold
                      ${
                        selected
                          ? `
                            bg-iris-500/10
                            text-iris-600
                            dark:bg-iris-400/15
                            dark:text-iris-300
                          `
                          : `
                            bg-fog-200 text-ink-500
                            dark:bg-white/10
                            dark:text-neutral-400
                          `
                      }
                    `}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Refresh Button */}
          <button
            type="button"
            onClick={onRetry}
            disabled={loading}
            aria-label="Refresh requests"
            title="Refresh requests"
            className="
              grid h-11 w-11 shrink-0
              place-items-center rounded-xl
              border border-fog-200
              text-ink-500 transition
              hover:bg-fog-100
              hover:text-iris-600
              active:scale-95
              disabled:cursor-not-allowed
              disabled:opacity-50
              dark:border-white/10
              dark:text-neutral-400
              dark:hover:bg-white/5
              dark:hover:text-iris-300
            "
          >
            <FiRefreshCw
              size={17}
              className={loading ? "animate-spin" : ""}
            />
          </button>
        </div>

        {/* Error Message */}
        {error && !loading && (
          <div
            role="alert"
            className="
              rounded-xl bg-fog-100
              px-3 py-2.5
              text-xs leading-relaxed
              text-ink-600
              dark:bg-white/5
              dark:text-neutral-300
            "
          >
            Couldn't refresh requests. Please try again.

            {requests.length > 0 && (
              <span>
                {" "}Showing the last loaded requests.
              </span>
            )}
          </div>
        )}

        {/* Request List */}
        <div
          id="message-requests-panel"
          role="tabpanel"
          aria-label={
            activeTab === "received"
              ? "Received requests"
              : "Sent requests"
          }
          className="
            scroll-thin
            max-h-[50dvh]
            min-h-[120px]
            overflow-y-auto
            overscroll-contain
          "
        >
          {loading && !requests.length ? (
            /* Loading State */
            <div
              role="status"
              className="
                flex min-h-44 flex-col
                items-center justify-center
                gap-3 py-6
              "
            >
              <div
                className="
                  h-7 w-7 animate-spin
                  rounded-full border-[3px]
                  border-fog-200 border-t-iris-600
                  dark:border-white/10
                  dark:border-t-iris-400
                "
              />

              <p
                className="
                  text-xs text-ink-500
                  dark:text-neutral-400
                "
              >
                Loading requests...
              </p>
            </div>
          ) : visibleRequests.length > 0 ? (
            /* Requests */
            <ul
              className="
                divide-y divide-fog-200
                dark:divide-white/[0.07]
              "
            >
              {visibleRequests.map(renderRequest)}
            </ul>
          ) : (
            /* Empty State */
            <div
              className="
                flex min-h-44 flex-col
                items-center justify-center
                gap-3 px-4 py-6 text-center
              "
            >
              <div
                className="
                  grid h-14 w-14 place-items-center
                  rounded-2xl bg-fog-100
                  text-iris-500
                  dark:bg-white/5
                  dark:text-iris-300
                "
              >
                {activeTab === "received" ? (
                  <FiInbox size={24} />
                ) : (
                  <FiSend size={24} />
                )}
              </div>

              <div className="space-y-1">
                <h3
                  className="
                    text-sm font-semibold
                    text-ink-900 dark:text-white
                  "
                >
                  {error
                    ? "Requests unavailable"
                    : activeTab === "received"
                      ? "No received requests"
                      : "No sent requests"}
                </h3>

                <p
                  className="
                    max-w-[240px] text-xs
                    leading-relaxed text-ink-500
                    dark:text-neutral-400
                  "
                >
                  {error
                    ? "Refresh to try loading your requests again."
                    : activeTab === "received"
                      ? "New message requests will appear here."
                      : "Your pending message requests will appear here."}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
