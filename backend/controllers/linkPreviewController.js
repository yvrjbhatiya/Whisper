const dns = require("node:dns/promises");
const net = require("node:net");
const http = require("node:http");
const https = require("node:https");

const cache = new Map();
const MAX_HTML_BYTES = 256 * 1024;
const CACHE_MS = 10 * 60 * 1000;
const inFlight = new Map();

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
    return /^[23][\da-f]{3}:/i.test(value) && !/^(2001:(0|db8):|2002:|3fff:)/.test(value);
  }
  return false;
}

function parseUrl(value) {
  if (typeof value !== "string" || value.length > 2048) throw new Error("Unsupported link.");
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port || url.hostname.length > 253) throw new Error("Unsupported link.");
  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".local") || hostname.endsWith(".internal")) throw new Error("Unsupported link.");
  url.hash = "";
  const address = hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(address) && !publicAddress(address)) throw new Error("Unsupported link.");
  return url;
}

async function validateUrl(value) {
  const url = parseUrl(value);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const literal = net.isIP(hostname);
  const addresses = literal ? [{ address: hostname, family: literal }] : await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) throw new Error("Unsupported link.");
  return { url, addresses };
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

function requestPage(url, addresses, signal) {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === "https:" ? https : http).get(url, {
      agent: false, signal, maxHeaderSize: 16384,
      autoSelectFamily: false,
      lookup: (_, options, done) => {
        const matching = addresses.filter((item) => !options.family || options.family === item.family);
        if (!matching.length) return done(new Error("No public address."));
        if (options.all) return done(null, matching);
        done(null, matching[0].address, matching[0].family);
      },
      headers: { Accept: "text/html", "Accept-Encoding": "identity", "User-Agent": "WhisperLinkPreview/1.0" },
    }, resolve);
    request.on("error", reject);
  });
}

async function fetchPage(url) {
  const signal = AbortSignal.timeout(4500);
  for (let redirects = 0; redirects <= 2; redirects += 1) {
    const { url: safeUrl, addresses } = await validateUrl(url.href);
    const response = await requestPage(safeUrl, addresses, signal);
    if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
      const location = response.headers.location;
      response.destroy();
      if (!location || redirects === 2) throw new Error("Preview unavailable.");
      url = new URL(location, safeUrl);
      continue;
    }
    if (response.statusCode !== 200 || !(response.headers["content-type"] || "").toLowerCase().includes("text/html") ||
        !["", "identity"].includes(response.headers["content-encoding"] || "")) {
      response.destroy();
      throw new Error("Preview unavailable.");
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response) {
      const remaining = MAX_HTML_BYTES - size;
      chunks.push(chunk.subarray(0, remaining));
      size += chunk.length;
      if (size >= MAX_HTML_BYTES) break;
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  throw new Error("Preview unavailable.");
}

async function buildPreview(url) {
  const key = url.href;
  try {
    const html = await fetchPage(url);
    const title = readMeta(html, "og:title") || html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() || url.hostname;
    const description = readMeta(html, "og:description") || readMeta(html, "description");
    return { url: key, hostname: url.hostname, title: title.slice(0, 180), description: description.slice(0, 300), image: "" };
  } catch {
    return { url: key, hostname: url.hostname, title: url.hostname, description: "", image: "" };
  }
}

exports.previewLink = async (req, res) => {
  let url;
  try { url = parseUrl(req.body?.url); }
  catch { return res.status(400).json({ error: "Enter a public web link." }); }
  const key = JSON.stringify([String(req.user._id), url.href]);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return res.json(cached.value);
  if (!inFlight.has(key)) {
    if (inFlight.size >= 8) return res.status(503).json({ error: "Link previews are busy." });
    const job = buildPreview(url).then((value) => {
      cache.delete(key);
      cache.set(key, { value, expiresAt: Date.now() + CACHE_MS });
      if (cache.size > 300) cache.delete(cache.keys().next().value);
      return value;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, job);
  }
  return res.json(await inFlight.get(key));
};
