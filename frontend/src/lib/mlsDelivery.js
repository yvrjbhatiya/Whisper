export function listenForMlsUpdates(directory, socket) {
  const hint = ({room, id} = {}) => {
    if (document.hidden) return;
    const client = directory.runtime.room(room);
    if (!client) return;
    if (directory.authorized) client.hint(id);
    else void directory.refresh();
  };
  const push = ({detail}) => {
    if (detail?.owner !== directory.owner || !detail.source) return;
    const entry = directory.rows.find(row => row.source === detail.source);
    if (entry) hint({room:entry.name});
  };
  const reconnect = () => {
    if (!document.hidden) void directory.refresh();
  };
  const setup = ({room} = {}) => {
    if (!document.hidden && directory.authorized) directory.runtime.room(room)?.setup?.();
  };
  const restoreSocket = () => {
    if (!document.hidden && navigator.onLine && !socket.connected && !socket.active) socket.connect();
  };
  directory.events.addEventListener("authorized", restoreSocket);
  socket.on("mls:hint", hint);
  socket.on("mls:setup", setup);
  socket.on("connect", reconnect);
  window.addEventListener("whisper:mls-push", push);
  return () => {
    directory.events.removeEventListener("authorized", restoreSocket);
    socket.off("mls:hint", hint);
    socket.off("mls:setup", setup);
    socket.off("connect", reconnect);
    window.removeEventListener("whisper:mls-push", push);
  };
}
