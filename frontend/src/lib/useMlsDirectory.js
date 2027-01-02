import { useEffect, useState, useRef } from "react";
import { apiRead } from "./api";

export const requireMls = import.meta.env.VITE_MLS_REQUIRED === "true";
const loadRuntime = import.meta.env.MODE === "mls-stage" || requireMls ? () => import("../mls/runtime") : null;

export default function useMlsDirectory(owner, token, locked) {
  const [directory, setDirectory] = useState(null);
  const [counts, setCounts] = useState({});
  const [labels, setLabels] = useState({});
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
      close = module.startSession({ automatic:true, owner, locked, currentToken, apiRead, setDirectory, setCounts, setLabels });
    }).catch(() => { if (active) setDirectory({unavailable:true}); });
    return () => { active = false; close?.(); };
  }, [owner, locked, revision]);

  return { directory: directory?.owner === String(owner) ? directory : null,
    counts, labels, unavailable: directory?.unavailable, retry };
}
