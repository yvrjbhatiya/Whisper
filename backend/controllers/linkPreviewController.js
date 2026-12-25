const dns = require("node:dns/promises");
const net = require("node:net");

const cache = new Map();
const MAX_HTML_BYTES = 256 * 1024;
const CACHE_MS = 10 * 60 * 1000;

function publicAddress(address) {
  const version = net.isIP(address);
  if (version === 4) {
    const octets = address.split(".").map(Number);
    const [a, b] = octets;
    const c = octets[2];
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 0 || b === 2 || b === 168 || (b === 88 && c === 99))) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19 || b === 51)) || (a === 203 && b === 0 && c === 113));
  }
  if (version === 6) {
    const value = address.toLowerCase();
    return !(value === "::" || value === "::1" || value.startsWith("fc") || value.startsWith("fd") || value.startsWith("ff") || value.startsWith("::ffff:") || value.startsWith("2001:db8:") || /^fe[89ab]/.test(value));
  }
  return false;
}

async function validateUrl(value) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port || url.hostname.length > 253) throw new Error("Unsupported link.");
  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".local") || hostname.endsWith(".internal")) throw new Error("Unsupported link.");
  const literal = net.isIP(hostname);
  const addresses = literal ? [{ address: hostname }] : await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) throw new Error("Unsupported link.");
  return url;
}

function readMeta(html, property) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const key = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1];
    if (key?.toLowerCase() !== property.toLowerCase()) continue;
    const content = tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1];
    if (content) return content.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").trim();
  }
  return "";
}

async function fetchPage(url) {
  for (let redirects = 0; redirects <= 2; redirects += 1) {
    const safeUrl = await validateUrl(url.href);
    const response = await fetch(safeUrl, { redirect: "manual", signal: AbortSignal.timeout(4500), headers: { Accept: "text/html", "User-Agent": "WhisperLinkPreview/1.0" } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirects === 2) throw new Error("Preview unavailable.");
      url = new URL(location, safeUrl);
      continue;
    }
    if (!response.ok || !(response.headers.get("content-type") || "").toLowerCase().includes("text/html")) throw new Error("Preview unavailable.");
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Preview unavailable.");
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_HTML_BYTES) { await reader.cancel(); break; }
      chunks.push(value);
    }
    return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
  }
  throw new Error("Preview unavailable.");
}

exports.previewLink = async (req, res) => {
  let url;
  try { url = await validateUrl(String(req.body?.url || "")); }
  catch { return res.status(400).json({ error: "Enter a public web link." }); }
  const key = url.href;
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return res.json(cached.value);
  try {
    const html = await fetchPage(url);
    const title = readMeta(html, "og:title") || html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() || url.hostname;
    const description = readMeta(html, "og:description") || readMeta(html, "description");
    const rawImage = readMeta(html, "og:image");
    let image = "";
    if (rawImage) {
      try { const candidate = new URL(rawImage, url); if (["http:", "https:"].includes(candidate.protocol) && !candidate.username && !candidate.password) image = candidate.href; } catch { /* Invalid preview image is omitted. */ }
    }
    const value = { url: key, hostname: url.hostname, title: title.slice(0, 180), description: description.slice(0, 300), image };
    cache.set(key, { value, expiresAt: Date.now() + CACHE_MS });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
    return res.json(value);
  } catch {
    const value = { url: key, hostname: url.hostname, title: url.hostname, description: "", image: "" };
    return res.json(value);
  }
};
