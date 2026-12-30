const express = require("express");
const router = express.Router();
const messageController = require("../controllers/messageController");
const { authenticate, authenticateNotificationAction } = require("../controllers/userController");
const asyncHandler = require("../middlewares/asyncHandler");
const linkPreviewController = require("../controllers/linkPreviewController");
const messageCommandController = require("../controllers/messageCommandController");
const { rateLimiter } = require("../services/redisEphemeral");

router.post("/command", authenticate, rateLimiter("message-command", 120), express.json({ limit: "4300kb" }), asyncHandler(messageCommandController.send));
router.post("/command/media", authenticate, rateLimiter("media-command", 60),
  express.raw({ type: "application/octet-stream", limit: 3 * 1024 * 1024 + 16384, inflate: false }), asyncHandler(messageCommandController.sendMedia));
router.get("/search", authenticate, rateLimiter("message-search", 120), messageController.searchMessages);
router.post("/link-preview", authenticate, rateLimiter("link-preview", 60), asyncHandler(linkPreviewController.previewLink));
router.post("/notification-reply", authenticateNotificationAction, asyncHandler(messageController.notificationReply));
router.post("/notification-preview", authenticateNotificationAction, rateLimiter("notification-preview", 180),
  asyncHandler(require("../controllers/notificationPreview")));
router.get("/storage", authenticate, asyncHandler(messageController.listStorage));
router.get("/getMessages/:room", authenticate, messageController.getMessages);
const downloadLimit = rateLimiter("media-download", 180);
router.get("/voice/:id", authenticate, downloadLimit, messageController.getVoice);
router.get("/attachment/:id", authenticate, downloadLimit, messageController.getAttachment);
router.post("/:id/forward", authenticate, asyncHandler(messageController.forwardMessage));
router.post("/:id/hide", authenticate, asyncHandler(messageController.hideMessage));

module.exports = router;
