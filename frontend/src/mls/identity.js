// Run under the account directory lock, after SDK credential and roster checks.
// The room session and its history may be replaced without losing this record.
// Each room has independent signing keys. Never copy verification between rooms.
export async function rememberIdentity(store, entry, pins) {
  const {name:room, source, isDirect, peer, roster} = entry;
  const id = ":identity:" + room;
  const binding = JSON.stringify([isDirect, isDirect ? peer : null, roster.admin, roster.initial]);
  const aliases = isDirect ? [":direct-source:" + source] : [];
  // Canonical one-to-one chats have exactly one room per accepted pair.
  if (isDirect && /^dm-[a-f0-9]{24}$/.test(source)) aliases.push(":direct-peer:" + peer);
  const [prior,...links] = await store.readMany([id,...aliases]);
  if (links.some(link => link && link.room !== room) ||
      (prior && (prior.binding !== binding || (isDirect && prior.source !== source) ||
        Object.entries(pins).some(([device,pin]) =>
          Object.hasOwn(prior.pins,device) && prior.pins[device] !== pin)))) {
    throw Object.assign(new Error("Device identity changed"), {status:409});
  }
  if (prior && links.every(Boolean) && Object.keys(pins).every(device=>prior.pins[device])) return;
  await store.commit([
    {id,binding,source,pins:{...prior?.pins,...pins}},
    ...aliases.map(id=>({id,room})),
  ]);
}
