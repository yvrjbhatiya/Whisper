const key = (kind, id, scope = "") => ({ kind, id: String(id), scope });
const record = (kind, id, data, { scope = "", order = 0, tag = "", preserve = false } = {}) =>
  ({ ...key(kind, id, scope), data, order, tag: String(tag), preserve });
const time = (value) => Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;

export async function openRepository(adapter, account, proposedGeneration) {
  if (typeof account !== "string" || !account) throw new Error("A local account is required.");
  const { generation } = await adapter.openAccount({ account, generation: proposedGeneration });
  let closed = false;

  async function apply(operations) {
    if (closed) throw new Error("This local account was signed out.");
    const data = await adapter.apply({ account, generation, ...operations });
    if (closed) throw new Error("This local account was signed out.");
    return data.applied === false ? null : data.values;
  }

  const list = async (filter) => (await apply({ reads: [filter] }))[0];
  const get = async (filter) => (await list(filter))[0] ?? null;

  function messageWrites(room, messages, preserve = false) {
    const puts = [];
    const deletes = [];
    for (const message of messages) {
      if (!message?._id || message.room !== room || message.pendingState) continue;
      const id = String(message._id);
      const mine = String(message.userId) === account;
      const order = time(message.timestamp);
      puts.push({ ...record("message", id, message, { scope: room, order, tag: mine ? message.clientMessageId || "" : "", preserve }),
        mergeMessage: !preserve });
      if (!preserve && mine && message.clientMessageId)
        deletes.push(key("pending", message.clientMessageId, room));
      if (message.deleted) {
        if (!preserve) deletes.push(key("attachment", id, room));
      } else if (message.attachment?.id || message.voice?.id) {
        const file = message.attachment?.id ? message.attachment : message.voice;
        puts.push(record("attachment", id, {
          ...file, messageId: id, room, type: message.attachment?.id ? "attachment" : "voice",
        }, { scope: room, order, preserve }));
      }
    }
    return { puts, deletes };
  }

  return {
    close() { closed = true; },
    async readInbox({ withCursor = false } = {}) {
      const [conversations, profiles, requests, pending, sync] = await apply({
        reads: [{ kind: "conversation" }, { kind: "profile" }, { kind: "request", scope: "" }, { kind: "pending" },
          ...(withCursor ? [key("sync", "chat")] : [])],
      });
      return { conversations, profiles, requests, pending, ...(withCursor && { cursor: sync[0]?.cursor ?? null }) };
    },
    replaceConversations(conversations) {
      return apply({ deletes: [{ kind: "conversation" }], puts: conversations.filter((row) => row?.name)
        .map((row) => record("conversation", row.name, row)) });
    },
    saveProfiles(profiles) {
      return apply({ puts: profiles.filter((row) => row?.id)
        .map((row) => record("profile", row.id, row)) });
    },
    removeProfile(id) {
      return apply({ deletes: [key("profile", id)] });
    },
    replaceRequests(requests) {
      return apply({ deletes: [{ kind: "request" }], puts: requests.filter((row) => row?.id || row?.room || row?.name)
        .map((row, order) => record("request", row.id || row.room || row.name, row, { order })) });
    },
    async recentMessages(room, limit = 40) {
      const rows = await list({ kind: "message", scope: room, limit, newest: true });
      return rows.reverse();
    },
    readSearchBatch(rooms, limit, before) {
      return apply({ reads: rooms.map((scope) => ({
        kind: "message", scope, limit, newest: true,
        ...(before && { before: [time(before.timestamp), String(before._id)] }),
      })) });
    },
    async olderMessages(room, before, limit = 40) {
      const rows = await list({ kind: "message", scope: room, limit: limit + 1, newest: true,
        before: [time(before.timestamp), String(before._id)] });
      return { messages: rows.slice(0, limit).reverse(), nextCursor: rows.length > limit ? "local" : null };
    },
    async readHistoryPage(room, before) {
      const checkpoint = await get(key("checkpoint", before ? `history:${before}` : "history", room));
      if (!checkpoint?.ids) return null;
      const rows = await apply({ reads: checkpoint.ids.map((id) => key("message", id, room)) });
      if (rows.some((row) => !row.length)) return null;
      return { messages: rows.flat(), nextCursor: checkpoint.nextCursor };
    },
    messagesByClientId(clientId) {
      return list({ kind: "message", tag: String(clientId) });
    },
    messageStatus(message) {
      if (message.pendingState) return message.pendingState;
      if (String(message.userId) !== account) return "received";
      if (message.readBy?.some((id) => String(id) !== account)) return "read";
      if (message.deliveredTo?.some((id) => String(id) !== account)) return "delivered";
      return "sent";
    },
    async recordReceipt(room, id, field, recipient) {
      if (field !== "readBy" && field !== "deliveredTo") throw new Error("Invalid receipt type.");
      const previous = await get(key("message", id, room));
      if (!previous || previous[field]?.some((value) => String(value) === String(recipient))) return;
      const message = { ...previous, [field]: [...previous[field] || [], recipient] };
      const [row] = messageWrites(room, [message]).puts;
      return apply({ puts: [{ ...row, existing: true }] });
    },
    attachments(room) { return list({ kind: "attachment", scope: room }); },
    async invalidatedAttachments(rooms, changes) {
      const reads = [...rooms].map((scope) => ({ kind: "attachment", scope }));
      for (const { message } of changes) {
        if (message.deleted && !rooms.has(message.room)) reads.push(key("attachment", message._id, message.room));
      }
      if (!reads.length) return [];
      const matches = await apply({ reads });
      return [...new Set(matches.flat().map((file) => file.id))];
    },
    saveMessages(room, messages, { preserve = false, complete = false, checkpoint, before } = {}) {
      const { puts, deletes } = messageWrites(room, messages, preserve);
      if (complete) deletes.unshift({ kind: "message", scope: room }, { kind: "attachment", scope: room });
      if (checkpoint) puts.push(record("checkpoint", before ? `history:${before}` : "history",
        { ...checkpoint, ids: messages.filter((row) => row?._id && row.room === room && !row.pendingState).map((row) => String(row._id)) }, { scope: room }));
      return apply({ puts, deletes });
    },
    removeHistory(room) {
      return apply({ deletes: ["message", "attachment", "checkpoint"].map((kind) => ({ kind, scope: room })) });
    },
    clearHistories() {
      return apply({ deletes: ["message", "attachment", "checkpoint"].map((kind) => ({ kind })) });
    },
    async applyChatSync(previous, page, staleRooms) {
      const compare = { ...key("sync", "chat"), cursor: previous.cursor };
      const puts = [record("sync", "chat", { cursor: page.cursor, guards: page.guards || previous.guards })];
      const deletes = [];
      if (page.reset) {
        deletes.push(...["message", "attachment", "checkpoint", "profile"].map((kind) => ({ kind })));
      }
      if (page.reset || page.replaceRooms) deletes.push({ kind: "conversation" });
      if (page.requests) deletes.push({ kind: "request" });
      for (const room of staleRooms) {
        deletes.push(...["message", "attachment", "checkpoint"].map((kind) => ({ kind, scope: room })));
      }
      if (!page.reset && !page.replaceRooms) {
        for (const room of page.revokedNames || []) deletes.push(key("conversation", room));
      }
      puts.push(...page.rooms.map((room) => record("conversation", room.name, room)));
      puts.push(...page.profiles.map((profile) => record("profile", profile.id, profile)));
      deletes.push(...page.removedProfiles.map((id) => key("profile", id)));
      if (page.requests) puts.push(...page.requests.map((request, order) => record("request", request.name, request, { order })));
      for (const { message, append } of page.messages || []) {
        const writes = messageWrites(message.room, [message]);
        puts.push(...writes.puts.map((row) => !append ? { ...row, existing: true } : row));
        deletes.push(...writes.deletes);
      }
      if (page.head) {
        const { room, messages, nextCursor } = page.head;
        const writes = messageWrites(room, messages);
        puts.push(...writes.puts, record("checkpoint", "history", {
          ids: messages.map((message) => String(message._id)), nextCursor, savedAt: Date.now(),
        }, { scope: room }));
        deletes.push(...writes.deletes);
      }
      return (await apply({ compare, puts, deletes })) !== null;
    },
    async chatSyncState() { return (await get(key("sync", "chat"))) ?? { cursor: null, guards: {} }; },
    async readSyncedTimeline(room, ids) {
      const [recent, ...existing] = await apply({
        reads: [{ kind: "message", scope: room, limit: 40, newest: true }, ...ids.map((id) => key("message", id, room))],
      });
      return { recent: recent.reverse(), existing: existing.flat() };
    },
    putPending(message, nextAttemptAt = 0) {
      if (!message?.room || !message.clientMessageId || !message.pendingState || String(message.userId) !== account)
        throw new Error("Invalid pending message.");
      return apply({ puts: [record("pending", message.clientMessageId, message,
        { scope: message.room, tag: message.pendingState, order: nextAttemptAt })] });
    },
    pendingByStatus(status, limit = 100) {
      return list({ kind: "pending", tag: status, limit });
    },
    async hasPendingInRoom(room) {
      return (await list({ kind: "pending", scope: room, limit: 1 })).length > 0;
    },
    removePending(room, clientId) {
      return apply({ deletes: [key("pending", clientId, room)] });
    },
    outboxEntries() { return list({ kind: "outbox", scope: "" }); },
    outboxMedia(id) { return list({ kind: "outbox-media", scope: id }); },
    async outboxLease(owner, now, until) {
      if (closed) return { acquired: false };
      return adapter.outboxLease({ account, generation, owner, now, until });
    },
    enqueueOutbox(entries) {
      const puts = entries.flatMap(({ job, chunks }) => [
        { ...record("outbox", job.id, job, { order: job.queuedAt, preserve: true }), queueOrder: true },
        ...chunks.map((base64, index) => record("outbox-media", index, { base64 }, { scope: job.id, order: index, preserve: true })),
      ]);
      return apply({ puts, deletes: entries.map(({ job }) => key("pending", job.id, job.room)) });
    },
    updateOutbox(job) {
      return apply({ puts: [{ ...record("outbox", job.id, job, { order: job.sequence ?? job.queuedAt }), existing: true }] });
    },
    finishOutbox(job, message) {
      const { puts, deletes } = messageWrites(job.room, message ? [message] : []);
      if (job.command.kind === "hide" || job.command.kind === "delete") {
        deletes.push(...["message", "attachment", "checkpoint"].map((kind) => ({ kind, scope: job.room })));
      }
      deletes.push(key("outbox", job.id), { kind: "outbox-media", scope: job.id });
      return apply({ puts, deletes });
    },
    discardOutbox(job) {
      return apply({ deletes: [key("outbox", job.id), { kind: "outbox-media", scope: job.id }] });
    },
    getCheckpoint(scope, name) { return get(key("checkpoint", name, scope)); },
    setCheckpoint(scope, name, data) {
      return apply({ puts: [record("checkpoint", name, data, { scope })] });
    },
  };
}
