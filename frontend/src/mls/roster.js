// Keep in sync with backend/mls/limits.js.
export const maxMembers = 25;
export const devicesPerAccount = 4;
export const maxDevices = maxMembers * devicesPerAccount;

export const validDevice = id => typeof id === "string" && /^[a-f0-9]{24}(?:\.[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})?$/.test(id);
export const accountOf = id => id.split(".")[0];
export const accountsOf = ids => [...new Set(ids.map(accountOf))];

export function changeRoster({devices,actor,target,operation,admin,group}) {
  if (!devices.includes(actor) || !validDevice(target) || actor === target) throw new Error("Invalid device");
  const owner = accountOf(target);
  const sameAccount = owner === accountOf(actor);
  const accountDevices = devices.filter(id => accountOf(id) === owner);
  if (operation === "add") {
    if (devices.includes(target) || devices.length >= maxDevices || accountDevices.length >= devicesPerAccount ||
        !(sameAccount || (group && accountOf(actor) === admin && !accountDevices.length && accountsOf(devices).length < maxMembers)))
      throw new Error("Cannot add this device");
    return {next:[...devices,target],removed:[]};
  }
  if (!devices.includes(target)) throw new Error("Protected device");
  const member = operation === "remove" && group && accountOf(actor) === admin && owner !== admin;
  const revoke = operation === "revoke" && sameAccount && accountDevices.length > 1;
  if (!member && !revoke) throw new Error("Cannot remove this device");
  const removed = member ? accountDevices : [target];
  const next = devices.filter(id => !removed.includes(id));
  if (accountsOf(next).length < 2) throw new Error("Cannot empty the conversation");
  return {next,removed};
}

// Additional authority is limited to reconciling authenticated directory
// changes. The relay must check current membership and revocation first.
export function reconcileRoster({devices,actor,target,operation,group,admin}) {
  if (!devices.includes(actor) || actor===target || !validDevice(target)) throw new Error("Invalid endpoint");
  const account = accountOf(target);
  const peers = devices.filter(d=>accountOf(d)===account);
  if (operation==="add") {
    if (devices.includes(target) || (!group && !peers.length) ||
        devices.length>=maxDevices || peers.length>=devicesPerAccount ||
        (!peers.length && accountsOf(devices).length>=maxMembers)) throw new Error("Invalid addition");
    return {next:[...devices,target],removed:[]};
  }
  if (!devices.includes(target) || !(operation==="revoke" && peers.length>1 ||
      operation==="remove" && group && account!==admin && account!==accountOf(actor)))
    throw new Error("Invalid removal");
  const removed = operation==="remove" ? peers : [target];
  const next=devices.filter(id=>!removed.includes(id));
  if (accountsOf(next).length<2) throw new Error("Missing participant");
  return {next,removed};
}
