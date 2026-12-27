const { logError } = require("./safeLog");
async function removeUnreferencedMedia(Message, Media, field, id) {
  try {
    if (!(await Message.exists({ [field]: id }))) await Media.deleteOne({ _id: id });
  } catch (error) {
    logError("Could not verify unused media", error);
  }
}

module.exports = { removeUnreferencedMedia };
