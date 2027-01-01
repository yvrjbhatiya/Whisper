import { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";

const native = registerPlugin("AppLock");
const empty = new Set();

export default function useDevicePrivacyReady() {
  const [ready, setReady] = useState(Capacitor.getPlatform() !== "android");
  const [unavailable, setUnavailable] = useState(false);
  const revision = useRef(0);
  const check = useCallback(async () => {
    const request = ++revision.current;
    try {
      const settings = await native.settings();
      if (revision.current !== request) return;
      setReady(settings.enabled === false);
      setUnavailable(false);
    } catch {
      if (revision.current === request) setUnavailable(true);
    }
  }, []);
  useEffect(() => {
    if (ready) return;
    window.addEventListener("whisper:privacy-ready", check);
    void check();
    return () => {
      revision.current = -1;
      window.removeEventListener("whisper:privacy-ready", check);
    };
  }, [ready, check]);
  return { locked: ready ? empty : null, unavailable, check };
}
