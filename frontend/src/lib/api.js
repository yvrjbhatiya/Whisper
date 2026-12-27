import { API_URL } from "./config";
import { currentSessionToken, isFirebaseToken, reportUnauthorized, sessionIsInvalid } from "./sessionToken";

const reads = new Map();

export function apiRead(path, token, revision) {
  const key = JSON.stringify([token, path, revision]);
  if (!reads.has(key)) {
    reads.set(key, apiFetch(path, { token }).finally(() => reads.delete(key)));
  }
  return reads.get(key);
}

export class ApiError extends Error {
  constructor(message, { status = 0, code = "unknown", retryAfterMs = 0 } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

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

const TIMEOUT_MS = 30000;

const messageForStatus = (status) => {
  if (status === 400) return "Invalid request. Check and try again.";
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 403) return "You don't have permission to do that.";
  if (status === 404) return "We couldn't find that.";
  if (status === 409) return "That conflicts with something that already exists.";
  if (status === 413) return "That is too large to send.";
  if (status === 429) return "Too many attempts. Please wait a moment and try again.";
  if (status >= 500) return "Server error. Please try again.";
  return "Something went wrong. Please try again.";
};

function uploadRequest(url, method, bearer, body, signal, report) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    if (signal.aborted) return reject(new DOMException("Upload cancelled", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    request.open(method, url);
    request.setRequestHeader("Content-Type", "application/octet-stream");
    if (bearer) request.setRequestHeader("Authorization", `Bearer ${bearer}`);
    request.upload.onprogress = (event) => { if (event.lengthComputable) report(event.loaded, event.total); };
    request.onload = () => {
      if (!request.status) { reject(new Error("Upload failed")); return; }
      const body = [204, 205, 304].includes(request.status) ? null : request.responseText;
      resolve(new Response(body, {
        status: request.status, headers: { "Retry-After": request.getResponseHeader("Retry-After") || "" },
      }));
    };
    request.onerror = () => reject(new Error("Upload failed"));
    request.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    request.onloadend = () => signal.removeEventListener("abort", abort);
    request.send(body);
  });
}

export async function apiFetch(path, { method = "GET", token, body, timeout = TIMEOUT_MS, signal, uploadProgress } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });

  try {
    let response;
    let activeToken = token;
    try {
      if (token && isFirebaseToken(token)) {
        activeToken = await currentSessionToken(token);
        if (!activeToken) { reportUnauthorized(token); throw new ApiError("Your session has expired. Please sign in again.", { status: 401, code: "http" }); }
      }
      const request = (bearer) => uploadProgress
        ? uploadRequest(`${API_URL}${path}`, method, bearer, body, controller.signal, uploadProgress)
        : fetch(`${API_URL}${path}`, {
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
        throw new ApiError("Server is taking too long. Try again shortly.", { code: "timeout" });
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        throw new ApiError("You're offline. Check your connection.", { code: "offline" });
      }
      throw new ApiError("Can't reach the server. Check your connection.", { code: "network" });
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      /* empty */
    }

    if (!response.ok) {
      if (response.status === 401 && token) reportUnauthorized(activeToken, token);
      const retryAfter = response.headers.get("Retry-After");
      const delay = retryAfter ? (/^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now()) : 0;
      const retryAfterMs = Number.isFinite(delay) ? Math.max(0, Math.min(delay, 300000)) : 0;
      throw new ApiError(data?.error || messageForStatus(response.status), { status: response.status, code: "http", retryAfterMs });
    }
    return data;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
