// A timed-out write may have succeeded. Delete its binary only when the
// database confirms that no saved message points to it.
async function removeUnreferencedMedia(Message, Media, field, id) {
  try {
    if (!(await Message.exists({ [field]: id }))) await Media.deleteOne({ _id: id });
  } catch (error) {
    console.error("Could not verify unused media:", error.message);
  }
}

module.exports = { removeUnreferencedMedia };
