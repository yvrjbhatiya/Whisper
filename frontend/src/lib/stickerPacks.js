import { occasionPacks } from "./occasionStickers.js";

const expressions = [
  ["hi", "Hello", "👋", "hi hey welcome wave bye goodbye good morning namaste"],
  ["haha", "Laugh", "😂", "haha funny happy laugh lol joy tears 🤣 😆 😀"],
  ["love", "Love", "❤️", "heart kiss hugs cute 🥰 😍 🫶"],
  ["sad", "Sad", "😭", "cry tears sorry sad upset miss you 😢 🥹"],
  ["wow", "Wow", "😮", "wow surprised shocked omg what amazed 🤯 😲"],
  ["cool", "Cool", "😎", "cool chill sunglasses swag nice awesome"],
  ["sleep", "Sleep", "😴", "sleep tired good night sleepy bed zzz 💤"],
  ["yay", "Celebrate", "🥳", "party birthday yay celebrate happy congratulations congrats 🎉 🙌"],
  ["angry", "Angry", "😡", "angry mad rage no annoyed 😤 😠"],
  ["thanks", "Thank you", "🙏", "thanks please grateful thank you flowers shukriya 🌷"],
  ["hmm", "Thinking", "🤔", "think curious hmm doubt why question confused ❓"],
  ["ok", "Okay", "👍", "yes ok okay perfect good sure agree done great 💯 ✅ 👌"],
];

function pack(id, name, keywords) {
  return {
    id, name, items: expressions.map(([key, label, emoji, words]) => ({
      id: id + "." + key, name: name + " " + label, emoji, type: "sticker",
      keywords: [name, keywords, label, emoji, words].join(" ").toLowerCase(),
      url: "/stickers/" + id + "/" + key + ".webp",
    })),
  };
}

export const packs = [
  ...occasionPacks,
  pack("mochi", "Mochi", "cat kitten kitty orange ginger 🐱 🐈"),
  pack("sprout", "Sprout", "frog green froggy leaf 🌱 🐸"),
];

export function validStickerId(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,31}\.[a-z0-9][a-z0-9-]{0,47}$/.test(value);
}
