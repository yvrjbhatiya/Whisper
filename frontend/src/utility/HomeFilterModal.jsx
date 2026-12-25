import { useEffect, useRef, useState } from "react";
import { FiCheck, FiFilter, FiSearch } from "react-icons/fi";
import { apiFetch } from "../lib/api";
import { chatTitle } from "../lib/chatTitle";
import Avatar from "./Avatar";
import RoomIcon from "./RoomIcon";
import Modal, { fieldClass, primaryBtn, ghostBtn } from "./Modal";

export default function HomeFilterModal({ token, rooms, viewer, onSave, onClose }) {
  const [name, setName] = useState("");
  const [personQuery, setPersonQuery] = useState("");
  const [people, setPeople] = useState([]);
  const [selectedPeople, setSelectedPeople] = useState([]);
  const [selectedGroups, setSelectedGroups] = useState([]);
  const [loadingPeople, setLoadingPeople] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);
  const groups = rooms.filter((room) => !room.isDirect && !room.kicked && !room.historyCleared);

  useEffect(() => {
    const query = personQuery.trim();
    const current = ++request.current;
    if (query.length < 2) {
      setPeople([]);
      setLoadingPeople(false);
      setError("");
      return undefined;
    }
    const timer = setTimeout(async () => {
      setLoadingPeople(true);
      setError("");
      try {
        const result = await apiFetch(`/api/users/search?q=${encodeURIComponent(query)}`, { token });
        if (current === request.current) setPeople((result.users || []).filter((person) => String(person.id) !== String(viewer?.id)));
      } catch {
        if (current === request.current) setError("Couldn't search people. Try again.");
      } finally {
        if (current === request.current) setLoadingPeople(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [personQuery, token, viewer?.id]);

  const togglePerson = (id) => {
    const key = String(id);
    setSelectedPeople((previous) => previous.includes(key) ? previous.filter((item) => item !== key) : [...previous, key]);
  };
  const toggleGroup = (groupName) => {
    setSelectedGroups((previous) => previous.includes(groupName) ? previous.filter((item) => item !== groupName) : [...previous, groupName]);
  };

  return <Modal icon={FiFilter} title="Create filter" subtitle="Name it, then choose people and groups." onClose={onClose}>
    <form onSubmit={(event) => {
      event.preventDefault();
      const cleanName = name.trim();
      if (!cleanName || (!selectedPeople.length && !selectedGroups.length)) return;
      onSave({
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        name: cleanName,
        peopleIds: selectedPeople,
        groupNames: selectedGroups,
      });
    }} className="space-y-4">
      <label className="block space-y-2 text-sm font-semibold" htmlFor="home-filter-name">
        List name
        <input id="home-filter-name" autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={24} placeholder="e.g. Close friends" className={fieldClass} />
      </label>

      <section className="space-y-2">
        <label className="block text-sm font-semibold" htmlFor="home-filter-people">Add people</label>
        <div className="flex min-h-11 items-center gap-2 rounded-xl border border-fog-300 bg-fog-50 px-3 focus-within:border-iris-500 dark:border-white/15 dark:bg-coal-raised">
          <FiSearch className="shrink-0 text-ink-400" size={17} />
          <input id="home-filter-people" value={personQuery} onChange={(event) => setPersonQuery(event.target.value)} placeholder="Search by name or username" autoComplete="off" className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none placeholder:text-ink-400 dark:placeholder:text-neutral-500" />
        </div>
        {(people.length > 0 || loadingPeople || error || personQuery.trim().length >= 2) && <div className="scroll-thin max-h-36 overflow-y-auto rounded-xl border border-fog-200 p-1 dark:border-white/10">
          {people.map((person) => {
            const selected = selectedPeople.includes(String(person.id));
            return <button type="button" key={person.id} onClick={() => togglePerson(person.id)} className="flex min-h-12 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-fog-100 dark:hover:bg-white/5">
              <Avatar avatar={person.avatar} size={34} />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{person.displayName || person.username}</span><span className="block truncate text-xs text-ink-500 dark:text-neutral-400">@{person.username}</span></span>
              <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${selected ? "border-iris-600 bg-iris-600 text-ink-950" : "border-fog-300 dark:border-white/20"}`}>{selected && <FiCheck size={13} />}</span>
            </button>;
          })}
          {loadingPeople && <p role="status" className="px-3 py-2 text-xs text-ink-500 dark:text-neutral-400">Searching…</p>}
          {error && <p role="alert" className="px-3 py-2 text-xs text-red-500">{error}</p>}
          {!loadingPeople && !error && personQuery.trim().length >= 2 && !people.length && <p className="px-3 py-2 text-xs text-ink-500 dark:text-neutral-400">No people found.</p>}
        </div>}
        {selectedPeople.length > 0 && <p className="text-xs text-ink-500 dark:text-neutral-400">{selectedPeople.length} {selectedPeople.length === 1 ? "person" : "people"} selected</p>}
      </section>

      <section className="space-y-2">
        <p className="text-sm font-semibold">Add groups</p>
        {groups.length ? <div className="scroll-thin max-h-36 overflow-y-auto rounded-xl border border-fog-200 p-1 dark:border-white/10">
          {groups.map((room) => {
            const selected = selectedGroups.includes(room.name);
            return <button type="button" key={room.name} onClick={() => toggleGroup(room.name)} className="flex min-h-12 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-fog-100 dark:hover:bg-white/5">
              <RoomIcon icon={room.icon} size={34} />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{chatTitle(room)}</span>
              <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${selected ? "border-iris-600 bg-iris-600 text-ink-950" : "border-fog-300 dark:border-white/20"}`}>{selected && <FiCheck size={13} />}</span>
            </button>;
          })}
        </div> : <p className="rounded-xl bg-fog-50 px-3 py-3 text-sm text-ink-500 dark:bg-white/5 dark:text-neutral-400">No groups available.</p>}
      </section>

      <div className="flex gap-2 border-t border-fog-200 pt-4 dark:border-white/10">
        <button type="button" onClick={onClose} className={`${ghostBtn} min-h-11 flex-1 px-4 text-sm`}>Cancel</button>
        <button type="submit" disabled={!name.trim() || (!selectedPeople.length && !selectedGroups.length)} className={`${primaryBtn} min-h-11 flex-[2] px-4 text-sm disabled:cursor-not-allowed`}>Create filter</button>
      </div>
    </form>
  </Modal>;
}
