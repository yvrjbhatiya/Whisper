// Selecting an existing reaction removes it; selecting another replaces it.
// Remove the user from every group to repair older multi-reaction data too.
function updateReactions(reactions, userId, emoji, action) {
  if (action === "remove") {
    return reactions.map((item) => ({
      ...item,
      userIds: item.emoji === emoji ? (item.userIds || []).filter((id) => String(id) !== String(userId)) : item.userIds,
    })).filter((item) => item.userIds?.length);
  }
  const hadSelected = reactions.some((item) => item.emoji === emoji && (item.userIds || []).some((id) => String(id) === String(userId)));
  const next = reactions.map((item) => ({
    ...item,
    userIds: (item.userIds || []).filter((id) => String(id) !== String(userId)),
  })).filter((item) => item.userIds.length);
  if (!hadSelected) {
    const item = next.find((entry) => entry.emoji === emoji);
    if (item) item.userIds.push(userId);
    else next.push({ emoji, userIds: [userId] });
  }
  return next;
}

module.exports = { updateReactions };
