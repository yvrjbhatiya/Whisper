const Room = require("../models/Room");
const User = require("../models/User");
const { visible } = require("./privacy");

async function presencePeers(account, requested) {
  const wanted = requested && new Set(requested);
  if (wanted?.size === 0) return [];
  const [viewer, rooms] = await Promise.all([
    User.findOne({ _id: account, isDeleted: { $ne: true } }).select("blockedUsers").lean(),
    Room.find({ isDirect: true, bannedMembers: { $ne: account },
      requestStatus: { $nin: ["pending", "declined", "cancelled"] },
      ...(wanted ? { members: { $all: [account], $in: requested } } : { members: account }),
    }).select("members bannedMembers").lean(),
  ]);
  if (!viewer) return [];
  const blocked = new Set((viewer.blockedUsers || []).map(String));
  const contacts = new Set();
  for (const room of rooms) {
    const banned = new Set((room.bannedMembers || []).map(String));
    for (const member of room.members.map(String)) {
      if (member !== String(account) && !blocked.has(member) && !banned.has(member) && (!wanted || wanted.has(member)))
        contacts.add(member);
    }
  }
  if (!contacts.size) return [];
  const users = await User.find({ _id: { $in: [...contacts] }, isDeleted: { $ne: true }, blockedUsers: { $ne: account } }).select("_id").lean();
  return users.map((user) => String(user._id));
}

async function presenceAudience(sender, viewers) {
  if (!viewers.length) return { online: [], lastSeen: [] };
  const subject = await User.findById(sender).select("privacySettings blockedUsers isDeleted").lean();
  return {
    online: viewers.filter((viewer) => visible(subject, "online", viewer, true)),
    lastSeen: viewers.filter((viewer) => visible(subject, "lastSeen", viewer, true)),
  };
}

async function readableOnline(viewer, accounts) {
  if (!accounts.length) return [];
  const rows = await User.find({ _id: { $in: accounts }, isDeleted: { $ne: true }, blockedUsers: { $ne: viewer } })
    .select("privacySettings").lean();
  return rows.filter((row) => visible(row, "online", viewer, true)).map((row) => String(row._id));
}

module.exports = { presencePeers, presenceAudience, readableOnline };
