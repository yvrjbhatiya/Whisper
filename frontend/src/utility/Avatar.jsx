import { memo } from "react";
import { getAvatar } from "../lib/avatars";

export function AvatarTile({ choice, size, className = "" }) {
  return (
    <span
      aria-hidden="true"
      className={`relative inline-block shrink-0 select-none overflow-hidden rounded-full bg-fog-200 dark:bg-white/10 ${className}`}
      style={{ width: size, height: size }}
    >
      {/* Crop the sheet edges by one pixel to avoid seams at small sizes. */}
      {choice ? (
        <span className="absolute -inset-px bg-no-repeat" style={choice.style} />
      ) : (
        <svg viewBox="0 0 64 64" width="100%" height="100%">
          <rect width="64" height="64" fill="#c9cfe6" />
          <circle cx="32" cy="25" r="11" fill="#fff" opacity=".9" />
          <path d="M10 64 Q10 42 32 42 Q54 42 54 64Z" fill="#fff" opacity=".9" />
        </svg>
      )}
    </span>
  );
}

function Avatar({ avatar, size = 32, className }) {
  return <AvatarTile choice={getAvatar(avatar)} size={size} className={className} />;
}

export default memo(Avatar);
