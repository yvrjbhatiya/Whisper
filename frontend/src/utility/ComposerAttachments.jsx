import { useEffect, useRef } from "react";
import { Capacitor } from "@capacitor/core";
import DeviceGallery from "./DeviceGallery";
import { FiImage } from "react-icons/fi";
import { MdAudioFile, MdDescription, MdGifBox, MdInsertEmoticon, MdPhotoCamera, MdPhotoLibrary, MdStickyNote2, MdVideocam } from "react-icons/md";

const actions = [
  ["Gallery", MdPhotoLibrary, "#1689f8"],
  ["Camera", MdPhotoCamera, "#ff4081"],
  ["Video", MdVideocam, "#15b794"],
  ["Audio", MdAudioFile, "#0ba6e8"],
  ["Document", MdDescription, "#9276ff"],
  ["GIF", MdGifBox, "#efa939"],
  ["Stickers", MdStickyNote2, "#12b4a3"],
  ["Emoji", MdInsertEmoticon, "#fa507e"],
];

function PhotoStrip({ photos, selectPhoto }) {
  const grid = useRef(null);
  useEffect(() => {
    let stopped = false;
    const canvases = grid.current.querySelectorAll("canvas");
    async function draw() {
      for (const [index, file] of photos.entries()) {
        if (stopped) break;
        let bitmap;
        try {
          bitmap = await createImageBitmap(file, { resizeWidth: 200, resizeQuality: "low" });
          if (stopped) break;
          const { width, height } = bitmap;
          const size = Math.min(width, height);
          canvases[index].getContext("2d").drawImage(bitmap, (width - size) / 2, (height - size) / 2, size, size, 0, 0, 200, 200);
        } catch {
          canvases[index].hidden = true;
        } finally {
          bitmap?.close();
        }
      }
    }
    draw();
    return () => { stopped = true; };
  }, [photos]);

  return <div ref={grid} className="grid grid-cols-4 gap-0.5 sm:grid-cols-8">
    {photos.map((file, index) => (
      <button type="button" key={index} aria-label={`Select recent photo ${file.name}`} onClick={() => selectPhoto(file)}
        className="relative grid aspect-square place-items-center overflow-hidden bg-fog-100 text-ink-500 dark:bg-white/5 dark:text-neutral-300">
        <FiImage size={20} />
        <canvas width="200" height="200" className="absolute inset-0 h-full w-full" />
      </button>
    ))}
  </div>;
}

export default function Attachments({ choose, photos, selectPhoto, surface, account, room, uploadLimit }) {
  const nativePhotos = Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("RecentPhotos");
  const select = (name) => {
    if (name === "Stickers" || name === "Emoji") surface.openPanel("emoji", name === "Emoji" ? 0 : 2);
    else choose(name);
  };
  const shortcuts = (openGallery) => <div className="composer-actions mx-auto grid w-full max-w-[640px] grid-cols-4">
      {actions.map(([name, Icon, color]) => (
        <button key={name} type="button" onClick={name === "Gallery" ? openGallery : () => select(name)} className="flex min-w-0 flex-col items-center gap-1.5 rounded-2xl text-ink-600 transition hover:bg-fog-100 dark:text-neutral-300 dark:hover:bg-white/5">
          <span style={{ color }} className="grid place-items-center rounded-full border border-fog-200 dark:border-white/15">
            <Icon size={23} />
          </span>
          {name}
        </button>
      ))}
    </div>;
  if (nativePhotos && surface.mode === "attachments") {
    return <DeviceGallery key={account + ":" + room} surface={surface} selectPhoto={selectPhoto}
      uploadLimit={uploadLimit} browse={() => choose("Gallery")}>{shortcuts}</DeviceGallery>;
  }
  return <div className="scrollbar-hidden h-full overflow-y-auto overscroll-contain">
    {shortcuts(() => choose("Gallery"))}
    {!nativePhotos && photos.length > 0 && <PhotoStrip photos={photos} selectPhoto={selectPhoto} />}
  </div>;
}
