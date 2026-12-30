const Room = require("../models/Room");
const User = require("../models/User");
const audiences = ["everyone", "contacts", "except", "nobody"];
const objectId = /^[a-f0-9]{24}$/i;

function privacySettings(user) {
  const value = user?.privacySettings;
  return {
    avatar: value?.avatar || "everyone", bio: value?.bio || "everyone",
    lastSeen: value?.lastSeen || "contacts", online: value?.online || "everyone",
    requests: value?.requests || "everyone", groups: value?.groups || "everyone",
    typing: value?.typing !== false, readReceipts: value?.readReceipts !== false, except: (value?.except || []).map(String),
  };
}

function privacyPatch(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const patch = {};
  for (const [key, value] of Object.entries(input)) {
    if (["avatar", "bio", "lastSeen", "requests", "groups"].includes(key) && audiences.includes(value)) patch[key] = value;
    else if (key === "online" && ["everyone", "lastSeen"].includes(value)) patch[key] = value;
    else if (["typing", "readReceipts"].includes(key) && typeof value === "boolean") patch[key] = value;
    else if (key === "except" && Array.isArray(value) && value.length <= 100 &&
        value.every((id) => typeof id === "string" && objectId.test(id))) patch.except = [...new Set(value.map((id) => id.toLowerCase()))];
    else return null;
  }
  return patch;
}

function visible(user, field, viewer, contact = false) {
  const id = String(viewer || "");
  if (id && id === String(user?._id)) return true;
  if (!user || user.isDeleted || (user.blockedUsers || []).some((entry) => String(entry) === id)) return false;
  const settings = privacySettings(user);
  const audience = settings[field] === "lastSeen" ? settings.lastSeen : settings[field];
  return audience === "everyone" || (contact && (audience === "contacts" ||
    (audience === "except" && !settings.except.includes(id))));
}

async function contactsFor(viewer, requested) {
  if (!requested.length) return new Set();
  const rooms = await Room.find({ isDirect: true, members: { $all: [viewer], $in: requested },
    requestStatus: { $nin: ["pending", "declined", "cancelled"] }, bannedMembers: { $ne: viewer },
  }).select("members bannedMembers").lean();
  const wanted = new Set(requested.map(String));
  return new Set(rooms.flatMap((room) => room.members.map(String).filter((id) =>
    id !== String(viewer) && wanted.has(id) && !(room.bannedMembers || []).some((member) => String(member) === id))));
}

async function profileContacts(users, viewer) {
  const requested = users.filter((user) => ["avatar", "bio"].some((field) =>
    ["contacts", "except"].includes(user.privacySettings?.[field]))).map((user) => user._id);
  if (!requested.length) return new Set();
  const [contacts, owner] = await Promise.all([
    contactsFor(viewer, requested),
    User.findById(viewer).select("blockedUsers").lean(),
  ]);
  for (const id of owner?.blockedUsers || []) contacts.delete(String(id));
  return contacts;
}

module.exports = { audiences, privacySettings, privacyPatch, visible, contactsFor, profileContacts };
