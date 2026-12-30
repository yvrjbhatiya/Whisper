import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { toast } from "react-toastify";
import { notify } from "./notify";
import { ordinaryChat } from "./chatLockPolicy";

const android = Capacitor.getPlatform() === "android";
const native = registerPlugin("AppLock");
const empty = new Set();

export default function useChatLocks(owner, rooms, currentRoom) {
  const [locked, setLocked] = useState(android ? null : empty);
  const [listOpen, setListOpen] = useState(false);
  const [granted, setGranted] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const inFlight = useRef(null);
  const access = useRef(null);
  access.current = { locked, granted };

  const action = useCallback(async (name, room = "") => {
    if (inFlight.current) return false;
    const request = Symbol();
    inFlight.current = request;
    try {
      const result = await native.chats({ owner: String(owner), action: name, room });
      if (inFlight.current !== request) return false;
      if (!Array.isArray(result.rooms) || result.rooms.some(key => typeof key !== "string" || !key))
        throw new Error("Invalid chat lock record.");
      const keys = new Set(result.rooms);
      setLocked(keys);
      setUnavailable(false);
      if (name === "open") {
        if (room && !keys.has(room)) return false;
        if (room) setGranted(room);
        else setListOpen(true);
      } else if (room) {
        toast.dismiss("message-" + room);
        setListOpen(false);
        setGranted("");
      }
      return true;
    } catch (error) {
      if (inFlight.current !== request) return false;
      if (name === "list") setUnavailable(true);
      else notify.error(error.message || "Chat lock unavailable.");
      return false;
    } finally {
      if (inFlight.current === request) inFlight.current = null;
    }
  }, [owner]);

  useEffect(() => {
    if (!android) return;
    void action("list");
    return () => {
      inFlight.current = null;
      native.chats({ action: "close" }).catch(() => {});
    };
  }, [action]);

  useEffect(() => {
    if (!android || listOpen || (granted && currentRoom === granted)) return;
    if (granted) setGranted("");
    native.chats({ action: "close" }).catch(() => {});
  }, [listOpen, granted, currentRoom]);

  const visible = useMemo(() => !locked ? [] : locked.size ? rooms.filter(room => ordinaryChat(locked, room.name)) : rooms,
    [locked, rooms]);
  const hidden = useMemo(() => locked?.size ? rooms.filter(room => locked.has(room.name)) : [], [locked, rooms]);
  return { supported: android, locked, access, visible, hidden, action, unavailable, listOpen, setListOpen, granted, setGranted };
}
