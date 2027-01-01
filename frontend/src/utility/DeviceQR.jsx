import { useEffect, useMemo, useRef, useState } from "react";
import encodeQR from "qr";
import decodeQR from "qr/decode.js";

function Scanner({ onCode, onStop }) {
  const video = useRef(null);
  const callbacks = useRef();
  callbacks.current = {onCode,onStop};
  useEffect(() => {
    let stream, timer, stopped = false;
    const target = video.current;
    const close = () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
      target.srcObject = null;
    };
    const hide = () => {
      if (document.hidden) { close(); callbacks.current.onStop(); }
    };
    document.addEventListener("visibilitychange",hide);
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
        if (stopped || document.hidden) return close();
        target.srcObject = stream;
        await target.play();
        if (stopped) return;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 480;
        const ctx = canvas.getContext("2d",{willReadFrequently:true});
        const scan = () => {
          if (stopped) return;
          let value;
          try {
            const w = target.videoWidth, h = target.videoHeight, side = Math.min(w,h);
            ctx.drawImage(target,(w-side)/2,(h-side)/2,side,side,0,0,480,480);
            value = decodeQR(ctx.getImageData(0,0,480,480));
          } catch { /* No readable QR in this frame. */ }
          if (value) {
            close();
            callbacks.current.onCode(value);
          } else timer = setTimeout(scan,250);
        };
        scan();
      } catch {
        if (stopped) return;
        close();
        callbacks.current.onStop("Camera unavailable. Allow camera access or compare device codes instead.");
      }
    }
    void start();
    return () => { document.removeEventListener("visibilitychange",hide); close(); };
  },[]);
  return <video playsInline muted ref={video} aria-label="Camera preview"
    className="mx-auto aspect-square w-full max-w-xs rounded-xl bg-black object-cover"/>;
}

export default function DeviceQR({ entry, own, peer, pin, compare, busy }) {
  const [scanning,setScanning] = useState(false);
  const [error,setError] = useState("");
  const qr = useMemo(() => encodeQR(JSON.stringify(["whisper-device-v1",entry.name,own,pin]),"data-url",{scale:5}),
    [entry.name,own,pin]);
  const stop = (message = "") => { setScanning(false); setError(message); };
  function read(value) {
    try {
      const [format,room,member,code] = JSON.parse(value);
      if (format === "whisper-device-v1" && room === entry.name && member === peer &&
          typeof code === "string" && code.length === pin.length && /^[a-zA-Z0-9+/]+={0,2}$/.test(code)) {
        stop();
        void compare(code);
        return;
      }
    } catch { /* Unknown QR format. */ }
    stop("Scan the selected device’s Whisper code for this chat.");
  }
  return <div className="space-y-3 text-center">
    {scanning ? <Scanner onCode={read} onStop={stop}/> :
      <img src={qr} alt="Your public device QR code" className="mx-auto w-60 max-w-full rounded-xl bg-white p-2"/>}
    <p className="text-sm">{scanning ? "Center their QR code in the camera." :
      "Show this code to the other person, then scan theirs. Scanning happens on this device."}</p>
    <button type="button" disabled={busy} onClick={() => { setError(""); setScanning(!scanning); }}
      className="min-h-11 font-semibold text-iris-600 dark:text-iris-300">{scanning ? "Cancel scan" : "Open camera"}</button>
    {error && <p role="alert" className="text-sm">{error}</p>}
  </div>;
}
