import { useCallback, useEffect, useRef, useState } from "react";
import { FiPlay, FiPause, FiAlertCircle, FiMic } from "react-icons/fi";
import Avatar from "./Avatar";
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

function VoiceMessage({ id, duration = 0, token, accountId, mine, avatar }) {
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0); // 0..1
  const [current, setCurrent] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [waveform, setWaveform] = useState(null);

  const rootRef = useRef(null);
  const audioRef = useRef(null);
  const urlRef = useRef(null);
  const loadingRef = useRef(null); // in-flight download promise
  const mountedRef = useRef(true);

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
      if (!(await cacheAttachment(accountId, id, blob))) notify.error("Couldn't save the voice message. Check device storage.");
      return blob;
    })
      .then((blob) => {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (AudioContextClass) {
          let context;
          try {
            context = new AudioContextClass();
            blob.arrayBuffer().then((bytes) => context.decodeAudioData(bytes)).then((decoded) => {
              const samples = decoded.getChannelData(0);
              const bars = Array.from({ length: 36 }, (_, i) => {
                const start = Math.floor(i * samples.length / 36);
                const end = Math.floor((i + 1) * samples.length / 36);
                let peak = 0;
                const stride = Math.max(1, Math.floor((end - start) / 300));
                for (let j = start; j < end; j += stride) peak = Math.max(peak, Math.abs(samples[j]));
                return peak;
              });
              const peak = Math.max(...bars, 0.01);
              if (mountedRef.current) setWaveform(bars.map((value) => Math.max(4, Math.round(4 + 22 * value / peak))));
            }).catch(() => {}).finally(() => context.close().catch(() => {}));
          } catch { context?.close().catch(() => {}); }
        }
        if (!mountedRef.current) return null;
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
    () => {
      mountedRef.current = true;
      return () => {
      mountedRef.current = false;
      audioRef.current?.pause();
      if (activeAudio === audioRef.current) activeAudio = null;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      };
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

    if (!audio) return;
    if (!audio.paused) return audio.pause();
    if (activeAudio && activeAudio !== audio) activeAudio.pause();
    activeAudio = audio;
    audio.play().catch(() => setFailed(true));
  };

  const seek = async (e) => {
    e.stopPropagation();
    const value = Number(e.target.value) / 100;
    try {
      const audio = audioRef.current || await load();
      const length = Number.isFinite(audio?.duration) && audio.duration > 0 ? audio.duration : duration;
      if (!audio || !length) return;
      audio.currentTime = value * length;
      setCurrent(audio.currentTime);
      setProgress(value);
    } catch { setFailed(true); }
  };

  return (
    <div ref={rootRef} className="flex w-[min(270px,65vw)] max-w-full items-center gap-2 py-1">
      <button
        type="button"
        data-reply-swipe="true"
        onClick={toggle}
        aria-label={playing ? "Pause voice message" : "Play voice message"}
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition active:scale-90 ${
          mine ? "bg-white/20 text-white" : "bg-iris-600 text-ink-950"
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
        <div className="relative flex h-8 items-center">
          <div aria-hidden="true" className="flex h-7 w-full items-center justify-between gap-px overflow-hidden">
            {(waveform || Array(36).fill(5)).map((height, index) => <span key={index} className={`min-w-0 flex-1 rounded-full ${index / 36 < progress ? (mine ? "bg-white" : "bg-iris-600 dark:bg-iris-300") : (mine ? "bg-white/40" : "bg-ink-400/60 dark:bg-white/35")}`} style={{ height }} />)}
          </div>
          <input type="range" min="0" max="100" value={Math.round(progress * 100)} onChange={seek} onClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()} aria-label="Seek voice message" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
        </div>
        <span className={`text-[0.6875rem] leading-none tabular-nums ${mine ? "text-white/85" : "text-ink-600/75 dark:text-neutral-300/80"}`}>
          {failed ? "Can't play" : clock(playing || current ? current : total)}
        </span>
      </div>
      <div className="relative shrink-0">
        <Avatar avatar={avatar} size={42} />
        <span className="absolute -bottom-0.5 -left-1 grid h-5 w-5 place-items-center rounded-full bg-white text-iris-600 dark:bg-coal-raised dark:text-iris-300"><FiMic size={12} /></span>
      </div>
    </div>
  );
}

export default VoiceMessage;
