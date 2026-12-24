import people from "../images/people.webp";
import animals from "../images/animals.webp";

// Each sheet has four columns and three rows. IDs are persisted on the server.
function choices(sheet, tiles) {
  return tiles.map(([id, label], index) => ({
    id,
    label,
    style: {
      backgroundImage: `url("${sheet}")`,
      backgroundSize: "400% 300%",
      backgroundPosition: `${(index % 4) * 100 / 3}% ${Math.floor(index / 4) * 50}%`,
    },
  }));
}

export const AVATARS = choices(people, [
  ["fox", "Indigo sweater"],
  ["cat", "Brunette with hoops"],
  ["panda", "Yellow hoodie"],
  ["bear", "Lime curls"],
  ["owl", "Pink headband"],
  ["robot", "Beard and green shirt"],
  ["astronaut", "Burgundy twists"],
  ["penguin", "Auburn waves"],
  ["alien", "Black glasses"],
  ["rabbit", "Copper bob"],
  ["lion", "Curly hair and glasses"],
  ["ghost", "Lavender hair"],
]);

export const ROOM_ICONS = choices(animals, [
  ["users", "Fox"],
  ["star", "Cat"],
  ["bolt", "Panda"],
  ["heart", "Bear"],
  ["coffee", "Owl"],
  ["music", "Penguin"],
  ["compass", "Rabbit"],
  ["sun", "Lion"],
  ["moon", "Dog"],
  ["briefcase", "Frog"],
  ["book", "Koala"],
  ["smile", "Tiger"],
]);

export const getAvatar = (id) => AVATARS.find((avatar) => avatar.id === id);
