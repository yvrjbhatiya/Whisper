import { packs } from "./stickerPacks.js";

export const stickers = [
  ["😀", "smile happy"], ["🥳", "party celebrate birthday"], ["😂", "laugh funny tears joy lol"],
  ["🥹", "sad tears"], ["😍", "love heart eyes"], ["😎", "cool sunglasses"], ["🤔", "think"],
  ["😭", "cry sad"], ["🙏", "thank thanks pray please"], ["👍", "yes good okay thumbs up"],
  ["❤️", "red heart love"], ["🔥", "fire hot"], ["💯", "hundred perfect"], ["🎉", "party celebrate"],
  ["👀", "eyes look"], ["✨", "sparkle stars"], ["🫶", "heart hands love"], ["😵‍💫", "dizzy"],
  ["☠️", "skull death"], ["🤍", "white heart love"], ["💙", "blue heart love"], ["🫡", "salute"],
  ["🙈", "hide monkey"], ["😺", "cat smile"], ["👋", "hi hello wave"], ["😴", "sleep good night"],
  ["🫂", "hug friend"], ["🤯", "mind blown wow"], ["🙌", "yay hands"], ["🥰", "love happy"],
  ["💪", "strong power"], ["😅", "sweat smile nervous"],
].map(([name, keywords]) => ({
  id: name.codePointAt(0).toString(16), type: "sticker", name, keywords,
}));
export const stickerPacks = [...packs, {
  id: "emoji", name: "Emoji", items: stickers.map(item => ({ ...item, id: "emoji." + item.id })),
}];

const normalize = value => value.toLowerCase().replace(/\ufe0f|\p{Emoji_Modifier}/gu, "").trim();
const index = new Map(stickerPacks.flatMap(pack => pack.items.map(item => [
  item.id, { item, terms: normalize(item.name + " " + item.keywords) },
])));

export function stickerById(id) {
  return index.get(id)?.item;
}

export function recentStickers(ids) {
  return [...new Set(ids.map(id => stickerById(id.includes(".") ? id : "emoji." + id)).filter(Boolean))];
}

export function findStickers(query) {
  const terms = normalize(query).split(/\s+/);
  return [...index.values()].filter(entry => terms.every(term => entry.terms.includes(term))).map(entry => entry.item);
}
