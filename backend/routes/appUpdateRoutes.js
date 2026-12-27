const express = require("express");

const router = express.Router();

router.get("/android", (req, res) => {
  const installedVersion = Number.parseInt(req.query.versionCode, 10) || 0;
  const versionCode = Number.parseInt(process.env.ANDROID_LATEST_VERSION_CODE, 10);
  const versionName = String(process.env.ANDROID_LATEST_VERSION_NAME || "").trim();
  const url = String(process.env.ANDROID_UPDATE_URL || "").trim();
  const sha256 = String(process.env.ANDROID_UPDATE_SHA256 || "").trim().toLowerCase();
  const notes = String(process.env.ANDROID_UPDATE_NOTES || "A newer version of Whisper is ready.").trim();

  const ready = Number.isInteger(versionCode) && versionCode > 0
    && /^https:\/\//i.test(url)
    && /^[a-f0-9]{64}$/.test(sha256);

  if (!ready || versionCode <= installedVersion) {
    return res.json({ available: false });
  }

  return res.json({ available: true, versionCode, versionName, url, sha256, notes });
});

module.exports = router;
