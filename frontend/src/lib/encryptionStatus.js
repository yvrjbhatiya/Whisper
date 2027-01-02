const reserved = /^(?:mls-fixture-|mls:|matrix:|![^\s:]+:|![\w-]{43}$)/i;

export function accountEncryption(directory, unavailable) {
  if (unavailable) return "unavailable";
  return directory?.runtime && directory.rows?.some(row => row.protocol === "mls") ? "available" : "inactive";
}

export function conversationEncryption(room, view, { profile = false } = {}) {
  if (!room) return "inactive";
  if (room.protocol !== "mls") {
    if ((room.protocol && room.protocol !== "legacy") || reserved.test((room.name || room.roomName || "").trim()))
      return "unavailable";
    return "legacy";
  }
  if (!view || view.state === "error" || view.verificationFailed) return "unavailable";
  if (!room.roster?.automatic && Object.keys(view.verifiedSession?.mismatch || {}).length) return "mismatch";
  if (view.state === "setup") return "initializing";
  if (view.state === "opening") {
    return profile && hasVerifiedSession(room, view) && !view.verifiedSession.rotating && !awaitingGroupMembers(room,view) ? "verified" : "initializing";
  }
  if (view.state === "offline" && room.roster?.automatic) return "initializing";
  if (view.state === "verify" || view.state === "offline") return "verify";
  if (view.state !== "ready" || !hasVerifiedSession(room,view)) return "unavailable";
  return view.verifiedSession.rotating || awaitingGroupMembers(room,view) ? "initializing" : "verified";
}

export function awaitingGroupMembers(room,view) {
  const members = room?.group?.members;
  if (!members || !view?.members) return false;
  const accounts = new Set(view.members.map(id=>id.split(".")[0]));
  if (room.roster?.automatic && room.group.partial)
    return [...accounts].some(account=>!members.includes(account));
  return accounts.size !== members.length || members.some(id=>!accounts.has(id));
}

export function hasVerifiedSession(room,view) {
  const proof = view.verifiedSession;
  if (room?.protocol !== "mls" || !proof || !room.name || proof.room !== room.name ||
      !proof.device || proof.device !== room.roster?.device || !Number.isSafeInteger(proof.epoch) ||
      proof.epoch < 1 || !view.pins?.[proof.device] || !Array.isArray(view.members) || view.members.length < 2 ||
      !view.members.includes(proof.device) || new Set(view.members).size !== view.members.length ||
      Object.keys(view.pins).length !== view.members.length) return false;
  return proof.encryptedOnly === true && view.members.every(id => Object.hasOwn(view.pins,id) && view.pins[id]);
}

export const encryptionText = {
  mismatch: "Device codes do not match. Sending is paused. Compare codes again on a trusted call or in person.",
  inactive: "End-to-end encryption is currently inactive.",
  available: "Encrypted chats are available on this account. Check each chat to see which devices are verified.",
  initializing: "Setting up end-to-end encryption.",
  verified: "Messages and media are end-to-end encrypted.",
  verify: "Verify your encryption session or device to establish trust.",
  unavailable: "Encrypted messaging is temporarily unavailable. Messages cannot be sent until encryption is restored.",
  legacy: "Older messages sent before encryption was enabled may not be end-to-end encrypted.",
};
