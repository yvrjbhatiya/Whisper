import { FiLink } from "react-icons/fi";

const pattern = /https?:\/\/[^\s<>]+/gi;

export default function MessageText({ text, mine = false, preview = false, mentionMembers = [], onMention, insetText = false }) {
  const matches = [...String(text || "").matchAll(pattern)];
  const clean = (value) => value.replace(/[.,!?;:)\]}]+$/, "");
  const first = matches[0] && clean(matches[0][0]);
  let hostname = "";
  try { if (first) hostname = new URL(first).hostname; } catch { /* Invalid URL stays plain text. */ }
  let position = 0;
  const parts = [];
  const addText = (value, key) => {
    const pattern = /(^|[^a-zA-Z0-9_])@([a-zA-Z0-9_]{3,24})\b/g;
    let cursor = 0;
    for (const match of value.matchAll(pattern)) {
      const member = mentionMembers.find((item) => item.username?.toLowerCase() === match[2].toLowerCase());
      if (!member) continue;
      const start = match.index + match[1].length;
      parts.push(value.slice(cursor, start));
      parts.push(<button type="button" key={`${key}-mention-${start}`} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); const id = member.id || member._id; if (id) onMention?.(id, member); }} className={`inline font-semibold ${mine ? "text-iris-200" : "text-iris-600 dark:text-iris-300"}`}>@{match[2]}</button>);
      cursor = start + match[2].length + 1;
    }
    parts.push(value.slice(cursor));
  };
  matches.forEach((match) => {
    const value = clean(match[0]);
    const start = match.index;
    addText(text.slice(position, start), position);
    try {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol)) throw new Error("Unsupported URL");
      parts.push(<a key={start} href={url.href} target="_blank" rel="noopener noreferrer" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} className={`break-all underline underline-offset-2 ${mine ? "text-white" : "text-iris-600 dark:text-iris-300"}`}>{value}</a>);
    } catch { parts.push(value); }
    position = start + value.length;
  });
  addText(String(text || "").slice(position), position);
  return <>
    {preview && hostname && <a href={first} target="_blank" rel="noopener noreferrer" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} className={`mb-1 flex min-w-0 items-center gap-2 rounded-xl px-3 py-2 text-sm ${mine ? "bg-black/10" : "bg-fog-100 dark:bg-white/5"}`}><FiLink className="shrink-0" /><span className="min-w-0 truncate font-medium">{hostname}</span></a>}
    <span className={`whitespace-pre-wrap break-words ${insetText ? "pl-2" : ""}`}>{parts}</span>
  </>;
}
