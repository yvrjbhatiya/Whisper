import { API_URL } from "./config";
import { currentSessionToken, isFirebaseToken, reportUnauthorized, sessionIsInvalid } from "./sessionToken";

// Every failed request becomes an ApiError whose `message` is safe to show the user as-is.
export class ApiError extends Error {
  constructor(message, { status = 0, code = "unknown" } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status; // HTTP status, or 0 when we never got a response
    this.code = code; // "network" | "offline" | "timeout" | "http"
  }
}

// For media responses, apply the same refresh and single retry as JSON requests.
export async function authenticatedFetch(url, { token, signal } = {}) {
  let activeToken = token;
  try {
    activeToken = await currentSessionToken(token);
    if (!activeToken) { reportUnauthorized(token); throw new ApiError("Your session has expired. Please sign in again.", { status: 401 }); }
    const request = (bearer) => fetch(url, { signal, headers: { Authorization: `Bearer ${bearer}` } });
    let response = await request(activeToken);
    if (response.status === 401 && isFirebaseToken(activeToken)) {
      const refreshed = await currentSessionToken(activeToken, true);
      if (refreshed) { activeToken = refreshed; response = await request(activeToken); }
    }
    if (response.status === 401) reportUnauthorized(activeToken, token);
    return response;
  } catch (error) {
    if (sessionIsInvalid(error)) reportUnauthorized(activeToken, token);
    throw error;
  }
}

// Render's free tier can take a while to wake up, so be generous.
const TIMEOUT_MS = 30000;

const messageForStatus = (status) => {
  if (status === 400) return "That request wasn't valid. Please check it and try again.";
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You don't have permission to do that.";
  if (status === 404) return "We couldn't find that.";
  if (status === 409) return "That conflicts with something that already exists.";
  if (status === 413) return "That is too large to send.";
  if (status === 429) return "Too many attempts. Please wait a moment and try again.";
  if (status >= 500) return "Something went wrong on our side. Please try again in a moment.";
  return "Something went wrong. Please try again.";
};

/**
 * Small fetch wrapper used by the whole app.
 *  - sends/parses JSON
 *  - prefers the server's own error message, falls back to a friendly one
 *  - handles offline, network failure and timeout
 *  - on 401 for a signed-in request, tells the app the session expired
 */
export async function apiFetch(path, { method = "GET", token, body, timeout = TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    let response;
    let activeToken = token;
    try {
      if (token && isFirebaseToken(token)) {
        activeToken = await currentSessionToken(token);
        if (!activeToken) { reportUnauthorized(token); throw new ApiError("Your session has expired. Please sign in again.", { status: 401, code: "http" }); }
      }
      const request = (bearer) => fetch(`${API_URL}${path}`, {
        method,
        signal: controller.signal,
        headers: {
          ...(body !== undefined && { "Content-Type": "application/json" }),
          ...(bearer && { Authorization: `Bearer ${bearer}` }),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      response = await request(activeToken);
      if (response.status === 401 && isFirebaseToken(activeToken)) {
        const refreshed = await currentSessionToken(activeToken, true);
        if (refreshed) { activeToken = refreshed; response = await request(activeToken); }
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (sessionIsInvalid(error)) {
        reportUnauthorized(token);
        throw new ApiError("Your session has expired. Please sign in again.", { status: 401, code: "http" });
      }
      if (error.name === "AbortError") {
        throw new ApiError("The server is taking too long to respond. It may be waking up — please try again in a few seconds.", { code: "timeout" });
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        throw new ApiError("You're offline. Check your internet connection and try again.", { code: "offline" });
      }
      throw new ApiError("Can't reach the server. Please check your connection and try again.", { code: "network" });
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      /* empty or non-JSON body */
    }

    if (!response.ok) {
      if (response.status === 401 && token) reportUnauthorized(activeToken, token);
      throw new ApiError(data?.error || messageForStatus(response.status), { status: response.status, code: "http" });
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}
