# Firebase chat notifications

1. Firebase Console → **Project settings** → **Service accounts**.
2. Choose **Generate new private key** and download its JSON file.
3. In Render, create backend environment variable `FIREBASE_SERVICE_ACCOUNT_JSON`.
4. Paste the entire JSON as one line, save, and redeploy.

This JSON is a secret. Do not commit or share it. Once configured, Whisper sends
Android chat notifications when users are backgrounded or the app is closed.
