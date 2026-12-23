import { useCallback, useEffect, useRef, useState } from "react";
import { FiPlay, FiPause, FiAlertCircle } from "react-icons/fi";
import { API_URL } from "../lib/config";
import { cacheAttachment, loadCachedAttachment } from "../lib/attachmentCache";
import { notify } from "../lib/notify";
import { authenticatedFetch } from "../lib/api";

const clock = (seconds) => {
  const s = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// Only one voice message plays at a time.
let activeAudio = null;

function VoiceMessage({ id, duration = 0, token, accountId, mine }) {
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0); // 0..1
  const [current, setCurrent] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const rootRef = useRef(null);
  const audioRef = useRef(null);
  const urlRef = useRef(null);
  const loadingRef = useRef(null); // in-flight download promise

  const total = audioRef.current?.duration && Number.isFinite(audioRef.current.duration)
    ? audioRef.current.duration
    : duration;

  const load = useCallback(() => {
    if (audioRef.current) return Promise.resolve(audioRef.current);
    if (loadingRef.current) return loadingRef.current;

    loadingRef.current = loadCachedAttachment(accountId, id).then(async (cached) => {
      if (cached) return cached;
      const response = await authenticatedFetch(`${API_URL}/api/messages/voice/${id}`, { token });
        if (!response.ok) throw new Error("download failed");
      const blob = await response.blob();
      if (!(await cacheAttachment(accountId, id, blob))) notify.error("Voice message opened, but couldn't be saved on this device. Check available storage.");
      return blob;
    })
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        urlRef.current = url;
        const audio = new Audio(url);
        audio.preload = "auto";
        audio.addEventListener("timeupdate", () => {
          const length = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration || 1;
          setCurrent(audio.currentTime);
          setProgress(Math.min(1, audio.currentTime / length));
        });
        audio.addEventListener("ended", () => {
          setPlaying(false);
          setProgress(0);
          setCurrent(0);
          if (activeAudio === audio) activeAudio = null;
        });
        audio.addEventListener("pause", () => setPlaying(false));
        audio.addEventListener("play", () => setPlaying(true));
        audio.addEventListener("error", () => {
          setFailed(true);
          setPlaying(false);
        });
        audioRef.current = audio;
        return audio;
      })
      .catch((error) => {
        loadingRef.current = null;
        setFailed(true);
        throw error;
      });

    return loadingRef.current;
  }, [id, token, accountId, duration]);

  // Download quietly once the bubble scrolls into view, so a tap plays instantly
  // (browsers like iOS Safari only allow play() straight from a tap).
  useEffect(() => {
    const node = rootRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          load().catch(() => {});
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [load]);

  useEffect(
    () => () => {
      audioRef.current?.pause();
      if (activeAudio === audioRef.current) activeAudio = null;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const toggle = async (e) => {
    e.stopPropagation();
    setFailed(false);

    let audio = audioRef.current;
    if (!audio) {
      setLoading(true);
      try {
        audio = await load();
      } catch {
        setLoading(false);
        return;
      }
      setLoading(false);
    }

    if (!audio.paused) return audio.pause();
    if (activeAudio && activeAudio !== audio) activeAudio.pause();
    activeAudio = audio;
    audio.play().catch(() => setFailed(true));
  };

  const seek = (e) => {
    e.stopPropagation();
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(audio.duration)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    audio.currentTime = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * audio.duration;
  };

  return (
    <div ref={rootRef} className="flex w-[min(220px,60vw)] items-center gap-2.5 py-0.5">
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? "Pause voice message" : "Play voice message"}
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition active:scale-90 ${
          mine ? "bg-white/20 text-white" : "bg-iris-600 text-white"
        }`}
      >
        {loading ? (
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
        ) : failed ? (
          <FiAlertCircle size={18} />
        ) : playing ? (
          <FiPause size={16} fill="currentColor" />
        ) : (
          <FiPlay size={16} fill="currentColor" className="ml-0.5" />
        )}
      </button>

      <div className="min-w-0 flex-1">
        <div
          onClick={seek}
          role="slider"
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          className="relative flex h-5 cursor-pointer items-center"
        >
          <div className={`h-1 w-full rounded-full ${mine ? "bg-white/30" : "bg-fog-300 dark:bg-white/20"}`}>
            <div
              className={`h-full rounded-full ${mine ? "bg-white" : "bg-iris-600 dark:bg-iris-300"}`}
              style={{ width: `${progress * 100}%` }}
            />
          </div>
          <span
            className={`absolute h-3 w-3 -translate-x-1/2 rounded-full shadow ${mine ? "bg-white" : "bg-iris-600 dark:bg-iris-300"}`}
            style={{ left: `${progress * 100}%` }}
          />
        </div>
        <span className={`text-[11px] leading-none tabular-nums ${mine ? "text-white/85" : "text-ink-600/75 dark:text-neutral-300/80"}`}>
          {failed ? "Can't play" : clock(playing || current ? current : total)}
        </span>
      </div>
    </div>
  );
}

export default VoiceMessage;
