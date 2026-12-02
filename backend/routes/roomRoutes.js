const express = require("express");
const router = express.Router();
const roomController = require("../controllers/roomController");
const { authenticate } = require("../controllers/userController");
const asyncHandler = require("../middlewares/asyncHandler");

router.get("/", authenticate, asyncHandler(roomController.listRooms));
router.post("/createRoom", authenticate, asyncHandler(roomController.createRoom));
router.post("/join-private", authenticate, asyncHandler(roomController.joinPrivateRoom));
router.post("/:roomName/join", authenticate, asyncHandler(roomController.joinPublicRoom));
router.post("/direct", authenticate, asyncHandler(roomController.createDirectRoom));
router.post("/:roomName/clear-history", authenticate, asyncHandler(roomController.clearHistory));
router.get("/:roomName/details", authenticate, asyncHandler(roomController.getRoomDetails));
router.post("/:roomName/members", authenticate, asyncHandler(roomController.addMember));
router.delete("/:roomName/members/:memberId", authenticate, asyncHandler(roomController.removeMember));
router.patch("/:roomName/members/:memberId/admin", authenticate, asyncHandler(roomController.setAdmin));
router.post("/:roomName/members/:memberId/ban", authenticate, asyncHandler(roomController.banMember));
router.delete("/:roomName", authenticate, asyncHandler(roomController.deleteRoom));
module.exports = router;
