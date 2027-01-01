const api = "https://api.giphy.com/v1/gifs/";
const pageSize = 15;
const direct = { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" };

export function isGiphyMedia(value) {
  if (typeof value !== "string" || value.length > 2000 ||
      !/^https:\/\/(?:media[0-4]?|i)\.giphy\.com\/media\/(?:v1\.[\w.=-]+\/)?[a-zA-Z0-9]+\/[\w.-]+\.gif(?:\?[^\s#\\]*)?$/.test(value)) return false;
  try { return new URL(value).href === value; } catch { return false; }
}

export function gifLabel(row) {
  if (!row || row.deleted || row.hidden) return "";
  return isGiphyMedia(row.text) || row.media?.info?.mimetype === "image/gif" ||
    row.attachment?.mimeType === "image/gif" ? "GIF" : "";
}

export function creditFor(value) {
  if (typeof value !== "string") return "";
  return /^@[\w.-]{1,64}$/.test(value) || /^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/i.test(value) ? value.slice(0, 100) : "";
}

function rendition(item) {
  const images = item?.images || {};
  const full = [images.downsized, images.original, images.fixed_height].find(image => isGiphyMedia(image?.url));
  const small = [images.fixed_width_small, images.fixed_width, images.fixed_height, full].find(image => isGiphyMedia(image?.url));
  if (!full || !small) return null;
  let source = "";
  try { source = new URL(item.source).hostname; } catch { /* Optional source. */ }
  return {
    url: full.url, preview: small.url, ratio: Math.min(2, Math.max(.5, Number(small.width) / Number(small.height) || 1)),
    title: String(item.title || "GIF").slice(0, 120),
    credit: creditFor("@" + (item.username || item.user?.username || "")) || creditFor(source),
  };
}

export async function requestGifs(key, query, offset, signal) {
  if (!key || query.length > 50 || !Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid GIF request");
  const url = new URL(api + (query ? "search" : "trending"));
  url.search = new URLSearchParams({ api_key: key, limit: pageSize, offset, rating: "pg-13", ...(query && { q: query }) });
  const response = await fetch(url, { ...direct, signal });
  if (response.status === 429) throw new Error("limit");
  if (!response.ok) throw new Error("unavailable");
  const { data, pagination, meta } = await response.json();
  if (meta?.status === 429) throw new Error("limit");
  if (!Array.isArray(data) || data.length > pageSize) throw new Error("unavailable");
  const next = offset + data.length;
  const more = data.length > 0 && (Number.isInteger(pagination?.total_count)
    ? next < pagination.total_count : data.length === pageSize);
  return { items: data.map(rendition), next: more ? next : null };
}

export async function loadGif(url, signal) {
  if (!isGiphyMedia(url)) throw new Error("Invalid GIF link");
  const response = await fetch(url, { ...direct, signal });
  if (response.status === 429) throw new Error("limit");
  if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "image/gif") throw new Error("unavailable");
  const blob = await response.blob();
  if (!/^GIF8[79]a$/.test(await blob.slice(0, 6).text())) throw new Error("unavailable");
  return blob;
}
