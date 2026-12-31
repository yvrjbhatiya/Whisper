const express = require("express");
const mongoose = require("mongoose");

const router = express.Router();

router.get("/", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.status(200).json({ status: "ok" });
});

router.get("/ready", (req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.set("X-Whisper-Test-Revision", process.env.RENDER_GIT_COMMIT?.slice(0,12) || "mls-1dcc8718");
  res.set("Cache-Control", "no-store");
  res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "unavailable" });
});

module.exports = router;
