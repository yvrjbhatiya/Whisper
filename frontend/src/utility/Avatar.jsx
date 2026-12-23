import { memo, useId } from "react";
import { getAvatar } from "../lib/avatars";

// Shows the picked avatar. Until one is known (still loading, or never chosen)
// it shows a neutral silhouette instead of initials.
function Avatar({ avatar, size = 32, className = "" }) {
  const picked = getAvatar(avatar);
  const uid = useId().replace(/:/g, "");
  const depth = `avatar-depth-${uid}`;
  const shade = `avatar-shade-${uid}`;

  if (picked) {
    return (
      <span
        aria-hidden="true"
        className={`inline-block shrink-0 select-none overflow-hidden rounded-full ${className}`}
        style={{ width: size, height: size, background: picked.bg,}}
      >
        <svg viewBox="0 0 64 64" width="100%" height="100%" role="img" aria-label={picked.label}>
          <defs><filter id={depth} x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="2" stdDeviation="1.4" floodColor="#553b43" floodOpacity=".2" /></filter><radialGradient id={shade} cx="32%" cy="20%" r="82%"><stop offset="0" stopColor="#fff" stopOpacity=".24" /><stop offset=".55" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#6c4652" stopOpacity=".16" /></radialGradient></defs>
          <g filter={`url(#${depth})`}>{picked.art}</g>
          <circle cx="32" cy="32" r="32" fill={`url(#${shade})`} />
          <path d="M13 18 Q18 9 28 8" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".24" />
        </svg>
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 select-none overflow-hidden rounded-full ${className}`}
      style={{ width: size, height: size, background: "#c9cfe6" }}
    >
      <svg viewBox="0 0 64 64" width="100%" height="100%">
        <circle cx="32" cy="25" r="11" fill="#fff" opacity=".9" />
        <path d="M10 64 Q10 42 32 42 Q54 42 54 64Z" fill="#fff" opacity=".9" />
      </svg>
    </span>
  );
}

// memo: skip redrawing the SVG unless the avatar or size actually changes.
export default memo(Avatar);
