import { CompactEncrypt, compactDecrypt, base64url } from "jose";
import { historyPage } from "../lib/mlsTimeline.js";
import { validStickerId } from "../lib/stickerPacks.js";

const maxSize = 8 * 1024 * 1024;
const invalid = () => new Error("Cannot open this snapshot");

export async function collectHistory(db,lock = fn => fn()) {
  const entries = [];
  let cursor;
  for (let page = 0; page < 100; page++) {
    const {rows,older} = await lock(() => historyPage(db,cursor));
    entries.unshift(...rows.filter(row => !row.pendingState && !row.deleted && !row.hidden)
      .map(({userId,timestamp,text,privateFile,media,stickerId,caption}) => {
        const entry = {userId,timestamp,text};
        if (caption !== undefined) entry.caption = caption;
        if (stickerId) entry.stickerId = stickerId;
        if (privateFile) {
          entry.privateFile = privateFile;
          entry.media = {name:media.name,info:{size:media.info.size,mimetype:media.info.mimetype}};
          if (media.kind === "m.sticker") entry.media.kind = media.kind;
        }
        return entry;
      }));
    if (older < 0) break;
    cursor = older;
  }
  return entries;
}

export async function createSnapshot(account,room,entries) {
  const id = crypto.randomUUID();
  const key = crypto.getRandomValues(new Uint8Array(32));
  const bytes = new TextEncoder().encode(JSON.stringify({version:2,account,room,id,entries}));
  try {
    const attachments = entries.filter(row => row.privateFile);
    const ids = [...new Set(attachments.map(row => row.privateFile.id))];
    if (!entries.length || entries.length > 4000 || bytes.length > 6 * 1024 * 1024 - 32768 ||
        ids.length > 400 || attachments.reduce((sum,row) => sum+row.media.info.size,0) > 64*1024*1024) throw invalid();
    const archive = await new CompactEncrypt(bytes).setProtectedHeader({alg:"dir",enc:"A256GCM"}).encrypt(key);
    return {id,archive,ids,code:id+"."+base64url.encode(key)};
  } finally { bytes.fill(0); key.fill(0); }
}

export function archiveId(code) {
  if (typeof code !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.[\w-]{43}$/.test(code)) throw invalid();
  return code.slice(0,36);
}

export async function openSnapshot(account,room,code,archive) {
  const id = archiveId(code);
  if (archive.length > maxSize) throw invalid();
  const key = base64url.decode(code.slice(37));
  let bytes;
  try {
    if (base64url.encode(key) !== code.slice(37)) throw invalid();
    const result = await compactDecrypt(archive,key,{keyManagementAlgorithms:["dir"],contentEncryptionAlgorithms:["A256GCM"]});
    bytes = result.plaintext;
    const value = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    if (![1,2].includes(value.version) || value.id !== id || value.account !== account || value.room !== room ||
        !Array.isArray(value.entries) || value.entries.length > 4000 ||
        !value.entries.every(row => typeof row.userId === "string" && Number.isSafeInteger(row.timestamp) &&
          typeof row.text === "string")) throw invalid();
    for (const row of value.entries) {
      if (row.caption !== undefined && (typeof row.caption !== "string" || row.caption.length > 2000)) throw invalid();
      if (row.stickerId !== undefined && (!validStickerId(row.stickerId) || row.privateFile)) throw invalid();
      if (row.privateFile && (value.version !== 2 || typeof row.media?.name !== "string" ||
          !Number.isSafeInteger(row.media.info?.size) || row.media.info.size < 1 ||
          row.media.info.size > 3*1024*1024 || typeof row.media.info.mimetype !== "string")) throw invalid();
    }
    return value.entries;
  } finally { bytes?.fill(0); key.fill(0); }
}
