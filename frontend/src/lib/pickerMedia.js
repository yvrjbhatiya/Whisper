const files = import.meta.glob("../assets/reactions/*.{gif,png}", { eager: true, query: "?url", import: "default" });
export const gifs = [
  ["hello", "hi hey welcome wave good morning"],
  ["love-you", "heart kiss romance happy"],
  ["haha", "laugh lol funny smile happy"],
  ["wow", "surprise shocked omg"],
  ["thanks", "thank you grateful appreciate"],
  ["yay", "party happy celebrate congratulations birthday"],
  ["miss-you", "sad cry tears"],
  ["night", "sleep tired good night sweet dreams"],
  ["okay", "ok sure yes agree thumbs up"],
  ["oops", "sorry awkward surprise"],
  ["hugs", "hug warm love cuddle"],
  ["lets-go", "cheer excited dance party"],
].map(([id, words]) => ({
  id, type: "gif", name: id.replaceAll("-", " "), keywords: id.replaceAll("-", " ") + " " + words,
  url: files["../assets/reactions/" + id + ".gif"], still: files["../assets/reactions/" + id + ".png"],
}));

export { stickers } from "./stickers";

export async function pickerFile(item) {
  if (item.type === "gif") {
    const result = await fetch(item.url, { credentials: "omit", cache: "force-cache" });
    if (!result.ok) throw new Error("GIF unavailable");
    const blob = await result.blob();
    if (!/^GIF8[79]a$/.test(await blob.slice(0, 6).text())) throw new Error("Invalid GIF");
    return new File([blob], item.id + ".gif", { type: "image/gif" });
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d");
  ctx.font = '178px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "#0003";
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 4;
  ctx.fillText(item.name, 128, 130, 220);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Sticker unavailable");
  return new File([blob], "sticker.png", { type: "image/png" });
}
