import { useEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";
import { FiArrowLeft, FiClock, FiSearch, FiTrash2, FiX } from "react-icons/fi";
import { apiFetch } from "../lib/api";
import { ordinaryItems } from "../lib/chatLockPolicy";
import { chatTitle } from "../lib/chatTitle";
import { dayLabel } from "../lib/config";
import Avatar from "./Avatar";
import RoomIcon from "./RoomIcon";
import { mergeHistory } from "../lib/historyWindow";
import { searchCachedMessages } from "../lib/localSearch";

function Match({ text, query }) {
  const value = String(text || "");
  const needle = query.trim().toLowerCase();
  const index = needle ? value.toLowerCase().indexOf(needle) : -1;
  return index < 0 ? value : <>{value.slice(0, index)}<mark className="rounded-sm bg-iris-500/20 text-inherit">{value.slice(index, index + needle.length)}</mark>{value.slice(index + needle.length)}</>;
}

const RECENT_SEARCHES_KEY = "whisperRecentEntitySearches";

function readRecentSearches(key) {
  try {
    const stored = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(stored) ? stored.filter((item) => item && (item.type === "person" || item.type === "group")) : [];
  } catch {
    return [];
  }
}

export default function HomeSearchPage({ token, rooms, hiddenRooms, viewer, readStorage, historyRevision, onClose, onChat, onPerson, onMessage, query: controlledQuery, onQueryChange, hideSearch = false }) {
  const recentSearchesKey = `${RECENT_SEARCHES_KEY}:${viewer?.id}`;
  const [localQuery, setLocalQuery] = useState("");
  const query = controlledQuery ?? localQuery;
  const setQuery = onQueryChange ?? setLocalQuery;
  const [people, setPeople] = useState([]);
  const [messages, setMessages] = useState([]);
  const [remoteScope, setRemoteScope] = useState(null);
  const [localResults, setLocalResults] = useState(null);
  const [recentSearches, setRecentSearches] = useState(() => readRecentSearches(recentSearchesKey));
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const searchSequence = useRef(0);
  const requestRef = useRef(null);
  const loadingMoreRef = useRef(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const inputRef = useRef(null);
  const term = query.trim();
  const roomsByName = useMemo(() => new Map(rooms.map((room) => [room.name, room])), [rooms]);
  const searchableRooms = useMemo(() => rooms.filter((room) =>
    !room.kicked && !room.peerDeleted && !hiddenRooms?.has(room.name) &&
    (!room.requestStatus || room.requestStatus === "accepted")), [rooms, hiddenRooms]);
  const searchScopes = useMemo(() => JSON.stringify(searchableRooms.filter((room) => !room.historyCleared)
    .map((room) => room.name).sort()), [searchableRooms]);

  useEffect(() => {
    if (!term || !readStorage) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    setLocalResults({ term, searchScopes, historyRevision, rows: [] });
    (async () => {
      for await (const rows of searchCachedMessages(await readStorage(), JSON.parse(searchScopes), term, { signal })) {
        if (rows.length) setLocalResults((current) => signal.aborted ? current : {
          term, searchScopes, historyRevision, rows: mergeHistory(current?.rows || [], rows),
        });
      }
    })().catch(() => {});
    return () => controller.abort();
  }, [term, readStorage, searchScopes, historyRevision]);

  const rememberSearch = (item) => {
    const identity = item.type === "person" ? String(item.id) : String(item.name);
    const next = [item, ...recentSearches.filter((entry) => !(entry.type === item.type && String(item.type === "person" ? entry.id : entry.name) === identity))].slice(0, 10);
    setRecentSearches(next);
    try { if (viewer?.id) localStorage.setItem(recentSearchesKey, JSON.stringify(next)); } catch { /* empty */ }
  };

  const clearRecentSearches = () => {
    setRecentSearches([]);
    try { localStorage.removeItem(recentSearchesKey); } catch { /* empty */ }
  };

  useEffect(() => {
    if (!hideSearch) {
      inputRef.current?.focus();
      if (Capacitor.getPlatform() === "android") Keyboard.show().catch(() => {});
    }
  }, [hideSearch]);

  useEffect(() => {
    const sequenceRef = searchSequence;
    const sequence = ++sequenceRef.current;
    const controller = new AbortController();
    requestRef.current = controller;
    loadingMoreRef.current = false;
    setRemoteScope({ term, historyRevision });
    setNextCursor(null); setLoadingMore(false);
    if (!term || !token || !navigator.onLine) { setPeople([]); setMessages([]); setLoading(false); setError(""); return () => controller.abort(); }
    let cancelled = false;
    setPeople([]); setMessages([]); setLoading(true); setError("");
    const current = () => !cancelled && sequence === searchSequence.current;
    const timer = setTimeout(() => {
      const peopleRequest = apiFetch(`/api/users/search?q=${encodeURIComponent(term)}`, { token, signal: controller.signal })
        .then((data) => { if (current()) setPeople(data.users || []); });
      const messageRequest = apiFetch(`/api/messages/search?q=${encodeURIComponent(term)}`, { token, signal: controller.signal })
        .then((data) => {
          if (!current()) return;
          setMessages(data.messages || []);
          setNextCursor(data.nextCursor || null);
        });
      void Promise.allSettled([peopleRequest, messageRequest]).then((results) => {
        if (!current()) return;
        if (results.some(({ status }) => status === "rejected")) setError("Some results couldn't load. Check your connection and try again.");
        setLoading(false);
      });
    }, 250);
    return () => { cancelled = true; controller.abort(); clearTimeout(timer); if (sequenceRef.current === sequence) sequenceRef.current++; };
  }, [term, token, retryCount, historyRevision]);

  const loadMore = async () => {
    if (!nextCursor || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    const sequence = searchSequence.current;
    setLoadingMore(true);
    setError("");
    try {
      const result = await apiFetch(`/api/messages/search?q=${encodeURIComponent(term)}&before=${encodeURIComponent(nextCursor)}`, { token, signal: requestRef.current?.signal });
      if (sequence !== searchSequence.current) return;
      setMessages((previous) => { const ids = new Set(previous.map((message) => String(message._id))); return [...previous, ...(result.messages || []).filter((message) => !ids.has(String(message._id)))]; });
      setNextCursor(result.nextCursor || null);
    } catch { if (sequence === searchSequence.current) setError("Couldn't load more messages. Try again."); }
    finally { if (sequence === searchSequence.current) { loadingMoreRef.current = false; setLoadingMore(false); } }
  };

  const chatIndex = useMemo(() => searchableRooms
    .map((room) => [room, `${chatTitle(room)} ${room.peerUsername || ""}`.toLowerCase()]), [searchableRooms]);
  const { recent, directory } = useMemo(() => {
    const remaining = new Map(searchableRooms.map(room => [room.name, room]));
    const contacts = new Map(rooms.filter(room => room.isDirect && room.peerId)
      .map(room => [String(room.peerId), room]));
    const recent = [];
    for (const item of recentSearches) {
      const room = item.type === "person" ? contacts.get(String(item.id)) : roomsByName.get(item.name);
      if (room ? remaining.delete(room.name) : item.type === "person") recent.push({item, room});
    }
    const directory = [...remaining.values()].sort((a,b) => chatTitle(a).localeCompare(chatTitle(b)));
    return {recent, directory};
  }, [searchableRooms, rooms, roomsByName, recentSearches]);
  const chats = useMemo(() => {
    if (!term) return directory;
    const needle = term.toLowerCase().replace(/^@/, "");
    if (!needle) return [];
    return chatIndex.filter(([, text]) => text.includes(needle)).map(([room]) => room);
  }, [chatIndex, term, directory]);
  const groups = useMemo(() => {
    if (!term || !people.length) return [];
    const ids = new Set(people.map((person) => String(person.id)));
    return searchableRooms.filter((room) => !room.isDirect && (room.memberIds || []).some((id) => ids.has(String(id))));
  }, [searchableRooms, people, term]);
  const matchedMessages = useMemo(() => {
    const local = localResults?.term === term && localResults.searchScopes === searchScopes &&
      localResults.historyRevision === historyRevision ? localResults.rows : [];
    const remote = remoteScope?.term === term && remoteScope.historyRevision === historyRevision ? messages : [];
    return ordinaryItems(mergeHistory(local, remote), hiddenRooms).reverse().filter((message) => {
      const room = roomsByName.get(message.room);
      return !room?.historyCleared && !room?.kicked && !room?.peerDeleted;
    });
  }, [localResults, messages, term, searchScopes, historyRevision, roomsByName, remoteScope, hiddenRooms]);
  const hasResults = chats.length || people.length || groups.length || matchedMessages.length;
  const chatHeading = term ? "Chats" : "Chats and groups";
  const sectionTitle = "px-1 pt-3 text-xs font-semibold uppercase tracking-wide text-ink-500 dark:text-neutral-400";
  const row = "flex w-full min-w-0 items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition hover:bg-fog-100 active:bg-fog-200 dark:hover:bg-white/5 dark:active:bg-white/10";

  return <div className={`flex min-h-0 flex-1 flex-col bg-fog-50 text-ink-900 dark:bg-coal dark:text-white ${hideSearch ? "" : "safe-t"}`}>
    {!hideSearch && <div className="page-gutter pt-3 pb-2"><div data-home-search-bar className="mx-auto flex max-w-[800px] items-center gap-1 rounded-full bg-white px-2 shadow-sm ring-1 ring-fog-200 dark:bg-coal-raised dark:ring-white/10">
      <button type="button" onClick={onClose} aria-label="Back to chats" className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-fog-100 dark:hover:bg-white/10"><FiArrowLeft size={21} /></button>
      <input ref={inputRef} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }} aria-label="Search messages and people" placeholder="Search messages and people" autoComplete="off" className="min-h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-ink-400 dark:placeholder:text-neutral-400" />
      {query ? <button type="button" onClick={() => { setQuery(""); inputRef.current?.focus(); }} aria-label="Clear search" className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-fog-100 dark:hover:bg-white/10"><FiX size={19} /></button> : <FiSearch size={19} className="mr-3 shrink-0 text-ink-400" />}
    </div></div>}
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto page-gutter pb-[calc(var(--safe-bottom)+1rem)]"><div className="mx-auto max-w-[800px] space-y-1">
      {!term && recent.length > 0 && <section aria-label="Recent searches">
        <div className="flex items-center justify-between gap-3 px-1 pt-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-500 dark:text-neutral-400">Recent searches</h2>
          <button type="button" onClick={clearRecentSearches} className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border border-fog-200 bg-white px-3 text-xs font-semibold text-ink-600 transition hover:bg-fog-100 dark:border-white/10 dark:bg-coal-raised dark:text-neutral-300 dark:hover:bg-white/10"><FiTrash2 size={13} />Clear history</button>
        </div>
        {recent.map(({item,room}) => <button type="button" className={row} key={`${item.type}:${item.type === "person" ? item.id : item.name}`} onClick={() => room ? onChat(room) : onPerson(item)}>
          {item.type === "person" ? <Avatar avatar={room ? room.peerAvatar : item.avatar} size={40} /> : <RoomIcon icon={room.icon} size={40} />}
          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{room ? chatTitle(room) : item.displayName || item.username}</span><span className="block truncate text-xs text-ink-500 dark:text-neutral-400">{item.type === "person" ? `@${room?.peerUsername || item.username}` : "Group"}</span></span>
          <FiClock size={16} className="shrink-0 text-ink-400 dark:text-neutral-500" />
        </button>)}
      </section>}
      {chats.length > 0 && <section aria-label={chatHeading}>
        <h2 className={sectionTitle}>{chatHeading}</h2>
        {chats.map(room => <button type="button" className={`${row} conversation-row`} key={room.name} onClick={() => {
          if (term && !room.isDirect) rememberSearch({ type:"group", name:room.name, title:chatTitle(room), icon:room.icon });
          onChat(room);
        }}>
          {room.isDirect ? <Avatar avatar={room.peerAvatar} size={40} /> : <RoomIcon icon={room.icon} size={40} />}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold"><Match text={chatTitle(room)} query={term} /></span>
            {!term && <span className="block truncate text-xs text-ink-500 dark:text-neutral-400">
              {room.isDirect ? (room.peerUsername ? `@${room.peerUsername}` : "Chat") : "Group"}
            </span>}
          </span>
        </button>)}
      </section>}
      {people.length > 0 && <section aria-label="People"><h2 className={sectionTitle}>People</h2>{people.map((person) => <button type="button" className={row} key={person.id} onClick={() => { rememberSearch({ type: "person", id: person.id, username: person.username, displayName: person.displayName || person.username, avatar: person.avatar }); onPerson(person); }}><Avatar avatar={person.avatar} size={40} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold"><Match text={person.displayName || person.username} query={term} /></span><span className="block truncate text-xs text-ink-500 dark:text-neutral-400">@{person.username}</span></span></button>)}</section>}
      {groups.length > 0 && <section aria-label="Groups in common"><h2 className={sectionTitle}>Groups in common</h2>{groups.map((room) => { const matched = people.filter((person) => (room.memberIds || []).map(String).includes(String(person.id))); return <button type="button" className={row} key={room.name} onClick={() => { rememberSearch({ type: "group", name: room.name, title: chatTitle(room), icon: room.icon }); onChat(room); }}><RoomIcon icon={room.icon} size={40} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{chatTitle(room)}</span><span className="block truncate text-xs text-ink-500 dark:text-neutral-400">{matched.map((person) => person.displayName || person.username).join(", ")}</span></span></button>; })}</section>}
      {matchedMessages.length > 0 && <section aria-label="Messages"><h2 className={sectionTitle}>Messages</h2>{matchedMessages.map((message) => { const room = rooms.find((item) => item.name === message.room); return <button type="button" className={row} key={message._id} onClick={() => onMessage(message, room)}>{room?.isDirect ? <Avatar avatar={room.peerAvatar} size={40} /> : room ? <RoomIcon icon={room.icon} size={40} /> : <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-fog-200 dark:bg-white/10"><FiSearch /></span>}<span className="min-w-0 flex-1"><span className="flex min-w-0 items-center gap-2"><span className="min-w-0 flex-1 truncate text-sm font-semibold">{chatTitle(room)}</span><span className="shrink-0 text-[0.6875rem] text-ink-500 dark:text-neutral-400">{message.timestamp ? dayLabel(message.timestamp) : ""}</span></span><span className="block truncate text-xs text-ink-600 dark:text-neutral-400">{message.user === viewer.username ? "You: " : room && !room.isDirect ? `${message.user}: ` : ""}<Match text={message.text} query={term} /></span></span></button>; })}</section>}
      {nextCursor && <button type="button" onClick={loadMore} disabled={loadingMore} className="mt-2 rounded-full bg-iris-500/10 px-4 py-2 text-sm font-semibold text-iris-700 disabled:opacity-50 dark:text-iris-300">{loadingMore ? "Loading…" : "More messages"}</button>}
      {loading && <p role="status" className="px-1 pt-5 text-sm text-ink-500 dark:text-neutral-400">Searching…</p>}
      {error && <p role="alert" className="px-1 pt-4 text-sm text-red-500">{error} <button type="button" onClick={() => setRetryCount((value) => value + 1)} className="font-semibold underline">Retry</button></p>}
      {term && !loading && !error && !hasResults && <p className="px-1 pt-6 text-sm text-ink-500 dark:text-neutral-400">No results found.</p>}
    </div></div>
  </div>;
}
