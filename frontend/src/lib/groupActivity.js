export function groupActivityText(message, viewerId) {
  if (message.systemAction === "admin_granted" && viewerId && (message.systemTargets || []).some((id) => String(id) === String(viewerId))) {
    return `${message.user || "A member"} made you an admin`;
  }
  return message.text || "";
}
