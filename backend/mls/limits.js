// Keep in sync with frontend/src/mls/roster.js. A linked device is not a person.
const maxMembers = 25;
const devicesPerAccount = 4;
module.exports = { maxMembers, devicesPerAccount, maxDevices: maxMembers * devicesPerAccount };
