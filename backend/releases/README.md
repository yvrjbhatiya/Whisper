# Publishing Android updates

1. Build a **signed** APK with a version code higher than the installed app.
2. Name it by version, for example `whisper-1.2.0.apk`, and place it in this folder.
3. Deploy the backend to Render. The APK will then be available at:

   `https://whisper-593j.onrender.com/downloads/whisper-1.2.0.apk`

4. Get its SHA-256 hash:

   ```powershell
   (Get-FileHash .\releases\whisper-1.2.0.apk -Algorithm SHA256).Hash.ToLower()
   ```

5. Set `ANDROID_LATEST_VERSION_CODE`, `ANDROID_LATEST_VERSION_NAME`,
   `ANDROID_UPDATE_URL`, `ANDROID_UPDATE_SHA256`, and `ANDROID_UPDATE_NOTES`
   in Render's Environment page, then redeploy.

Use a new filename for every release. Keep previous APK files in this folder so
people downloading an earlier update are not interrupted.
