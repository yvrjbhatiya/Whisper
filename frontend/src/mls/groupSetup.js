// Every room has its own KeyPackages. Use an existing direct session only
// to exchange public codes for a later, explicitly invited group member.
export function directChannel(directory, peer) {
  const entry = directory.rows.find(row => row.isDirect && row.peer === peer &&
    row.roster.device === directory.owner && row.canSend);
  return entry && directory.runtime.room(entry.name);
}

// Called only after the owner's Add member request succeeds. A server roster
// alone is not consent to share a new group key with another account.
export async function memberAdded(directory,source,id,username) {
  const findContact = dir => dir.rows.find(row=>row.isDirect && row.peer === id && row.canSend &&
    row.roster.device === dir.owner && row.roster.names[id]?.toLowerCase() === username);
  const findGroup = dir => dir?.rows.find(row=>row.creator && row.group && row.source === source);
  // The first addition to a one-person group creates its MLS roster.
  const current = findGroup(directory) && findContact(directory) ? directory : await directory.changed();
  if (!current || current.session !== directory.session) return;
  const contact = findContact(current), group = findGroup(current);
  if (!contact || !group || group.roster.initial.includes(id)) return;
  if (!await current.invites(group.name,contact.name,id,"remember")) return;
  const latest = await current.changed();
  if (latest?.session === current.session && findGroup(latest)?.name === group.name)
    latest.runtime.room(group.name)?.setup();
}

export function groupSetup(directory, entry, snapshot, active) {
  const {admin, device, initial} = entry.roster;
  const owner = device === admin;
  const primary = entry.group?.members && device === directory.owner;
  const joining = primary && entry.roster.joining && directory.rows.some(row =>
    row.isDirect && row.peer === admin && row.canSend && row.roster.device === device);
  const additions = primary && owner ? entry.group.members.filter(id => !initial.includes(id)) : [];
  let pending, again, timer, attempts = 0;
  const stop = () => { clearTimeout(timer); again = false; attempts = 0; };

  async function join(link) {
    const client = link.client;
    link.code ??= await client.register();
    if (!active(client)) return false;
    const exchange = await directChannel(directory,admin).codes(entry.name,{[device]:link.code});
    if (!active(client) || !exchange?.pins) return false;
    const {pins} = exchange;
    if (pins[device] !== link.code || !pins[admin]) throw new Error("Group code changed");
    const others = await client.admission();
    if (!others || !active(client)) return false;
    if (others.length + 1 !== Object.keys(pins).length || !others.every(id=>pins[id]))
      throw new Error("Group roster changed");
    await client.verify(pins,false,true);
    return true;
  }

  async function reconcile(client) {
    const view = snapshot();
    if (!active(client) || view.verificationFailed || view.verifiedSession?.rotating ||
        !view.pins?.[admin] || Object.keys(view.verifiedSession?.mismatch || {}).length) return;
    for (const id of additions) {
      const dm = directChannel(directory,id);
      if (!dm) continue;
      let exchange = await dm.codes(entry.name);
      if (!active(client) || snapshot().pins !== view.pins) return;
      if (exchange && !exchange.approved && !view.pins[id]) {
        const direct = directory.rows.find(row=>row.isDirect && row.peer === id).name;
        if (await directory.invites(entry.name,direct,id,"check") && active(client)) {
          // groupCodes checks the current DM epoch, identity and mismatch state
          // again under its lock before recording the approval.
          exchange = await dm.codes(entry.name,undefined,true);
          if (exchange?.approved) await directory.invites(entry.name,direct,id,"forget");
        }
      }
      if (!active(client) || snapshot().pins !== view.pins) return;
      if (!exchange?.approved || !exchange.pins?.[id] || Object.keys(exchange.pins).length !== 1) continue;
      if (!view.pins[id]) {
        // change() checks the actual package against the DM-authenticated pin,
        // commits the MLS rotation and then triggers another reconciliation.
        await client.change("add",id,exchange.pins[id]);
        return;
      }
      const admitted = await client.local(db=>db.read(":admitted:"+id));
      if (active(client) && admitted?.pins[id] === exchange.pins[id] && snapshot().pins === view.pins &&
          view.pins[id] === exchange.pins[id]) await dm.codes(entry.name,admitted.pins);
    }
  }

  function refresh(client) {
    if (!additions.length || !active(client)) return;
    if (pending) { again = true; return; }
    clearTimeout(timer);
    pending = reconcile(client).then(()=>{ attempts = 0; }).catch(()=>{
      // A concurrent commit or an outgoing message can temporarily hold the room.
      if (active(client) && attempts < 5) timer = setTimeout(()=>refresh(client),1000 * 2 ** attempts++);
    }).finally(()=>{
      pending = null;
      if (again) { again = false; refresh(client); }
    });
  }
  return {join:joining ? join : null, refresh, stop};
}
