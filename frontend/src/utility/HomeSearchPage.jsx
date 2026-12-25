import { useEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";
import { FiArrowLeft, FiSearch, FiX } from "react-icons/fi";
import { apiFetch } from "../lib/api";
import { chatTitle } from "../lib/chatTitle";
import { dayLabel } from "../lib/config";
import Avatar from "./Avatar";
import RoomIcon from "./RoomIcon";

function Match({ text, query }) {
  const value = String(text || "");
  const needle = query.trim().toLowerCase();
  const index = needle ? value.toLowerCase().indexOf(needle) : -1;
  return index < 0 ? value : <>{value.slice(0, index)}<mark className="rounded-sm bg-iris-500/20 text-inherit">{value.slice(index, index + needle.length)}</mark>{value.slice(index + needle.length)}</>;
}

export default function HomeSearchPage({ token, rooms, viewer, onClose, onChat, onPerson, onMessage, query: controlledQuery, onQueryChange, hideSearch = false }) {
  const [localQuery, setLocalQuery] = useState("");
  const query = controlledQuery ?? localQuery;
  const setQuery = onQueryChange ?? setLocalQuery;
  const [people, setPeople] = useState([]);
  const [messages, setMessages] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const searchSequence = useRef(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const inputRef = useRef(null);
  const term = query.trim();

  useEffect(() => {
    if (!hideSearch) {
      inputRef.current?.focus();
      if (Capacitor.getPlatform() === "android") Keyboard.show().catch(() => {});
    }
  }, [hideSearch]);

  useEffect(() => {
    const sequenceRef = searchSequence;
    const sequence = ++sequenceRef.current;
    setNextCursor(null); setLoadingMore(false);
    if (!term || !token) { setPeople([]); setMessages([]); setLoading(false); setError(""); return undefined; }
    let cancelled = false;
    setPeople([]); setMessages([]); setLoading(true); setError("");
    const timer = setTimeout(async () => {
      const [usersResult, messagesResult] = await Promise.allSettled([
        apiFetch(`/api/users/search?q=${encodeURIComponent(term)}`, { token }),
        apiFetch(`/api/messages/search?q=${encodeURIComponent(term)}`, { token }),
      ]);
      if (cancelled || sequence !== searchSequence.current) return;
      if (usersResult.status === "fulfilled") setPeople(usersResult.value.users || []);
      if (messagesResult.status === "fulfilled") { setMessages(messagesResult.value.messages || []); setNextCursor(messagesResult.value.nextCursor || null); }
      if (usersResult.status === "rejected" || messagesResult.status === "rejected") setError("Some results couldn't load. Check your connection and try again.");
      setLoading(false);
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); if (sequenceRef.current === sequence) sequenceRef.current++; };
  }, [term, token, retryCount]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const sequence = searchSequence.current;
    setLoadingMore(true);
    setError("");
    try {
      const result = await apiFetch(`/api/messages/search?q=${encodeURIComponent(term)}&before=${encodeURIComponent(nextCursor)}`, { token });
      if (sequence !== searchSequence.current) return;
      setMessages((previous) => { const ids = new Set(previous.map((message) => String(message._id))); return [...previous, ...(result.messages || []).filter((message) => !ids.has(String(message._id)))]; });
      setNextCursor(result.nextCursor || null);
    } catch { if (sequence === searchSequence.current) setError("Couldn't load more messages. Try again."); }
    finally { if (sequence === searchSequence.current) setLoadingMore(false); }
  };

  const chats = useMemo(() => {
    const needle = term.toLowerCase().replace(/^@/, "");
    if (!needle) return [];
    return rooms.filter((room) => !room.historyCleared && !room.kicked && !room.peerDeleted && `${chatTitle(room)} ${room.peerUsername || ""}`.toLowerCase().includes(needle));
  }, [rooms, term]);
  const groups = useMemo(() => {
    if (!term || !people.length) return [];
    const ids = new Set(people.map((person) => String(person.id)));
    return rooms.filter((room) => !room.isDirect && !room.kicked && (room.memberIds || []).some((id) => ids.has(String(id))));
  }, [rooms, people, term]);
  const matchedMessages = messages.filter((message) => !rooms.find((room) => room.name === message.room)?.historyCleared);
  const hasResults = chats.length || people.length || groups.length || matchedMessages.length;
  const sectionTitle = "px-1 pt-3 text-xs font-semibold uppercase tracking-wide text-ink-500 dark:text-neutral-400";
  const row = "flex w-full min-w-0 items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition hover:bg-fog-100 active:bg-fog-200 dark:hover:bg-white/5 dark:active:bg-white/10";

  return <div className={`flex min-h-0 flex-1 flex-col bg-fog-50 text-ink-900 dark:bg-coal dark:text-white ${hideSearch ? "" : "safe-t"}`}>
    {!hideSearch && <div className="page-gutter pt-3 pb-2"><div className="mx-auto flex max-w-[800px] items-center gap-1 rounded-full bg-white px-2 shadow-sm ring-1 ring-fog-200 dark:bg-coal-raised dark:ring-white/10">
      <button type="button" onClick={onClose} aria-label="Back to chats" className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-fog-100 dark:hover:bg-white/10"><FiArrowLeft size={21} /></button>
      <input ref={inputRef} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }} aria-label="Search messages and people" placeholder="Search messages and people" autoComplete="off" className="min-h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-ink-400 dark:placeholder:text-neutral-400" />
      {query ? <button type="button" onClick={() => { setQuery(""); inputRef.current?.focus(); }} aria-label="Clear search" className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-fog-100 dark:hover:bg-white/10"><FiX size={19} /></button> : <FiSearch size={19} className="mr-3 shrink-0 text-ink-400" />}
    </div></div>}
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto page-gutter pb-[calc(var(--safe-bottom)+1rem)]"><div className="mx-auto max-w-[800px] space-y-1">
      {chats.length > 0 && <section aria-label="Chats"><h2 className={sectionTitle}>Chats</h2>{chats.map((room) => <button type="button" className={row} key={room.name} onClick={() => onChat(room)}>{room.isDirect ? <Avatar avatar={room.peerAvatar} size={40} /> : <RoomIcon icon={room.icon} size={40} />}<span className="min-w-0 flex-1 truncate text-sm font-semibold"><Match text={chatTitle(room)} query={term} /></span></button>)}</section>}
      {people.length > 0 && <section aria-label="People"><h2 className={sectionTitle}>People</h2>{people.map((person) => <button type="button" className={row} key={person.id} onClick={() => onPerson(person)}><Avatar avatar={person.avatar} size={40} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold"><Match text={person.displayName || person.username} query={term} /></span><span className="block truncate text-xs text-ink-500 dark:text-neutral-400">@{person.username}</span></span></button>)}</section>}
      {groups.length > 0 && <section aria-label="Groups in common"><h2 className={sectionTitle}>Groups in common</h2>{groups.map((room) => { const matched = people.filter((person) => (room.memberIds || []).map(String).includes(String(person.id))); return <button type="button" className={row} key={room.name} onClick={() => onChat(room)}><RoomIcon icon={room.icon} size={40} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{chatTitle(room)}</span><span className="block truncate text-xs text-ink-500 dark:text-neutral-400">{matched.map((person) => person.displayName || person.username).join(", ")}</span></span></button>; })}</section>}
      {matchedMessages.length > 0 && <section aria-label="Messages"><h2 className={sectionTitle}>Messages</h2>{matchedMessages.map((message) => { const room = rooms.find((item) => item.name === message.room); return <button type="button" className={row} key={message._id} onClick={() => onMessage(message, room)}>{room?.isDirect ? <Avatar avatar={room.peerAvatar} size={40} /> : room ? <RoomIcon icon={room.icon} size={40} /> : <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-fog-200 dark:bg-white/10"><FiSearch /></span>}<span className="min-w-0 flex-1"><span className="flex min-w-0 items-center gap-2"><span className="min-w-0 flex-1 truncate text-sm font-semibold">{chatTitle(room)}</span><span className="shrink-0 text-[11px] text-ink-500 dark:text-neutral-400">{message.timestamp ? dayLabel(message.timestamp) : ""}</span></span><span className="block truncate text-xs text-ink-600 dark:text-neutral-400">{message.user === viewer.username ? "You: " : room && !room.isDirect ? `${message.user}: ` : ""}<Match text={message.text} query={term} /></span></span></button>; })}</section>}
      {nextCursor && <button type="button" onClick={loadMore} disabled={loadingMore} className="mt-2 rounded-full bg-iris-500/10 px-4 py-2 text-sm font-semibold text-iris-700 disabled:opacity-50 dark:text-iris-300">{loadingMore ? "Loading…" : "More messages"}</button>}
      {loading && <p role="status" className="px-1 pt-5 text-sm text-ink-500 dark:text-neutral-400">Searching…</p>}
      {error && <p role="alert" className="px-1 pt-4 text-sm text-red-500">{error} <button type="button" onClick={() => setRetryCount((value) => value + 1)} className="font-semibold underline">Retry</button></p>}
      {term && !loading && !error && !hasResults && <p className="px-1 pt-6 text-sm text-ink-500 dark:text-neutral-400">No results found.</p>}
    </div></div>
  </div>;
}
