export function ownReaction(row, account) {
  return row.reactions?.find(item => item.userIds?.some(id => String(id) === String(account)))?.emoji || "";
}

export function projectReaction(row, account, emoji) {
  if (row.deleted || ownReaction(row, account) === emoji) return row;
  const reactions = (row.reactions || []).map(item => ({
    ...item, userIds: (item.userIds || []).filter(id => String(id) !== String(account)),
  })).filter(item => item.userIds.length);
  if (emoji) {
    const target = reactions.find(item => item.emoji === emoji);
    if (target) target.userIds.push(account);
    else reactions.push({ emoji, userIds: [account] });
  }
  return { ...row, reactions };
}
