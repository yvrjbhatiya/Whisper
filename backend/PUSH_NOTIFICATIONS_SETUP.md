# Private push notifications

Whisper sends only `Whisper — New message` to a locked device. It never places message text in the push payload.

The backend is ready when `FIREBASE_SERVICE_ACCOUNT_JSON` contains a Firebase service-account JSON value with Firebase Cloud Messaging enabled. The same Firebase project must be used by the Android app.

The Android client uses the Capacitor push-notifications plugin. Add the Firebase Android app for package `com.whisper.chat` and place its `google-services.json` in `frontend/android/app/`. The app requests notification permission, registers its device token with the backend, and opens the conversation when a notification is tapped. Deploy the backend changes and install a newly built Android app before testing.

Do not commit `google-services.json` or service-account credentials.
