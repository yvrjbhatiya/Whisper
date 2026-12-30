# Private push notifications

FCM receives generic text, routing metadata and a short-lived ticket for eligible Android notifications. Message text, sender names, file names, profile pictures and notification credentials stay out of the FCM payload.

For ordinary server-readable messages, the Android background service requests a bounded preview from `POST /api/messages/notification-preview` over HTTPS. It needs both the registered device credential and a ticket bound to the device, recipient, room, message and timestamp. Tickets expire with the 24-hour push TTL. The backend checks current membership, visibility, blocks, read state, mutes and privacy settings. A denial suppresses the alert. A missing ticket or network failure leaves a generic alert. Keep request bodies, authorization headers and response bodies out of proxy and monitoring logs.

In **Settings → Notifications**, enable **Sender names** for the conversation identity and **Message previews** for content. Android uses Whisper's avatar artwork and group icons. The OS controls heads-up presentation, placement and action visibility. Android 11 and later can surface active named chats as conversation shortcuts, including in the launcher. Whisper requests their removal on dismissal, read, mute, privacy restriction, enabling app lock and account cleanup. The OS or a notification listener can retain information it has already received.

App lock keeps alerts generic and disables native actions. Locked chats and reserved encrypted destinations are excluded. The Android public notification is generic. Configure Android to hide sensitive content on the lock screen. This preview service does not read MLS messages.

**Reply**, **Mark as read** and **Mute** use the existing session-bound Android action queue. Mute calls `POST /api/rooms/:roomName/notification-mute`, affects the account across devices and does not mark messages read. Unmute from Whisper. No new environment variable or database migration is needed. Roll out the matching backend before the Android update.

The backend is ready when `FIREBASE_SERVICE_ACCOUNT_JSON` contains a Firebase service-account JSON value with Firebase Cloud Messaging enabled. The same Firebase project must be used by the Android app.

The Android client uses the Capacitor push-notifications plugin. Add the Firebase Android app for package `com.whisper.chat` and place its `google-services.json` in `frontend/android/app/`. The app requests notification permission, registers its device token with the backend, and opens the conversation when a notification is tapped. Deploy the backend changes and install a newly built Android app before testing.

Do not commit `google-services.json` or service-account credentials.
