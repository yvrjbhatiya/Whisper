import express from "express";

const idOK = value => typeof value === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const maxBytes = 64 * 1024 * 1024;

export async function mountArchives({db,app,backups,media,inspect,allowed,floor,path="/probe/backup/:id",files=db.collection("mls_probe_backup_files"),room}) {

  await Promise.all([backups,files].map(collection => collection.createIndex({expiresAt:1},{expireAfterSeconds:0})));
  await files.createIndex({room:1,owner:1,archiveId:1,file:1},{unique:true});

  const scope = req => ({owner:req.owner,room:room || req.mls.room,expiresAt:{$gt:new Date()}});
  const transaction = fn => db.getClient().withSession(session =>
    session.withTransaction(() => fn(session),{readConcern:{level:"snapshot"},writeConcern:{w:"majority",j:true}}));

  app.put(path,express.json({limit:"8mb"}),async (req,res) => {
    const target = room || req.mls.room;
    const {archive,ids} = req.body || {};
    if (!idOK(req.params.id) || typeof archive !== "string" ||
        !/^[\w-]+\.\.[\w-]{16}\.[\w-]+\.[\w-]{22}$/.test(archive) ||
        !Array.isArray(ids) || ids.length > 400 || !ids.every(idOK) || new Set(ids).size !== ids.length ||
        Object.keys(req.body).sort().join() !== "archive,ids") return res.sendStatus(400);
    inspect("backup",req.body);
    const archiveId = req.params.id;
    const meta = {owner:req.owner,room:target,expiresAt:new Date(Date.now()+30*86400000)};
    try {
      await transaction(async session => {
        if (!await allowed(req.sender,req)) throw new Error("No access");
        await backups.insertOne({...meta,_id:archiveId,archive},{session});
        let count = 0, total = 0;
        const cursor = media.find({room:target,_id:{$in:ids},epoch:{$gte:floor(req.sender,req.owner,req)}},
          {session,batchSize:1,projection:{bytes:1},promoteBuffers:true});
        for await (const part of cursor) {
          total += part.bytes.length;
          if (total > maxBytes) throw new Error("Snapshot too large");
          await files.insertOne({...meta,archiveId,file:part._id,bytes:part.bytes},{session});
          count++;
        }
        if (count !== ids.length || !await allowed(req.sender,req)) throw new Error("Incomplete archive");
      });
      res.sendStatus(201);
    } catch { res.sendStatus(409); }
  });
  app.get(path,async (req,res) => {
    if (!idOK(req.params.id)) return res.sendStatus(400);
    try {
      const record = await backups.findOne({...scope(req),_id:req.params.id});
      if (!record) return res.sendStatus(404);
      res.type("text/plain").send(record.archive);
    } catch { res.sendStatus(503); }
  });
  app.get(path+"/file/:file",async (req,res) => {
    const {id:archiveId,file} = req.params;
    if (!idOK(archiveId) || !idOK(file)) return res.sendStatus(400);
    try {
      const record = await files.findOne({...scope(req),archiveId,file},{promoteBuffers:true});
      if (!record) return res.sendStatus(404);
      res.set("X-Content-Type-Options","nosniff").type("application/octet-stream").send(record.bytes);
    } catch { res.sendStatus(503); }
  });
  app.delete(path,async (req,res) => {
    const target = room || req.mls.room;
    const archiveId = req.params.id;
    if (!idOK(archiveId)) return res.sendStatus(400);
    try {
      await transaction(async session => {
        await backups.deleteOne({_id:archiveId,owner:req.owner,room:target},{session});
        await files.deleteMany({archiveId,owner:req.owner,room:target},{session});
      });
      res.sendStatus(204);
    } catch { res.sendStatus(503); }
  });
}
