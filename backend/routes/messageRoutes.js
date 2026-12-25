// routes/messageRoutes.js
const express = require("express");
const router = express.Router();
const messageController = require("../controllers/messageController");
const { authenticate } = require("../controllers/userController");
const asyncHandler = require("../middlewares/asyncHandler");
const linkPreviewController = require("../controllers/linkPreviewController");

router.get("/search", authenticate, messageController.searchMessages);
router.post("/link-preview", authenticate, asyncHandler(linkPreviewController.previewLink));
router.post("/notification-reply", authenticate, asyncHandler(messageController.notificationReply));
router.get("/storage", authenticate, asyncHandler(messageController.listStorage));
router.get("/getMessages/:room", authenticate, messageController.getMessages);
router.get("/voice/:id", authenticate, messageController.getVoice);
router.get("/attachment/:id", authenticate, messageController.getAttachment);
router.post("/:id/forward", authenticate, asyncHandler(messageController.forwardMessage));
router.post("/:id/hide", authenticate, asyncHandler(messageController.hideMessage));

module.exports = router;
