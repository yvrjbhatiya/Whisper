const express = require("express");

const router = express.Router();

// A lightweight process check for external uptime monitors.
router.get("/", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.status(200).json({ status: "ok" });
});

module.exports = router;
