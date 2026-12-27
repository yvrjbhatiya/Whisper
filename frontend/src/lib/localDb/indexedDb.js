import { mergeCanonicalMessage } from "../messageState.js";

const VERSION = 2;

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function walk(source, range, direction, visit) {
  return new Promise((resolve, reject) => {
    const request = source.openCursor(range, direction);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || visit(cursor) === false) resolve();
      else cursor.continue();
    };
  });
}

const prefixRange = (prefix) => IDBKeyRange.bound(prefix, [...prefix, []], false, true);

export function indexedDbAdapter(name = "whisper-local") {
  let connection;
  let opening;

  function open() {
    if (connection) return Promise.resolve(connection);
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = indexedDB.open(name, VERSION);
        let blocked = false;
        request.onupgradeneeded = ({ oldVersion }) => {
          const db = request.result;
          if (oldVersion < 1) {
            db.createObjectStore("accounts", { keyPath: "account" });
            const rows = db.createObjectStore("records", { keyPath: ["account", "kind", "scope", "id"] });
            rows.createIndex("timeline", ["account", "kind", "scope", "order", "id"]);
          }
          if (oldVersion < 2) {
            request.transaction.objectStore("records").createIndex("tag", ["account", "kind", "tag", "order", "scope", "id"]);
          }
        };
        request.onblocked = () => {
          blocked = true;
          reject(new Error("Close other Whisper tabs to finish updating local storage."));
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          if (blocked) {
            db.close();
            return;
          }
          connection = db;
          db.onversionchange = db.onclose = () => {
            db.close();
            if (connection === db) connection = undefined;
          };
          resolve(db);
        };
      }).finally(() => { opening = undefined; });
    }
    return opening;
  }

  async function transaction(mode, action) {
    const db = await open();
    const tx = db.transaction(["accounts", "records"], mode);
    const finished = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error("Local storage transaction was aborted."));
    });
    try {
      const [data] = await Promise.all([action(tx.objectStore("accounts"), tx.objectStore("records")), finished]);
      return data;
    } catch (error) {
      try { tx.abort(); } catch { /* empty */ }
      throw error;
    }
  }

  return {
    openAccount: ({ account, generation }) => transaction("readwrite", async (accounts) => {
      const stored = await result(accounts.get(account));
      if (!stored) accounts.add({ account, generation });
      return { generation: stored?.generation ?? generation };
    }),
    purge: ({ account, preservePending }) => transaction("readwrite", (accounts, rows) => {
      accounts.delete(account);
      return walk(rows, prefixRange([account]), "next", (cursor) => {
        if (!preservePending || !["outbox", "outbox-media", "outbox-sequence", "pending"].includes(cursor.key[1])) cursor.delete();
      });
    }),
    apply: ({ account, generation, reads = [], deletes = [], puts = [], compare }) =>
      transaction(deletes.length || puts.length ? "readwrite" : "readonly", async (accounts, rows) => {
        const stored = await result(accounts.get(account));
        if (stored?.generation !== generation) throw new Error("This local account was signed out.");
        if (compare) {
          const current = await result(rows.get([account, compare.kind, compare.scope, compare.id]));
          if ((current?.data.cursor ?? null) !== compare.cursor) return { values: [], applied: false };
        }

        for (const { kind, scope, id } of deletes) {
          const prefix = scope === undefined ? [account, kind] : [account, kind, scope];
          if (id !== undefined) rows.delete([...prefix, id]);
          else await walk(rows, prefixRange(prefix), "next", (cursor) => { cursor.delete(); });
        }
        for (const { preserve, existing, mergeMessage, queueOrder, ...row } of puts) {
          if (preserve || existing) {
            const found = await result(rows.getKey([account, row.kind, row.scope, row.id]));
            if ((preserve && found) || (existing && !found)) continue;
          }
          if (mergeMessage) {
            const previous = await result(rows.get([account, row.kind, row.scope, row.id]));
            row.data = mergeCanonicalMessage(previous?.data, row.data);
          }
          if (queueOrder) {
            const previous = await result(rows.get([account, "outbox-sequence", "", "tail"]));
            row.order = Math.max((previous?.data.value ?? 0) + 1, row.order);
            row.data = { ...row.data, sequence: row.order };
            rows.put({ account, kind: "outbox-sequence", scope: "", id: "tail", order: 0, tag: "", data: { value: row.order } });
          }
          rows.put({ ...row, account });
        }
        const values = await Promise.all(reads.map(async ({ kind, scope, id, tag, limit, newest, before }) => {
          if (id !== undefined) {
            const row = await result(rows.get([account, kind, scope, id]));
            return row ? [row.data] : [];
          }
          const source = tag !== undefined ? rows.index("tag") : scope !== undefined ? rows.index("timeline") : rows;
          const prefix = tag !== undefined ? [account, kind, tag] : scope !== undefined ? [account, kind, scope] : [account, kind];
          const range = before ? IDBKeyRange.bound(prefix, [...prefix, ...before], false, true) : prefixRange(prefix);
          const data = [];
          await walk(source, range, newest ? "prev" : "next", (cursor) => {
            data.push(cursor.value.data);
            return data.length !== limit;
          });
          return data;
        }));
        return { values };
      }),
    outboxLease: ({ account, generation, owner, now, until }) => transaction("readwrite", async (accounts, rows) => {
      if ((await result(accounts.get(account)))?.generation !== generation) throw new Error("This local account was signed out.");
      const key = [account, "outbox-lease", "", "drain"];
      const current = await result(rows.get(key));
      if (!until) {
        if (current?.data.owner === owner) rows.delete(key);
        return { acquired: false };
      }
      if (current && current.data.owner !== owner && current.data.until > now) return { acquired: false };
      rows.put({ account, kind: "outbox-lease", scope: "", id: "drain", order: 0, tag: "", data: { owner, until } });
      return { acquired: true };
    }),
    close() {
      connection?.close();
      connection = undefined;
    },
  };
}
