let mode = "off";
async function initialize(db) {
  const requested = process.env.WHISPER_MLS_MODE || "off";
  if (!["off","required","frozen"].includes(requested)) throw new Error("Invalid MLS mode");
  const policy = db.collection("whisper_security");
  const existing = await policy.findOne({_id:"private-mls-v1"});
  mode = requested === "off" && existing ? "frozen" : requested;
  if (mode === "required") {
    await policy.updateOne({_id:"private-mls-v1"},{$setOnInsert:{activatedAt:new Date()}},
      {upsert:true,writeConcern:{w:"majority",j:true}});
  }
  return mode;
}
module.exports = { initialize, requiresEncryption: room => mode !== "off" && Boolean(room?.isPrivate || room?.isDirect),
  active: () => mode === "required", mode: () => mode };
