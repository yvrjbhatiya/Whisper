import { sessionCodec, prepareMedia } from "../lib/mlsMedia.js";
import { cachedCiphertext } from "../lib/mlsMediaCache.js";
import { validId } from "./wire.js";

const max = 3 * 1024 * 1024;

async function sealMedia(source,mode,signal,codec) {
  const {upload,media,file} = await prepareMedia(source,mode,signal,codec);
  file.id = crypto.randomUUID();
  if (media.info.thumbnail_file) media.info.thumbnail_file.id = crypto.randomUUID();
  return {upload,media,file};
}

export function mediaTransport({base,scope,signal,authorize,progress,getUpload}) {
  const codec = sessionCodec(signal);
  const path = id => {
    if (!validId(id)) throw new Error("Invalid file ID");
    return base+"/media/"+id;
  };
  const cache = (id,value) => cachedCiphertext(scope,id,value).catch(() => null);
  const pending = new Map();
  // Bound network buffers. sessionCodec still serializes the shared worker.
  const waiting = [];
  let active = 0;
  async function downloadSlot(run) {
    if (active >= 2) await new Promise(resolve=>waiting.push(resolve));
    else active++;
    try {
      signal.throwIfAborted();
      return await run();
    } finally {
      if (waiting.length) waiting.shift()();
      else active--;
    }
  }
  async function check(file,ciphertext) {
    if (!validId(file?.id) || !ciphertext?.size || ciphertext.size > max || typeof file.hashes?.sha256 !== "string")
      throw new Error("Invalid attachment");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256",await ciphertext.arrayBuffer()));
    const expected = btoa(String.fromCharCode(...digest)).replace(/=+$/,"");
    if (expected !== file.hashes.sha256.replace(/=+$/,"")) throw new Error("Attachment digest mismatch");
  }
  async function decode(file,ciphertext) {
    await check(file,ciphertext);
    const descriptor = {...file};
    delete descriptor.id;
    return (await codec(ciphertext,JSON.stringify(descriptor),signal)).bytes;
  }
  async function put(file,blob,connection,report) {
    await check(file,blob);
    const token = await authorize();
    signal.throwIfAborted();
    connection.throwIfAborted();
    await new Promise((resolve,reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT",path(file.id));
      xhr.timeout = 60000;
      xhr.setRequestHeader("Content-Type","application/octet-stream");
      xhr.setRequestHeader("Authorization","Bearer "+token);
      const abort = () => xhr.abort();
      signal.addEventListener("abort",abort,{once:true});
      connection.addEventListener("abort",abort,{once:true});
      xhr.upload.onprogress = event => report(event.loaded);
      xhr.onloadend = () => {
        signal.removeEventListener("abort",abort);
        connection.removeEventListener("abort",abort);
        if (xhr.status === 200 || xhr.status === 201) resolve();
        else reject(new Error("Encrypted upload failed"));
      };
      xhr.send(blob);
    });
    await cache(file.id,blob);
  }
  async function read(file,size,archive,localOnly) {
    signal.throwIfAborted();
    const live = path(file.id);
    if (archive && !validId(archive)) throw new Error("Invalid archive");
    const url = archive ? base+"/backup/"+archive+"/file/"+file.id : live;
    const hit = !archive && await cache(file.id);
    if (hit) {
      try { return await decode(file,hit); }
      catch (error) {
        if (!signal.aborted) await cache(file.id,null);
        throw error;
      }
    }
    if (localOnly) return null;
    const token = await authorize();
    const response = await fetch(url,{cache:"no-store",redirect:"error",credentials:"omit",
      signal:AbortSignal.any([signal,AbortSignal.timeout(60000)]),headers:{Authorization:"Bearer "+token}});
    if (!response.ok || response.headers.get("Content-Type") !== "application/octet-stream" ||
        Number(response.headers.get("Content-Length")) !== size || size > max || !response.body)
      throw new Error("Attachment unavailable");
    const parts = [];
    const reader = response.body.getReader();
    let total = 0;
    try {
      for (;;) {
        const {done,value} = await reader.read();
        if (done) break;
        total += value.length;
        if (total > size) throw new Error("Invalid attachment length");
        parts.push(value);
      }
    } finally { await reader.cancel(); }
    if (total !== size) throw new Error("Incomplete download");
    const blob = new Blob(parts,{type:"application/octet-stream"});
    const bytes = await decode(file,blob);
    if (!archive) await cache(file.id,blob);
    return bytes;
  }
  return {
    seal:(file,mode) => sealMedia(file,mode,signal,codec),
    async upload(id,files,data,connection = signal) {
      const parts = files.thumbnail ? ["thumbnail","file"] : ["file"];
      const total = parts.reduce((n,key)=>n+data[key].size,0);
      const loaded = {file:0,thumbnail:0};
      let last = -1;
      const results = await Promise.allSettled(parts.map(key=>put(files[key],data[key],connection,bytes=>{
        loaded[key] = Math.max(loaded[key],bytes);
        const percent = Math.min(99,Math.round((loaded.file+loaded.thumbnail)*100/total));
        if (percent === last) return;
        last = percent;
        progress(id,percent);
      })));
      const failed = results.find(result=>result.status==="rejected");
      if (failed) throw failed.reason;
      progress(id,100);
    },
    async download(row,small = false,archive,localOnly = false) {
      const info = row.media.info;
      const file = small ? info.thumbnail_file : row.privateFile;
      const {size,mimetype} = small ? info.thumbnail_info : info;
      const key = JSON.stringify([file,size,mimetype,archive,localOnly]);
      if (!pending.has(key)) {
        const job = downloadSlot(async () => {
          const queued = !archive && row.pendingState && await getUpload?.(row._id);
          const bytes = queued ? await decode(file,small ? queued.thumbnail : queued.file)
            : await read(file,size,archive,localOnly);
          if (!bytes) return null;
          try {
            signal.throwIfAborted();
            if (bytes.length !== size) throw new Error("Wrong length");
            return new Blob([bytes],{type:mimetype});
          } finally { bytes.fill(0); }
        }).finally(() => pending.delete(key));
        pending.set(key,job);
      }
      return pending.get(key);
    },
  };
}
