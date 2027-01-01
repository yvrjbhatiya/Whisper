import { useCallback, useEffect, useRef, useState } from "react";
import { FiPlay, FiPause, FiAlertCircle, FiMic, FiDownload } from "react-icons/fi";
import Avatar from "./Avatar";
import { API_URL } from "../lib/config";
import { downloadAttachment } from "../lib/attachmentCache";
import { authenticatedFetch } from "../lib/api";

import { formatMediaDuration } from "../lib/messageLayout";

let activeAudio = null;
let analyzingAudio = false;

function VoiceMessage({ id, duration = 0, token, accountId, mine, avatar, metadata, onPlaybackChange, privateSource }) {
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [current, setCurrent] = useState(0);
  const [loading, setLoading] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState(null);
  const [failed, setFailed] = useState(false);
  const [waveform, setWaveform] = useState(null);
  useEffect(() => {
    onPlaybackChange?.(id, playing || loading);
    return () => onPlaybackChange?.(id, false);
  }, [id, playing, loading, onPlaybackChange]);

  const rootRef = useRef(null);
  const audioRef = useRef(null);
  const urlRef = useRef(null);
  const loadingRef = useRef(null);
  const mountedRef = useRef(true);

  const total = audioRef.current?.duration && Number.isFinite(audioRef.current.duration)
    ? audioRef.current.duration
    : duration;

  const load = useCallback(() => {
    if (audioRef.current) return Promise.resolve(audioRef.current);
    if (loadingRef.current) return loadingRef.current;
    setDownloadPercent(null);
    loadingRef.current = (privateSource ? privateSource() : downloadAttachment(accountId, id,
      (signal) => authenticatedFetch(`${API_URL}/api/messages/voice/${id}`, { token, signal }),
      (received, total) => { if (mountedRef.current && total) setDownloadPercent(Math.round(received * 100 / total)); }))
      .then((blob) => {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (AudioContextClass && mountedRef.current && !analyzingAudio && blob.size <= 512 * 1024) {
          analyzingAudio = true;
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
            }).catch(() => {}).finally(() => { analyzingAudio = false; context.close().catch(() => {}); });
          } catch { analyzingAudio = false; context?.close().catch(() => {}); }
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
  }, [id, token, accountId, duration, privateSource]);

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
    <div ref={rootRef} className="message-voice flex min-w-0 items-center gap-1.5">
      <button
        type="button"
        data-reply-swipe="true"
        onClick={toggle}
        aria-label={playing ? "Pause voice message" : !mine && !audioRef.current ? "Download and play voice message" : "Play voice message"}
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition active:scale-90 ${
          mine ? "bg-white/20 text-white" : "bg-iris-600 text-ink-950"
        }`}
      >
        {loading && downloadPercent != null ? (
          <span className="text-[0.625rem]" role="status">{downloadPercent}%</span>
        ) : loading ? (
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
        ) : failed ? (
          <FiAlertCircle size={18} />
        ) : playing ? (
          <FiPause size={16} fill="currentColor" />
        ) : !mine && !audioRef.current ? (
          <FiDownload size={17} />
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
        <div className="mt-0.5 flex min-w-0 items-center justify-between gap-1 text-[0.6875rem] leading-none tabular-nums">
          <span className={`min-w-0 truncate ${mine ? "text-white/75" : "text-ink-600/70 dark:text-neutral-300/70"}`}>
            {failed ? "Can't play" : formatMediaDuration(playing || current ? current : total)}
          </span>
          {metadata}
        </div>
      </div>
      <div className="relative flex shrink-0">
        <Avatar avatar={avatar} size={42} />
        <span className="absolute -bottom-0.5 -left-1 grid h-5 w-5 place-items-center rounded-full bg-white text-iris-600 dark:bg-coal-raised dark:text-iris-300"><FiMic size={12} /></span>
      </div>
    </div>
  );
}

export default VoiceMessage;
