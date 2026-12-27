export const API_URL =
  import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "" : "https://whisper-593j.onrender.com");

const PALETTE = ["#7dd3fc", "#e8590c", "#0e9f6e", "#d6336c", "#c28a00", "#7dd3fc", "#8b5cf6"];

export function colorFor(name = "") {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export const initials = (name = "") => name.trim().slice(0, 2).toUpperCase() || "?";

export function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
}

export function dayLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
}

export function formatLastSeen(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const label = dayLabel(ts);
  const time = formatTime(ts);
  if (label === "Today") return `last seen today at ${time}`;
  if (label === "Yesterday") return `last seen yesterday at ${time}`;
  return `last seen ${d.toLocaleDateString([], { day: "numeric", month: "short" })} at ${time}`;
}
