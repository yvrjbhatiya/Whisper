import { FiUsers, FiStar, FiZap, FiHeart, FiCoffee, FiMusic, FiCompass, FiSun, FiMoon, FiBriefcase, FiBookOpen, FiSmile } from "react-icons/fi";

// These icons are for rooms and are separate from personal avatars.
export const ROOM_ICONS = [
  { id: "users", label: "People", Icon: FiUsers, color: "#6658ca", background: "#ece9ff" },
  { id: "star", label: "Star", Icon: FiStar, color: "#ad6800", background: "#fff1c9" },
  { id: "bolt", label: "Lightning", Icon: FiZap, color: "#aa5600", background: "#ffead4" },
  { id: "heart", label: "Heart", Icon: FiHeart, color: "#b53b62", background: "#ffe5ec" },
  { id: "coffee", label: "Coffee", Icon: FiCoffee, color: "#86533b", background: "#f6e8dd" },
  { id: "music", label: "Music", Icon: FiMusic, color: "#9a4baf", background: "#f5e5fa" },
  { id: "compass", label: "Compass", Icon: FiCompass, color: "#207e75", background: "#d9f5ed" },
  { id: "sun", label: "Sun", Icon: FiSun, color: "#ad6b00", background: "#fff1cc" },
  { id: "moon", label: "Moon", Icon: FiMoon, color: "#4860a4", background: "#e2eaff" },
  { id: "briefcase", label: "Work", Icon: FiBriefcase, color: "#496c8d", background: "#e1edf7" },
  { id: "book", label: "Book", Icon: FiBookOpen, color: "#2b7957", background: "#dff4e7" },
  { id: "smile", label: "Smile", Icon: FiSmile, color: "#a26b00", background: "#fff0c9" },
];

export default function RoomIcon({ icon, size = 40, className = "" }) {
  const choice = ROOM_ICONS.find((item) => item.id === icon) || ROOM_ICONS[0];
  const Icon = choice.Icon;
  return <span aria-hidden="true" className={`inline-grid shrink-0 place-items-center rounded-xl ${className}`} style={{ width: size, height: size, backgroundColor: choice.background, color: choice.color }}><Icon size={Math.round(size * 0.46)} /></span>;
}
