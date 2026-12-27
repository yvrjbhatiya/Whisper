import { apiFetch, apiRead } from "./api";

export function loadMessageHistory(room, token, params = { limit: 40 }, revision, signal) {
  const path = `/api/messages/getMessages/${encodeURIComponent(room)}?${new URLSearchParams(params)}`;
  return signal ? apiFetch(path, { token, signal }) : apiRead(path, token, revision);
}
