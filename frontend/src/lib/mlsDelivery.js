export function listenForMlsUpdates(directory, socket) {
  const changed = () => {
    if (!document.hidden) void (directory.changed || directory.refresh)();
  };
  const hint = ({room, id, frame} = {}) => {
    if (document.hidden) return;
    const client = directory.runtime.room(room);
    if (!client) { changed(); return; }
    if (directory.authorized) client.hint(id,frame);
    else void directory.refresh();
  };
  const push = ({detail}) => {
    if (detail?.owner !== directory.owner || !detail.source) return;
    const entry = directory.rows.find(row => row.source === detail.source);
    if (entry) hint({room:entry.name});
    else changed();
  };
  const socketState = () => {
    directory.socketConnected = socket.connected;
    directory.events.dispatchEvent(new Event("socket-state"));
  };
  const reconnect = () => {
    socketState();
    if (!document.hidden) void directory.refresh();
  };
  const setup = ({room} = {}) => {
    if (document.hidden) return;
    const client = directory.runtime.room(room);
    if (!client || !directory.authorized) changed();
    else client.setup?.();
  };
  const restoreSocket = () => {
    if (!document.hidden && navigator.onLine && !socket.connected && !socket.active) socket.connect();
  };
  directory.events.addEventListener("authorized", restoreSocket);
  socket.on("mls:hint", hint);
  socket.on("mls:setup", setup);
  socket.on("mls:directory", changed);
  socketState();
  socket.on("disconnect",socketState);
  socket.on("connect", reconnect);
  window.addEventListener("whisper:mls-push", push);
  return () => {
    directory.events.removeEventListener("authorized", restoreSocket);
    socket.off("mls:hint", hint);
    socket.off("mls:setup", setup);
    socket.off("mls:directory", changed);
    socket.off("disconnect",socketState);
    socket.off("connect", reconnect);
    window.removeEventListener("whisper:mls-push", push);
  };
}
