import { toast, ToastContainer, cssTransition } from "react-toastify";
import {
  FiCheck,
  FiAlertOctagon,
  FiAlertTriangle,
  FiInfo,
  FiWifiOff,
  FiClock,
  FiLock,
  FiMessageCircle,
  FiServer,
  FiSlash,
  FiX,
} from "react-icons/fi";

/*
 * One place for every toast in the app.
 *
 *   notify.success("Saved.")                                  one-liner
 *   notify.error("Wrong password.", { title: "Sign in failed" })
 *   notify.fail(error, "Couldn't load rooms.")                turns ANY error (ApiError, network,
 *                                                             timeout, HTTP status…) into a clear toast
 *   notify.fail(error, "…", { action: { label: "Retry", onClick } })
 *   const id = notify.loading("Uploading…");  …  notify.dismiss(id);
 *
 * Options: title, icon, action, toastId, autoClose (ms, or false to keep it until dismissed).
 * The same toastId never stacks twice – showing it again refreshes the existing toast.
 */

const ICONS = {
  success: FiCheck,
  error: FiAlertOctagon,
  warning: FiAlertTriangle,
  info: FiInfo,
  // optional named icons: notify.info("…", { icon: "offline" })
  offline: FiWifiOff,
  slow: FiClock,
  server: FiServer,
  lock: FiLock,
  blocked: FiSlash,
  message: FiMessageCircle,
};

// Errors and warnings stay long enough to be read; confirmations don't linger.
const DURATION = { success: 3200, info: 4500, warning: 6500, error: 7000 };

const transition = cssTransition({ enter: "wt-enter", exit: "wt-exit" });

function ToastBody({ closeToast, variant, title, message, icon, action }) {
  const Glyph = typeof icon === "string" ? ICONS[icon] : icon || ICONS[variant];
  const loading = variant === "loading";

  return (
    <div className="wt-row">
      <span className="wt-icon" aria-hidden="true">
        {loading ? <span className="wt-spinner" /> : Glyph && <Glyph size={17} strokeWidth={2.6} />}
      </span>

      <div className="wt-text">
        {title ? (
          <>
            <p className="wt-title">{title}</p>
            {message && <p className="wt-message">{message}</p>}
          </>
        ) : (
          <p className="wt-title wt-title--solo">{message}</p>
        )}

        {action && (
          <button
            type="button"
            className="wt-action"
            onClick={() => {
              closeToast?.();
              action.onClick?.();
            }}
          >
            {action.label}
          </button>
        )}
      </div>

      <div className="wt-trailing">
        {!loading && closeToast && (
          <button type="button" className="wt-close" aria-label="Dismiss notification" onClick={closeToast}>
            <FiX size={15} strokeWidth={2.2} />
          </button>
        )}
      </div>
    </div>
  );
}

function show(variant, message, options = {}) {
  const { title, icon, action, toastId, autoClose, ...rest } = options;
  const id = toastId ?? `${variant}|${title || ""}|${message}`;
  const loading = variant === "loading";

  const config = {
    type: loading ? "default" : variant,
    isLoading: loading,
    autoClose: loading ? false : autoClose ?? DURATION[variant],
    role: variant === "error" || variant === "warning" ? "alert" : "status",
    ...rest,
  };
  const content = <ToastBody variant={variant} title={title} message={message} icon={icon} action={action} />;

  // Already on screen? Refresh it (and restart its timer) instead of stacking a duplicate.
  if (toast.isActive(id)) {
    toast.update(id, { ...config, render: content });
  } else {
    toast(content, { ...config, toastId: id });
  }
  return id;
}

/* ---------- error → human message ---------- */

const TITLE_BY_STATUS = {
  400: "Invalid request",
  401: "Sign-in required",
  403: "Not allowed",
  404: "Not found",
  409: "Already taken",
  413: "File too large",
  429: "Slow down a little",
};

/** Errors worth offering a "Retry" button for. */
export const isRetryable = (error) =>
  ["network", "offline", "timeout"].includes(error?.code) || error?.status >= 500;

function describe(error, fallback) {
  if (typeof error === "string") return { message: error };

  switch (error?.code) {
    case "offline":
      return { title: "You're offline", message: "Check your internet connection and try again.", icon: "offline" };
    case "timeout":
      return {
        title: "Server is taking too long",
        message: "It may be waking up. Give it a few seconds and try again.",
        icon: "slow",
      };
    case "network":
      return { title: "Can't reach the server", message: "Check your connection and try again.", icon: "server" };
  }

  const status = error?.status;
  if (status >= 500) {
    return { title: "Server error", message: error.message || fallback, icon: "server" };
  }
  if (status) {
    return {
      title: TITLE_BY_STATUS[status] || "Something went wrong",
      message: error.message || fallback,
      icon: status === 401 || status === 403 ? "lock" : undefined,
    };
  }
  return { title: "Something went wrong", message: error?.message || fallback };
}

export const notify = {
  success: (message, options) => show("success", message, options),
  info: (message, options) => show("info", message, options),
  warning: (message, options) => show("warning", message, options),
  error: (message, options) => show("error", message, options),

  /** Any thrown value → the right toast. `fallback` is used when the error has no message of its own. */
  fail(error, fallback = "Something went wrong. Please try again.", options = {}) {
    const info = describe(error, fallback);
    const { title, ...rest } = options;
    return show("error", info.message || fallback, {
      title: title ?? info.title,
      icon: info.icon,
      ...rest,
    });
  },

  /** Spinner toast for work in progress. Returns an id – pass it to notify.dismiss when done. */
  loading: (message, options) => show("loading", message, options),

  /** Incoming direct message. */
  message: (from, options) =>
    show("info", `From ${from}`, { title: "New message", icon: "message", autoClose: 3500, ...options }),

  dismiss: (id) => toast.dismiss(id),
};

/** Mounted once in App.jsx. */
export function Toaster() {
  return (
    <ToastContainer
      position="top-center"
      theme="light"
      limit={3}
      newestOnTop
      autoClose={DURATION.info}
      pauseOnHover
      pauseOnFocusLoss={false}
      closeOnClick={false}
      draggable
      draggableDirection="x"
      draggablePercent={35}
      icon={false}
      closeButton={false}
      transition={transition}
      toastClassName="whisper-toast"
    />
  );
}
