import { mediaType } from "./mlsMediaType.js";
import { creditFor, isGiphyMedia } from "./giphy.js";
import { captionable, messageLabel } from "./messageLabel.js";
import { validStickerId } from "./stickerPacks.js";

export class InvalidAction extends Error {}

const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const rowKey = id => ":row:" + id;
const head = async db => await db.read(":history") || {id:":history", page:0, ids:[], unread:0};

function attachment(event) {
  const {media,file} = event;
  const {info,name,kind} = media || {};
  const valid = (part,size) => part && typeof part.id === "string" && idPattern.test(part.id) &&
    !part.url && part.v === "v2" && typeof part.hashes?.sha256 === "string" &&
    typeof part.key?.k === "string" && typeof part.iv === "string" &&
    Number.isInteger(size) && size > 0 && size <= 3 * 1024 * 1024;
  if (!info || !valid(file,info.size) || typeof name !== "string" || !name.trim() || name.length > 256 ||
      typeof info.mimetype !== "string" || info.mimetype.length > 120 ||
      kind !== mediaType(info.mimetype,kind === "m.file" ? "document" : kind === "m.sticker" ? "sticker" : "media") ||
      (info.thumbnail_file && (!valid(info.thumbnail_file,info.thumbnail_info?.size) ||
        info.thumbnail_info.mimetype !== "image/jpeg" || info.thumbnail_info.size > 512*1024)))
    throw new InvalidAction("Invalid encrypted media");
  return {privateFile:file,media:{kind,info,name,voice:media.voice === true,playable:kind !== "m.file"}};
}

export function applyPrivateAction(original, action, sender) {
  if (!original || original.deleted) throw new InvalidAction("Missing message");
  if (action.type === "reaction") {
    if (typeof action.emoji !== "string" || action.emoji.length > 64) throw new InvalidAction("Invalid reaction");
    const reactions = (original.reactions || []).map(item => ({
      emoji:item.emoji, userIds:item.userIds.filter(user => user !== sender),
    })).filter(item => item.userIds.length);
    if (action.emoji) {
      let current = reactions.find(item => item.emoji === action.emoji);
      if (!current) { current = {emoji:action.emoji,userIds:[]}; reactions.push(current); }
      current.userIds.push(sender);
    }
    return {...original,reactions};
  }
  if (original.userId !== sender) throw new InvalidAction("Not the author");
  if (action.type === "delete") return {...original,deleted:true,text:"",caption:undefined,stickerId:undefined,reactions:[],replyTo:null,privateFile:undefined,media:undefined};
  if (action.type === "caption" && captionable(original) && (action.text === "" || validText(action.text))) {
    return {...original,edited:true,caption:action.text, text:original.privateFile ? action.text || original.media.name : original.text};
  }
  if (action.type === "edit" && !original.stickerId && validText(action.text)) {
    if (original.privateFile) return {...original,edited:true,text:action.text,caption:action.text};
    if (!isGiphyMedia(original.text)) return {...original,edited:true,text:action.text,giphyCredit:undefined};
  }
  throw new InvalidAction("Invalid action");
}

function validText(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 2000;
}

async function insertConfirmed(db,index,id,seq,records) {
  index.order ??= index.ids.map(() => 0);
  const pages = [index];
  while (pages[0].page && pages[0].order[0] > seq) {
    const page = await db.read(":page:"+(pages[0].page-1));
    page.order ??= page.ids.map(() => 0);
    pages.unshift(page);
  }
  for (const page of pages) {
    const offset = page.order.findIndex(existing => existing > seq);
    const at = offset < 0 ? page.ids.length : offset;
    page.ids.splice(at,0,id);
    page.order.splice(at,0,seq);
    if (page !== index) records.push(page);
    if (page.ids.length <= 40) break;
    id = page.ids.pop();
    seq = page.order.pop();
    if (page === index) {
      records.push({id:":page:"+page.page,page:page.page,ids:page.ids,order:page.order});
      index.page++;
      index.ids = [id];
      index.order = [seq];
    }
  }
  records.push(index);
}

export async function historyPage(db, page) {
  const latest = await head(db);
  const end = page ?? latest.page * 40 + latest.ids.length;
  const start = Math.max(0,end - 40);
  const first = Math.floor(start / 40);
  const last = Math.floor((end - 1) / 40);
  const ids = [];
  for (let i = first; i <= last; i++) {
    const index = i === latest.page ? latest : await db.read(":page:" + i);
    ids.push(...index.ids.slice(Math.max(0,start - i*40),end - i*40));
  }
  if (page === undefined && latest.pending) ids.push(...latest.pending);
  const keys = ids.map(rowKey);
  const records = db.readMany ? await db.readMany(keys) : await Promise.all(keys.map(key => db.read(key)));
  return {rows:records.map(item => item.row).filter(row => !row.hidden), older:start || -1, unread:latest.unread};
}

export function withReceipts(rows, owner, receipts) {
  if (!receipts?.length) return rows;
  return rows.map(row => {
    if (row.userId !== owner || !row.seq || row.pendingState) return row;
    const through = field => [...new Set(receipts.filter(item => item[field] >= row.seq).map(item => item.user))];
    return {...row,deliveredTo:through("delivered"),readBy:through("read")};
  });
}

export function privateTimeline({me, peerName, names, report, current, update, preview = () => {}}) {
  let latestId, label, positions;
  const showLabel = () => preview(label?.userId ? withReceipts([label], me, positions)[0] : label);
  const latest = index => index.pending?.at(-1) || index.ids.at(-1);
  const publishLabel = (id, row) => {
    latestId = id;
    const kind = row?.media?.kind;
    const text = !row || row.hidden ? "" : row.deleted ? "Message deleted" : messageLabel(row) ||
      (kind ? ({"m.image":"Photo","m.video":"Video","m.audio":"Audio"})[kind] || "Document" : row.text);
    label = text ? {text:text.slice(0,160),timestamp:row.timestamp} : null;
    if (label && row.userId === me && !row.deleted) {
      Object.assign(label, {userId:me, seq:row.seq, pendingState:row.pendingState});
    }
    showLabel();
  };
  return {
    updateReceipts(receipts) {
      positions = receipts;
      if (label?.userId) showLabel();
    },
    async prepare(db,body,id,sender,remote = false,seq = 0) {
      const event = JSON.parse(body);
      const mine = sender === me;
      const local = mine && !remote;
      const records = [];
      const remove = [];
      const ignore = {records,remove,publish() {}};
      let row, count, files, newest;
      if (event?.version !== 1 || !idPattern.test(id)) throw new InvalidAction("Unknown message version");
      const sticker = event.type === "sticker";
      const message = sticker || event.type === "text" || event.type === "media";
      if (message) {
        const valid = sticker ? validStickerId(event.stickerId) &&
          Object.keys(event).every(key => ["type","stickerId","reply","forwarded","version","caption"].includes(key)) : validText(event.text);
        if (!valid || await db.read(rowKey(id)) || (event.reply && !idPattern.test(event.reply)))
          throw new InvalidAction("Invalid message");
        row = {_id:id, clientMessageId:id, userId:sender, user:mine ? "You" : names?.[sender] || peerName,
          authenticated:true, text:sticker ? "Sticker" : event.text, forwarded:event.forwarded === true,
          timestamp:Date.now(), seq:local ? undefined : seq, pendingState:local ? "pending" : undefined};
        if (sticker) row.stickerId = event.stickerId;
        if (event.type === "text" && isGiphyMedia(event.text)) {
          row.giphyCredit = creditFor(event.giphyCredit);
          if (Number.isFinite(event.gifRatio) && event.gifRatio >= .5 && event.gifRatio <= 2)
            row.gifRatio = event.gifRatio;
        }
        if (event.type === "media") {
          Object.assign(row,attachment(event));
          files = {file:row.privateFile,thumbnail:row.media.info.thumbnail_file};
          if (local) row.pendingState = "uploading";
        }
        if (event.caption !== undefined) {
          if (!captionable(row) || !validText(event.caption)) throw new InvalidAction("Invalid caption");
          row.caption = event.caption;
        }
        if (event.reply) {
          const original = (await db.read(rowKey(event.reply)))?.row;
          row.replyTo = {id:event.reply,user:original?.user || peerName,text:messageLabel(original) || "Quoted message unavailable"};
        }
        const index = await head(db);
        delete index.hiddenFromHome;
        if (!mine) {
          index.received = seq;
          if (!current()) count = ++index.unread;
        }
        if (local) {
          (index.pending ??= []).push(id);
          records.push(index);
        } else await insertConfirmed(db,index,id,seq,records);
        newest = latest(index);
        if (local && !event.forwarded && !files && !sticker && event.giphyCredit === undefined) {
          const draft = await db.read(":draft");
          if (draft?.text.trim() === event.text) remove.push(":draft");
        }
      } else {
        if (!idPattern.test(event.target)) throw new InvalidAction("Invalid target");
        const original = (await db.read(rowKey(event.target)))?.row;
        if (!local && (!original || original.deleted || original.hidden)) return ignore;
        try { row = applyPrivateAction(original,event,sender); }
        catch (error) { if (local) throw error; return ignore; }
      }
      records.push({id:rowKey(row._id),row});
      return {records,remove,files,publish() {
        if (message ? newest === row._id : latestId === row._id) publishLabel(row._id, row);
        if (count !== undefined) report(count);
        update(row,message);
      }};
    },
    async stale(db,id) {
      const record = await db.read(rowKey(id));
      const job = await db.read(id);
      if (!job) return;
      const blocked = {...job,id:":blocked:"+id};
      if (!record) return db.commit([blocked],[id]);
      const row = {...record.row,pendingState:"failed",pendingError:"Membership changed. Saved on this device."};
      await db.commit([blocked,{...record,row}],[id]);
      if (latestId === id) publishLabel(id,row);
      update(row,false);
    },
    async confirm(db,id,seq = 0) {
      const record = await db.read(rowKey(id));
      if (record?.row.userId !== me || !record.row.pendingState) return db.finish(id);
      const row = {...record.row,seq,pendingState:undefined};
      const index = await head(db);
      const records = [{id:record.id,row}];
      if (index.pending?.includes(id)) {
        index.pending = index.pending.filter(other => other !== id);
        await insertConfirmed(db,index,id,seq,records);
      }
      await db.commit(records,[id,":upload:"+id]);
      if (latestId === id || latest(index) !== latestId) {
        const last = latest(index);
        publishLabel(last, last === id ? row : last && (await db.read(rowKey(last)))?.row);
      }
      update(row,false);
    },
    async opened(db) {
      const index = await head(db);
      if (index.unread || index.hiddenFromHome) await db.save({...index,unread:0,hiddenFromHome:false});
      if (index.hiddenFromHome) publishLabel(null,null);
      report(0);
    },
    async deleteForMe(db, clearSource) {
      const index = await head(db);
      if (index.pending?.length || (await db.load()).length) {
        throw Object.assign(new Error("Send or retry pending messages before deleting this chat."), {code:"pending_messages"});
      }
      await clearSource();
      await db.clearTimeline({id:":history",page:0,ids:[],unread:0,hiddenFromHome:true});
      latestId = undefined;
      label = null;
      preview({hiddenFromHome:true});
      report(0);
    },
    async hide(db,id) {
      const record = await db.read(rowKey(id));
      if (!record) return;
      record.row = {...record.row,hidden:true,text:"",caption:undefined,stickerId:undefined,reactions:[],replyTo:null,privateFile:undefined,media:undefined};
      await db.save(record);
      if (id === latestId) publishLabel(id, record.row);
      update(record.row,false);
    },
    async unread(db) {
      const index = await head(db);
      const id = latest(index);
      positions = (await db.read(":receipts"))?.receipts;
      if (index.hiddenFromHome) {
        label = null;
        preview({hiddenFromHome:true});
      }
      else publishLabel(id, id && (await db.read(rowKey(id)))?.row);
      report(index.unread);
    },
  };
}
