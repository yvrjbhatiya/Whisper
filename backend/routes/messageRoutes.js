// routes/messageRoutes.js
const express = require("express");
const router = express.Router();
const messageController = require("../controllers/messageController");
const { authenticate } = require("../controllers/userController");

router.get("/search", authenticate, messageController.searchMessages);
router.get("/getMessages/:room", authenticate, messageController.getMessages);
router.get("/voice/:id", authenticate, messageController.getVoice);
router.get("/attachment/:id", authenticate, messageController.getAttachment);

module.exports = router;
