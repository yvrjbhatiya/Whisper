const { parseMessageCommand } = require("../services/messageCommandInput");
const commands = require("../services/messageCommands");
const { memberRooms, userRoom, chatSyncActiveRoom } = require("../config/socketRooms");
const Room = require("../models/Room");
const { validateAttachment } = require("../services/mediaPreview");

async function dispatchMessageCommand(app, user, command) {
  const { room, message, replay } = await commands.executeMessageCommand(command, user._id);
  if (!replay) {
    const io = app.get("io");
    const sender = userRoom(user._id);
    if (command.kind === "hide") {
      io?.to(sender).emit("messageHidden", { room: command.room, messageId: command.target });
    } else if (command.kind === "delete") {
      io?.to(memberRooms(room)).except(chatSyncActiveRoom).emit("messageDeleted", message);
    } else if (command.kind === "edit") {
      io?.to(memberRooms(room)).except(chatSyncActiveRoom).emit("messageUpdated", message);
    } else {
      app.get("deliverForward")?.(room, message, user._id);
    }
  }
  return { operationId: command.id, message: message || null, replay };
}

exports.dispatchMessageCommand = dispatchMessageCommand;
exports.send = async (req, res) => {
  res.json(await dispatchMessageCommand(req.app, req.user, await parseMessageCommand(req.body)));
};

exports.sendMedia = async (req, res) => {
  const frame = req.body;
  let body, size;
  try {
    if (!Buffer.isBuffer(frame) || frame.length < 5) throw new Error();
    size = frame.readUInt32BE(0);
    if (size > 16000 || size + 4 >= frame.length) throw new Error();
    body = JSON.parse(frame.toString("utf8", 4, 4 + size));
    if (!["attachment", "voice"].includes(body?.kind) || typeof body.room !== "string" || body.room.length > 200) throw new Error();
  } catch { return res.status(400).json({ error: "Invalid media upload." }); }
  const member = await Room.exists({ roomName: body.room, members: req.user._id, bannedMembers: { $ne: req.user._id },
    requestStatus: { $nin: ["pending", "declined", "cancelled"] } });
  if (!member) return res.status(403).json({ error: "Chat unavailable." });
  const command = await parseMessageCommand(body, frame.subarray(4 + size));
  if (command.kind === "attachment") await validateAttachment(command.bytes, command.mimeType);
  res.json(await dispatchMessageCommand(req.app, req.user, command));
};
