const User = require("../models/User");

let messaging;

function getMessaging() {
  if (messaging) return messaging;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;

  try {
    const admin = require("firebase-admin");
    if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
    messaging = admin.messaging();
    return messaging;
  } catch (error) {
    console.error("Firebase push is not configured:", error.message);
    return null;
  }
}

// Notification payloads are shown by Android while Whisper is backgrounded or closed.
exports.sendChatPush = async (userId, { title, body, room }) => {
  const sender = getMessaging();
  if (!sender || !userId) return;

  const user = await User.findById(userId).select("pushTokens").lean();
  const tokens = [...new Set((user?.pushTokens || []).filter(Boolean))].slice(0, 500);
  if (!tokens.length) return;

  const result = await sender.sendEachForMulticast({
    tokens,
    notification: { title: String(title || "Whisper"), body: String(body || "New message") },
    data: { room: String(room || "") },
    android: { priority: "high", notification: { channelId: "messages", sound: "default" } },
  });

  const invalid = result.responses.map((response, index) => (!response.success ? tokens[index] : null)).filter(Boolean);
  if (invalid.length) await User.updateOne({ _id: userId }, { $pull: { pushTokens: { $in: invalid } } });
};
