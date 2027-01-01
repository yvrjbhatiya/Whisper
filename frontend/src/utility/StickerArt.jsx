import { useState } from "react";
import { stickerById } from "../lib/stickers";

export default function StickerArt({ id, small = false, icon = false }) {
  const item = stickerById(id);
  const [failed, setFailed] = useState(false);
  if (!item || failed) return <span role="img" aria-label="Sticker unavailable"
    className="grid h-full place-items-center rounded-xl bg-fog-100 p-1 text-center text-xs text-ink-700 dark:bg-coal-raised dark:text-white">
    {small || icon ? "?" : "Sticker unavailable"}
  </span>;
  if (!item.url) return <span role="img" aria-label={item.name + " sticker"}
    className={icon ? "text-2xl" : small ? "text-4xl" : "text-7xl"}>{item.name}</span>;
  return <img src={item.url} alt={item.name + " sticker"} width={320} height={320}
    draggable="false" decoding="async" loading={small ? "lazy" : "eager"} onError={() => setFailed(true)}
    className="h-full w-full object-contain" />;
}
