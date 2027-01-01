const express = require("express");
const mongoose = require("mongoose");
const policy = require("../mls/policy");

const router = express.Router();

router.get("/", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.status(200).json({ status: "ok" });
});

router.get("/ready", (req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.set("X-Whisper-Private-Messaging", policy.active() ? "mls-v1" : policy.mode());
  res.set("Cache-Control", "no-store");
  res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "unavailable" });
});

module.exports = router;
