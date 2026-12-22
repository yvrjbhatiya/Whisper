const express = require("express");
const router = express.Router();
const userController = require("../controllers/userController");

router.post("/signup", userController.signup);
router.post("/login", userController.login);
router.post("/firebase-signup", userController.firebaseSignup);
router.post("/logout", userController.authenticate, userController.logout);
router.get("/me", userController.authenticate, userController.me);
router.patch("/me", userController.authenticate, userController.updateProfile);
router.post("/push-token", userController.authenticate, userController.registerPushToken);
router.delete("/push-token", userController.authenticate, userController.removePushToken);
router.post("/blocked/:userId", userController.authenticate, userController.toggleBlock);
router.post("/report/:userId", userController.authenticate, userController.reportUser);
router.get("/profiles", userController.authenticate, userController.getProfiles);
router.get("/search", userController.authenticate, userController.searchUsers);
router.get("/profile/:id", userController.authenticate, userController.getProfile);
module.exports = router;
