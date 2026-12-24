import { ROOM_ICONS } from "../lib/avatars";
import { AvatarTile } from "./Avatar";

export default function RoomIcon({ icon, size = 40, className }) {
  const choice = ROOM_ICONS.find((item) => item.id === icon) || ROOM_ICONS[0];
  return <AvatarTile choice={choice} size={size} className={className} />;
}
