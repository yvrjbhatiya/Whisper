import { useEffect, useState, useRef } from "react";
import { apiRead } from "./api";

const loadRuntime = import.meta.env.MODE === "mls-stage" ? () => import("../../tests/mls/runtime") : null;

export default function useMlsDirectory(owner, token, locked) {
  const [directory, setDirectory] = useState(null);
  const [counts, setCounts] = useState({});
  const [revision, setRevision] = useState(0);
  const currentToken = useRef(token);
  currentToken.current = token;
  const retry = () => setRevision(value => value + 1);
  useEffect(() => {
    if (!loadRuntime || !owner || !locked || !currentToken.current) return;
    let active = true;
    let close;
    loadRuntime().then(module => {
      if (!active) return;
      close = module.startSession({ owner, locked, currentToken, apiRead, setDirectory, setCounts });
    }).catch(() => { if (active) setDirectory({unavailable:true}); });
    return () => { active = false; close?.(); };
  }, [owner, locked, revision]);

  return { directory: directory?.owner === String(owner) ? directory : null,
    counts, unavailable: directory?.unavailable, retry };
}
