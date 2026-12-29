# Whisper upgrade roadmap

## Android composer and navigation follow-up

The Whisper recording shows the composer separated from the moving keyboard around 7.2 s and 16.2 s. In the reference recording, the picker remains visible in the space above a partially shown keyboard around 7.7 s. The recordings establish the visible symptom. They do not provide frame timings for the rebuilt app.

| Area | Implementation |
| --- | --- |
| Android IME | Capacitor SystemBars determines the final inset. On API 30 and later, `AnimatedKeyboardPlugin.java` interpolates that same window padding using Android's IME animation progress. It preserves the Keyboard event names and sends lifecycle events only at transition boundaries. `MainActivity.java` selects the implementation by API level. Earlier releases use the installed Capacitor Keyboard plugin. |
| Input surfaces | `useViewportHeight.js` measures the resized layout viewport on native Android and the visual viewport on web. `useComposerSurface.js` tracks the active surface, tab, keyboard visibility and measured resting height. Custom content occupies the portion of the reserved height still available above the IME. `InputBox.jsx` and `ComposerPanel.jsx` keep input focus explicit and retain the emoji grid after first use in the current conversation. |
| Navigation and drafts | `Chat.jsx` retains the active chat and draft beneath profile and settings views, making the covered chat inert. It clears the previous room's edit and reply targets when entering a different conversation. Explicit navigation uses directional browser View Transitions in `screenMotion.js` and `index.css`; reduced motion and unsupported browsers switch directly. |
| Timeline and gestures | `Messages.jsx` avoids redundant end-scroll writes. The virtualizer keeps its existing message keys, end-follow and prepend correction. `HomeFilterPager.jsx` and `motion.js` use release velocity and sampled spring offsets for compositor-driven settling. `ZoomableImage.jsx` uses motion values during pinch, pan and drag-to-dismiss. `AttachmentMessage.jsx` retains the thumbnail until the original decodes and supplies thumbnail bounds for the viewer transition. |

The final phone acceptance check is a repeat recording of keyboard, emoji and attachment switching on the affected phone, including gesture navigation, system Back and the user's keyboard. The API 24–29 keyboard fallback also requires a device run.

The production two-account browser regression passed. On chat entry the composer was available and unfocused. A typed draft and its original textarea survived opening the peer profile and returning. Receiving a live message retained the header and composer nodes. Chromium recorded five layouts, 13 style recalculations and 123 ms of aggregate main-thread task time on the receiving page during that single send window. This is a local diagnostic sample and does not measure message delivery latency. Offline reload and outbox drain, account isolation, settings, search and the filter pager also passed. The extended journey is in `backend/tests/integration/replica.cjs`.

### Verification of this follow-up

- The composer interaction suite passed at 390 × 810, 320 × 620, 800 × 360 and 1280 × 780. It exercised light and dark themes, reduced motion, keyboard replacement, selection and emoji insertion, sheet dragging, attachment selection and timeline anchoring while reading older messages. Mobile keyboard resizing in these browser tests was simulated.
- Frontend lint, 26 unit tests, the Vite production build and Capacitor Android sync passed. Gradle assembled both the debug and unsigned release APKs and passed the debug unit-test task. In each APK, all 14 files from the Vite output matched the packaged web files byte for byte.
- The mobile-width media viewer regression passed with the original image request forced to fail. The cached thumbnail remained usable, zoom and reset worked, dragging closed the viewer, and the original thumbnail element stayed mounted.
- On an API 36 emulator, the debug APK cold-launched and the composer fixture ran inside its WebView with the real Android soft keyboard. Tapping the initially unfocused input reduced the viewport from 867 to 554 CSS px. The emoji picker replaced the keyboard, attachments opened, and the keyboard returned after reopening emoji. The textarea kept its identity and the final timeline bottom gap was 1 px. The sampled WebView frames captured only the two endpoint heights. This verifies the handoff states; visual continuity between them and physical-device frame pacing remain open.
- For the 390 × 800 Chromium fixture with 6,000 messages and 15 arrivals over 90 frames, the pre-change sample recorded 67 React commits, 310.7 ms aggregate render time, 16.7 ms median frame interval and 16.8 ms p95. The rebuilt sample recorded 56 commits, 609.5 ms aggregate render time, 16.7 ms median and 49.9 ms p95. Frames over 25 ms increased from zero to 11. Both samples reported zero observed long tasks and zero cumulative layout shift. Other workloads were running during the rebuilt sample. These runs do not establish a frame-rate improvement or a sustained Android frame rate.

- Repeating the rebuilt fixture with the emulator closed and Gradle finished produced 56 commits, 638.4 ms aggregate render time, 16.7 ms median, 33.4 ms p95, 16 intervals over 25 ms, one long task and zero cumulative layout shift. Tail frame times and aggregate render time were worse than the pre-change sample on both rebuilt runs. Profile React render cost and virtualizer measurement during bursts on target hardware before making a performance claim.

## UI rendering and Android WebView verification

### Changes and evidence

| Area | Finding and change | Affected files |
| --- | --- | --- |
| First paint | The bootstrap used the last resolved theme while Settings used the saved mode. A system-theme change could briefly show the wrong background. Bootstrap now resolves the same preference as React and applies the explicit text size before mounting. The theme metadata and dark launch color match the shell. Android persists the mode for the next activity launch and applies the color to the window and WebView. | `frontend/index.html`, `src/App.jsx`, Android `MainActivity.java`, `WindowThemePlugin.java`, `values-night/colors.xml` |
| Navigation and live chat | Each screen change faded the whole content tree, including content already available locally. Removed that animation and a second assignment of the room's cached message list. Typing heartbeats now refresh a timer in the room header. Identical presence values retain their state identity. Room changes clean up the typing subscription and timers. | `src/components/Chat.jsx` |
| Timeline | Visible rows repeatedly formatted their own and neighboring timestamps, including dates with no separator. Reused date/time formatters, compute day labels only at date boundaries, skip grapheme segmentation when text cannot start with an emoji, and reuse unchanged timestamp components. Combined virtual row lookup work and skipped selection scans when the selection is empty. The optimistic identity and history anchoring paths remain in use. | `src/utility/Messages.jsx`, `src/lib/config.js`, `src/lib/messageLayout.js` |
| Keyboard and viewport | The shell and composer subscribed independently to browser resize signals. The shell now writes changed viewport dimensions before paint and emits one notification per distinct size. The composer consumes that signal alongside the native keyboard events. Android retains its existing resize and inset configuration. | `src/lib/useViewportHeight.js`, `src/lib/useComposerSurface.js` |
| Filter pager and media | Search or selection could start during a pending filter snap. Disabling the pager now clears an interrupted snap as well as an active drag. Image/video previews retain supplied dimensions when a thumbnail decodes. Renewing a token no longer invalidates the download callback and releases a displayed preview solely because credentials changed. | `src/utility/HomeFilterPager.jsx`, `src/utility/AttachmentMessage.jsx` |

Paths starting with `src/` are relative to `frontend/`. This pass added no runtime dependencies and requires no data migration or backend configuration change.

### Local measurements

| Workload | Before | After |
| --- | ---: | ---: |
| React Profiler aggregate render duration, 6,000-message timeline, 15 inserts over 90 animation frames, 390 × 800 | 1,340 ms across 56 commits | 581 ms across 58 commits |
| 95th-percentile animation frame interval in the same run | 83.3 ms | 50.0 ms |
| Frame interval, 360 px mobile viewport, same burst without the profiler, median / p95 | 16.7 / 100.0 ms | 16.7 / 33.3 ms |
| Frame interval, 1,280 px desktop viewport, same burst without the profiler, median / p95 | 16.7 / 66.8 ms | 16.7 / 33.4 ms |
| Formatting 1,000 historical timestamps and day labels, median of three local Node runs | 285 ms | 35 ms |

The browser figures are individual headless Edge development runs on Windows. An intermediate run reached 1,485 ms and a 116.6 ms frame interval, illustrating run-to-run variability. The final run still missed the 16.7 ms frame budget. Aggregate React render duration excludes browser painting. The formatter comparison checked the displayed output of both versions for all 1,000 inputs, normalizing whitespace. None of these figures measure Android GPU frames or network delivery latency. `frontend/tests/timeline.browser.jsx?profile` enables React profiling in the timeline fixture.

### Regression coverage and release limits

- To repeat the 390 px React measurement, run `node tests/composer.browser.cjs --profile-timeline` from `frontend` with `PLAYWRIGHT_MODULE` pointing to Playwright Core and `CHROMIUM_PATH` pointing to a local Chromium or Edge executable. The same command without the flag runs the interaction suite.
- A repeat with that command recorded 56 commits, 493 ms aggregate React render time and a 33.3 ms p95 frame interval. Slow-network paint continuity, a full visual sweep of custom accent combinations and Android background-to-foreground frame capture remain unmeasured.
- Timeline and media geometry passed at 320, 360, 390, 430 and 1,280 px, with light/dark themes and font sizes from 14 to 19 px. The 6,000-message fixture preserved the reading anchor on append and prepend, supported jumps, and played no entrance animation on cached rows or receipts. The burst ended with 17 mounted rows at 360 px and 19 at 1,280 px. The IndexedDB fixture passed indexed search and account isolation.
- Composer interaction checks passed at 390 × 810, 320 × 620, 800 × 360 and 1,280 × 780, including simulated keyboard events, emoji search, draft selection, attachments, multiline input and reply previews. Initial development fixture navigations timed out during module loading. The composer test now uses its own Vite dependency cache and an explicit test entry.
- Frontend ESLint and 26 Node tests passed, including a new first-paint preference regression in `frontend/tests/themeStartup.test.js`. Unit coverage includes duplicate receipts, offline recovery, history merging, gesture direction and composer geometry.
- The local MongoDB and production Edge integration passed live sending, idempotent retries, receipts, offline edits, delta reconnect, document transfer, offline reload, outbox draining, logout and account isolation. The mobile pager test passed rapid taps, empty filters, selection, back events, separate vertical offsets, virtualization and reduced motion.
- The extended `backend/tests/integration/replica.cjs` browser journey opened search and returned to the active filter, navigated to Appearance, switched through light, dark and system modes, followed an emulated system theme change and restored the large font after reload.
- The production web build and Capacitor sync succeeded. Gradle assembled the debug APK and completed its unit-test target. The Android unit suite contains one example test. All 14 web assets in the APK matched the production output byte for byte. Build warnings included an outdated Browserslist database and a 598 kB minified Chat chunk.
- Physical Android verification remains open. Check cold launch with a saved theme opposite to the system theme, background return after a system theme change, short and tall keyboards, keyboard-to-panel handoff, status/navigation bars and gestures on a real phone. Android selects its earliest system splash before the activity reads its saved mode. Verify media-heavy scrolling, nested settings/profile navigation and rapid reply/reaction/edit/delete interactions on low-end hardware with a WebView frame trace. No physical-device frame rate, battery measurement or zero-flash result is available.

## Scope and checkpoint

Keep React, Tailwind CSS, Capacitor, Node.js, Express, MongoDB, Socket.IO and Firebase. Keep the current screens, light and graphite themes, navigation, chat gestures, typography and behavior. The upgrade changes how the existing screens load, store and synchronize data. Preserve direct requests and blocking, room membership and moderation, group activity, pin and mute, notifications, edit/delete/reactions/replies/forwarding, voice and attachments, search, account and device management, and Android update and share flows.

The pre-upgrade audit covered the working tree, including the in-progress Android notification actions and composer/media changes. The local Git tag `whisper-pre-upgrade-checkpoint` points to `ac863d75bda74a6a53a2528ea46e8ed29eab407e`, based on `842a010`. It captures the 24 modified tracked files and four reviewed untracked files. A credential-pattern review excluded ignored environment files, local SDK configuration and generated output from the snapshot. Firebase client configuration already in the parent is separate from the server service-account credentials. The working tree includes the Phase 1–10 upgrades and the Phase 11 local integration audit. The baseline below describes the pre-upgrade checkpoint.

Source review covered the API routes, controllers, models, services, configuration and tests, the React entry points and utilities, the Capacitor Android source, manifest, dependencies and native bridges, and the README, lockfiles, Dockerfiles and release metadata. Generated assets, dependencies, IDE files and release binaries were inventoried as artifacts. Findings about request counts, concurrency and scaling are based on the source unless marked measured below.

## Baseline and release targets

| Baseline item | Observed in this audit |
| --- | --- |
| Installed stack | Express 4.22.3, Mongoose 7.8.14, Socket.IO server 4.8.4 and client 4.7.4, React 18.2.0, Vite 4.5.2, Tailwind 3.4.1, Capacitor 8.6.3, Firebase JS 11.10.0 and Admin 13.10.0 |
| Automated checks | 26 backend tests and 4 frontend tests passed with Node 24.24.0. Frontend ESLint passed with zero warnings. These are repository tests, including mocked controller cases. |
| Production web build | Vite built 606 modules in 7.54 s. Reported gzip sizes were 105.83 kB for entry JS, 146.28 kB for the lazy Chat chunk, 83.05 kB for the lazy emoji picker and 14.02 kB for CSS. The entry and Chat chunks total 252.11 kB gzip before other resources. Build succeeded with an outdated Browserslist data warning. |
| Existing local history | A localStorage snapshot keeps up to 20 rooms and 200 confirmed messages per room, subject to quota. The React memory cache holds up to 10 histories and only admits loaded histories of up to 500 messages. The history API returns the entire visible conversation. |
| Current timing limits | 30 s default JSON API timeout, 10 s optimistic text acknowledgment timeout, 30 s media acknowledgment timeout. The socket packet cap is 4 MB, with approximately 3 MiB wire and 15 MiB inflated attachment limits in the backend. These are configuration values, not latency measurements. |
| Unmeasured | Live MongoDB plans and collection sizes, production API and Socket.IO latency, browser paint and scroll performance, Android build and on-device FCM behavior, memory, battery and data usage. No live backend, configured database or FCM deployment was contacted. No Android device or emulator was attached. |

**First implementation gate.** Benchmark the checkpoint and every phase on the same isolated MongoDB replica-set fixture, production web build, Chromium and a named mid-range physical Android device. Include a user with 200 chats, a DM with 10,000 messages, a busy group with 100 members, and media and legacy fixtures. Record device and network conditions, cold/warm/offline runs, sample sizes, p50/p95/p99, request counts, payload bytes, query execution stats, JS/Node and Android memory and reconnect behavior. Use network tracing and user timing marks for launch-to-first-inbox, tap-to-visible-chat, send-to-pending, send-to-commit, commit-to-other-device, and reconnect-to-convergence. Run query `executionStats` on staging data and record documents/keys examined, rows returned, sort spills and latency. Include a normal network, a mobile-shaped link, a packet-loss case and airplane mode. [MongoDB explain results](https://www.mongodb.com/docs/manual/reference/explain-results/)

**Provisional acceptance budgets.** Confirm against that fixture before turning them into release gates. Aim for p95 ≤ 150 ms from opening a cached chat to recent messages being visible, ≤ 75 ms from tap to a durable optimistic row, ≤ 600 ms to a cached inbox from app launch and ≤ 1 s from send to committed acknowledgment on the designated mobile profile. Aim for one history fetch for a deduplicated cache miss and zero full-history downloads on normal reconnect. Initially return up to 50 messages per page. Require convergence after retry, zero duplicate committed messages in fault tests and zero account/room data exposure. Track relative changes in compressed bytes, scroll jank, memory, battery and search latency versus the benchmark.

## Target architecture

```mermaid
flowchart LR
    UI["Existing React and Tailwind screens"] --> Client["Account-scoped chat repository and sync coordinator"]
    Client <--> Android["Capacitor bridge and Android SQLite"]
    Client <--> Web["IndexedDB and web app shell"]
    Client <--> API["Express commands, snapshots and delta API"]
    Client <--> Socket["Socket.IO live events"]
    API <--> Mongo["MongoDB messages, membership, receipts and durable events"]
    Mongo --> Publisher["Retryable event and push publisher"]
    Publisher --> Socket
    Publisher --> FCM["Firebase Cloud Messaging"]
    FCM --> Worker["Android notification receiver and WorkManager"]
    Worker <--> Android
    Worker --> API
    API <--> Redis["Redis cache and rate limits"]
    Socket <--> Redis
```

- MongoDB owns canonical messages, membership, receipt state and durable changes. Use the existing Mongo message ID as canonical identity and a stable client operation ID for retries. Acknowledgment follows the durable write. Redis can accelerate derived reads and distribute live events.
- The UI reads from an account-scoped local repository. Server snapshots, delta pages, acknowledgments and socket events merge through the same transactional apply path. The outbox and optimistic row are committed together. Server revisions govern accepted edits, removals and receipts. FCM is an alert and synchronization hint.
- Keep three cursor types explicit. History pagination uses a stable `(timestamp, _id)` pair. Read state advances through an authorized message boundary. Delta synchronization uses a server-issued opaque cursor over committed changes, including changes to old messages. Wall-clock timestamps alone cannot represent all three.
- Add API response versions and server capabilities before enabling new clients. Keep old Android and web clients interoperable while upgrading endpoint by endpoint. Deploy compatibility readers and authorization fixes first, gate new writers separately, and keep MongoDB as the rollback path.

## 1. MongoDB and API optimization

**Baseline findings.** Chat opening used an unbounded history read with timestamp-only ordering. The inbox populated every group member, scanned histories for full preview documents and could fall back to one database request per room. Direct unread counts did not use each viewer's clear-history cutoff. Firebase authentication upserted sessions during normal requests. Initial history loading could emit one delivery command per message, and initial socket connection could repeat inbox requests already started by the client.

**Affected.** [Message API](backend/controllers/messageController.js), [inbox](backend/controllers/roomController.js), [sessions and profiles](backend/controllers/userController.js), [socket handlers](backend/index.js), [models](backend/models/), [readiness](backend/routes/healthRoutes.js), [MongoDB settings](backend/config/db.js), [chat](frontend/src/components/Chat.jsx), [timeline](frontend/src/utility/Messages.jsx), [history requests](frontend/src/lib/messageHistory.js), [shared content](frontend/src/utility/RoomSharedContent.jsx).

- [x] Load the newest 40 messages in the current client, including when displaying a local snapshot. Older pages load on demand with a scroll anchor. Deep links and replies can open a historical window. Newer pages reconnect that window to the live end. In-chat search has its own paginated query. Group details and contact profiles request filtered shared content separately.
- [x] Add stable timestamp/ID history and storage cursors, checked against the requested scope, and maintain membership checks on every request. History returns chronological rows, including same-timestamp messages, undated legacy rows and hidden-message placeholders. The unparameterized history request still returns the legacy array, and the unparameterized storage request retains its existing response.
- [x] Add the compound timeline index, separate room membership and removed-member indexes, an inbox request index, media-reference indexes and an active-session listing index. Existing indexes and uniqueness constraints remain in place.
- [x] Resolve direct peers in one projected batch. Load only room fields needed in the inbox, and fetch one latest visible preview per room in a projected lookup. Calculate direct unread counts in a separate aggregate with clear-history, hidden-message and deleted-message filters. Keep the existing group notification behavior and independent preview/unread error handling. Batch profile lookups remain capped at 100 IDs, deduplicated before querying.
- [x] Coalesce identical history and profile self-reads in flight, skip the duplicate initial-connect inbox requests, and batch delivery acknowledgments for a history page. Reuse verified Firebase sessions via a read before considering an upsert. Keep the existing liveness endpoint and add `GET /health/ready` for MongoDB connection status.

**API and rollout.** Deploy the backend first. The timeline calls `GET /api/messages/getMessages/:room?limit=40`, then uses `before`, `after` or `around=<messageId>` as appropriate. The paginated history response is `{ messages, nextCursor, newerCursor }`. `q` scopes a page to in-chat search and `shared=1` scopes it to media, files and links. `GET /api/messages/storage?limit=40` provides an optional `nextCursor`; the existing storage screen still loads the complete inventory for its totals. Existing installations require no data migration or receipt backfill. For controlled index deployment, set `MONGO_AUTO_INDEX=false` on the backend and prebuild the declared additive indexes on staging, then production. Keep existing indexes until query-plan and write-load comparisons justify retirement. Test the preview lookup against the target MongoDB version and topology. [MongoDB lookup and index behavior](https://www.mongodb.com/docs/manual/reference/operator/aggregation/lookup/)

**Verification and remaining measurement.** The 30 backend and four frontend tests passed, along with frontend ESLint and the production build. The build reported 105.92 kB gzip for entry JavaScript and 147.63 kB for Chat. Regression cases cover stable cursor ordering, legacy undated history, forward traversal, clear-history boundaries, hidden replies, banned viewers, inbox errors and unread visibility, and Firebase session reuse/revocation. Runtime benchmarks and MongoDB `executionStats` still require a staging replica set. Compare the old and new query plans, confirm previews use the compound timeline index, and record requested rows, documents examined, receipt writes and response sizes. Materialized inbox summaries, unread watermarks and receipt migration need query evidence and the durable synchronization design. Keep legacy receipt arrays until that migration can preserve sparse state. Deploy-specific pool tuning and production tracing depend on the same measurements. [MongoDB explain results](https://www.mongodb.com/docs/manual/reference/explain-results/)

## 2. SQLite on Android and IndexedDB on web

**Implemented.** [The chat repository](frontend/src/lib/localDb/repository.js) uses [IndexedDB](frontend/src/lib/localDb/indexedDb.js) on web and the [native SQLite helper](frontend/android/app/src/main/java/com/whisper/chat/WhisperLocalDatabase.java) through a thin [Capacitor bridge](frontend/android/app/src/main/java/com/whisper/chat/LocalStoragePlugin.java) on Android. Android uses the platform `SQLiteOpenHelper` and WAL, so no SQLite plugin, ORM or runtime dependency was added. The bridge uses Capacitor's native task handler. Both stores use the same account-scoped record kinds and payloads. [Android SQLiteOpenHelper](https://developer.android.com/reference/android/database/sqlite/SQLiteOpenHelper), [MDN IndexedDB transactions](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB)

- [x] Store conversations with unread counts, confirmed messages with read and delivery receipts, profiles, attachment metadata, message requests, pending messages and named checkpoints. Recent history is indexed by account, room, timestamp and message ID. The second index supports sender/client-ID lookup and pending status ordered by retry time. History pages can commit data and a cursor together. Confirming an outgoing message commits the server row and removes its pending row in one transaction.
- [x] Load saved inbox state and recent history into the existing Chat views while Phase 1's network requests run normally. Phase 4 builds on the local pending storage with a durable outbox and automatic retry.
- [x] Create versioned SQLite and IndexedDB schemas. The version 1 to 2 migration adds the client-ID/status index without recreating records. SQLite transactions and IndexedDB upgrade/record transactions roll back on failure. IndexedDB closes its handle on version changes, reports blocked upgrades, and retries opening on a subsequent mount.
- [x] [Migrate owner-keyed legacy history](frontend/src/lib/localDb/migrate.js) without overwriting newer rows. Remove the legacy key after commit and leave it available for retry if migration fails. The old unowned rooms, profiles and recent searches are excluded from migration. Room and profile rows repopulate from authenticated responses, and new search recents are scoped to the viewer. Existing account-keyed download blobs stay in their original cache, while qualifying history rows supply attachment metadata to the repository.
- [x] Invalidate the local account handle on logout, delete its SQLite or IndexedDB rows, clear its downloads and legacy data, and retry interrupted cleanup on startup. Database generations reject stale reads and writes after purge, including writes from a tab with an older handle. Download leases also expire across tabs. Unavailable storage is reported and online chat can continue.
- [x] Move Android's saved Whisper session into a separate Keystore-backed vault. Delete the legacy WebView session after a successful migration and clear the vault on logout before remote cleanup. The browser keeps its existing auth mechanism and the chat database contains no session tokens. Android backup rules exclude the chat database and credential state. Small theme, font and input preferences stay in localStorage. [Android Keystore](https://developer.android.com/privacy-and-security/keystore), [Android backup rules](https://developer.android.com/identity/data/autobackup)

**Verification.** The [Edge IndexedDB check](frontend/tests/localDb.browser.js) passed migration, account isolation, stale-handle rejection, reopen, timeline ordering, pending reconciliation and transaction rollback. Gradle built the debug app and the [Android instrumentation APK](frontend/android/app/src/androidTest/java/com/whisper/chat/WhisperLocalDatabaseTest.java). The SQLite version upgrade, pending lookup, reopen and account purge test passed on an offline API 36 emulator. All 33 Node tests, frontend lint and the production web build passed.

**Rollout.** Ship the Android web bundle with the Android build that registers the storage bridge. The web release opens IndexedDB directly. While an older web tab holds the database open, the new tab reports the blocked upgrade and can retry on the next mount after the old tab closes.

**Boundaries for subsequent phases.** Local tables and download bytes are app-private or origin-private. The native credential vault protects credentials separately. Browser storage eviction can still remove the local database, so failed writes are reported without resetting queued records. Local search indexes, measured eviction budgets, delta reconciliation and native background access to queued media remain part of later phases. [Browser storage quotas and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)

## 3. Local-first application and chat loading

**Implemented.** The app starts the account database while the signed-in screen loads and shows the owner-scoped inbox, including profiles, avatars, unread counts and recent previews, as soon as the local read resolves. Returning Firebase users can view cached content while credentials and API data revalidate. Native launch still waits for the local Keystore read to identify the account. First sign-in requires a connection. An empty first-time cache shows loading, an empty result, or an offline message as appropriate.

**Affected.** [App.jsx](frontend/src/App.jsx), [Chat.jsx](frontend/src/components/Chat.jsx), [timeline merge](frontend/src/lib/historyWindow.js), [local repository](frontend/src/lib/localDb/repository.js), [IndexedDB adapter](frontend/src/lib/localDb/indexedDb.js), [native SQLite adapter](frontend/android/app/src/main/java/com/whisper/chat/WhisperLocalDatabase.java), [Vite build](frontend/vite.config.js), and the [web shell worker](frontend/app-shell-worker.js).

- [x] Fetch current inbox, requests and the latest message page in the background. Coalesce identical background reads, skip duplicate reconnect and online refreshes, and keep the active chat mounted during token rotation. Cached state remains visible during transient failures. Server access failures clear the affected history. Offline access uses the last saved owner and is cleared on detected revocation or logout.
- [x] Render the recent local page on room open and check the latest server page when stale. Older pages use stored server cursor links to read an exact cached page before trying the network. Migrated histories without links can page by local timestamp and message ID. Preserve the visible message anchor when prepending and retain already loaded overlapping history when refreshing. Search/reply jumps still use the bounded server lookup for uncached targets.
- [x] Pre-cache the versioned production web shell and built assets after a successful online visit. Keep authenticated responses, message data and credentials out of the service worker cache. A newly installed worker activates after older controlled tabs close. Capacitor continues to use its bundled shell. [MDN service worker lifecycle](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers)

**Verification and limits.** Edge passed cached-page and local-keyset IndexedDB tests, and served the production HTML and entry bundle from Cache Storage after the fixture stopped serving assets. Frontend lint and the production build passed. The Android storage changes compile against SDK 36. The client refreshes the latest page and uses explicit invalidation for known changes. A complete replay of missed edits and historical gaps remains a delta synchronization deliverable.

## 4. Optimistic messaging and persistent offline queue

**Implemented.** Text, replies, emojis, images, files, GIFs, voice and forwards appear immediately in the timeline. Edits and both deletion actions are projected while queued. The composer clears drafts only after local commit. Pending and uploading rows reconcile to one sent row on a matching server acknowledgment or live event. Delivery and read receipts merge without downgrading. A confirmed media upload can also populate the existing local download cache.

**Affected.** [Outbox coordinator](frontend/src/lib/outbox.js), [local repository](frontend/src/lib/localDb/repository.js), [message state](frontend/src/lib/messageState.js), [Chat](frontend/src/components/Chat.jsx), [composer](frontend/src/utility/InputBox.jsx), [timeline](frontend/src/utility/Messages.jsx), [command input](backend/services/messageCommandInput.js), [Mongo commands](backend/services/messageCommands.js) and [command ledger](backend/models/MessageCommand.js).

- [x] Commit commands and staged upload chunks in one account-scoped SQLite or IndexedDB transaction. Assign a durable sequence independent of wall-clock changes. Media chunks are bounded to 96 KiB of wire data before encoding so SQLite never needs to read a multi-megabyte cursor row. Acknowledgment commits the canonical message, when available, and removes the command and staged bytes together. Existing Phase 2 pending text migrates with its original ID.
- [x] Use stable client IDs with `POST /api/messages/command`. Socket.IO sends with an ID, existing forwarding requests and Android notification replies use the same command service. The service checks current room access and compares an immutable fingerprint covering command kind, room, referenced message, text and media identity. In a MongoDB transaction it writes the message or mutation and its unique account/operation outcome. Replay returns the acknowledged canonical state when still visible, or a successful acknowledgment without a message after history deletion. Older ID-less socket sends keep the legacy path.
- [x] Drain in FIFO order within a chat while another chat can progress during backoff. Use Web Locks where available and a local database lease otherwise. Reopen, online, visibility and socket reconnect wake the outbox. Retry network errors, 408, 425, 429 and 5xx with jittered backoff and bounded server retry hints. Definitive failures offer manual retry or dismissal. Edits compare against the original text and report a conflict if another edit committed first.
- [x] Test restart, offline staging, transient failures, rejection, replay after hard deletion and a connection lost after commit. Account logout retains the existing Phase 2 purge policy.

**Rollout and limits.** Deploy the backend before the updated web or Android client. Use a transaction-capable MongoDB replica set or sharded cluster. For deployments that manage collection creation explicitly, create `messagecommands` and its declared user index before enabling clients. Retain ledger rows for the lifetime of the author account so a late retry cannot recreate a hard-deleted message. Account deletion removes that author's ledger rows. The app outbox resumes when the app is open or reopened. Android notification actions continue to use their existing WorkManager worker. Reactions keep their existing online path. Socket and FCM fan-out run after the commit, with durable event publication and missed-event repair left to Phase 5. [MongoDB transaction considerations](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/)

**Verification.** All 40 Node tests passed, along with frontend lint and the production build. Tests cover offline enqueue, restart, per-chat order, a lost acknowledgment after server acceptance, terminal retry, receipt merging, authorization and idempotency. Backend transaction tests use controlled model fixtures. A live MongoDB replica set is still needed for rollout verification. Edge IndexedDB checks passed durable chunk storage, reopen, sequence ordering, lease ownership and account isolation. The Android debug and instrumentation APKs built successfully. An APK signature conflict and a fresh-emulator boot timeout prevented the new SQLite instrumentation cases from running in this session.

## 5. Delta synchronization and Socket.IO reliability

**Baseline.** Reconnect previously requested the room and request lists and fetched up to 40 active-chat messages. A missed edit, receipt or membership change could leave another device with stale rows. WebSocket-only transport also prevented connections on networks that allow HTTP polling.

**Architecture.** Authenticated `POST /api/sync/chat` bootstraps and resumes from versioned, account-scoped MongoDB change-stream tokens. MongoDB's oplog covers majority-committed writes from the API, legacy sockets and Android notification actions. The endpoint projects current, authorized data and drains up to 100 changes per response. Each response coalesces message IDs and uses batched reads for affected messages, room previews, unread counts and profiles. It ships room membership and request changes, message edits, deletions, reactions and receipts, with viewer-specific handling for hidden messages, cleared history and profile privacy. [MongoDB change streams and resume tokens](https://www.mongodb.com/docs/manual/changestreams/)

**Affected.** [Sync endpoint and watcher](backend/services/chatSync.js), [Socket.IO server](backend/index.js), [room summaries](backend/controllers/roomController.js), [history projection](backend/controllers/messageController.js), [client coordinator](frontend/src/lib/chatSync.js), [Chat](frontend/src/components/Chat.jsx), [IndexedDB adapter](frontend/src/lib/localDb/indexedDb.js), [local repository](frontend/src/lib/localDb/repository.js) and [Android SQLite](frontend/android/app/src/main/java/com/whisper/chat/WhisperLocalDatabase.java).

- [x] Capture the cursor before reading a snapshot. Subsequent requests replay overlapping changes, with stable message IDs and revision-aware merging. On a normal reconnect, the client resumes from its checkpoint and keeps the current chat and history window in place.
- [x] Commit deltas, local revocations and the checkpoint together. Compare the previous cursor in the SQLite or IndexedDB transaction so concurrent tabs cannot overwrite a newer page. Reconcile UI state from local storage after another tab commits. An ordered, single-flight drain handles duplicate hints, retries and missed events.
- [x] Use current room access and account history rules when projecting each response. Remove cached messages, history checkpoints and attachment metadata when access is revoked or a room's hide/clear policy changes. An expired cursor triggers a snapshot of the inbox, requests, prioritized profiles and the latest 40 messages for the active chat. Confirmed history repopulates on demand. Pending outbox entries and upload chunks survive the repair.
- [x] Coalesce Socket.IO wake-up hints and use HTTP catch-up on reconnect, network return, foreground and a 45-second foreground repair timer. Acknowledged joins restore the active room subscription. Negotiated clients receive fewer duplicate message and receipt payloads, and older clients keep their existing event handlers. Typing remains ephemeral. Socket.IO starts with HTTP polling and upgrades to WebSocket when available. [Socket.IO client options](https://socket.io/docs/v4/client-options/), [delivery guarantees](https://socket.io/docs/v4/delivery-guarantees/)

**Rollout and limits.** Deploy the backend first with a MongoDB replica set or sharded cluster supporting change streams and a database role with read and change-stream privileges. The oplog window determines how long a client can replay a saved cursor. Retention exhaustion, topology resets and hard message deletes without a room post-image trigger snapshot repair. Older or standalone servers retain the legacy refresh path. Existing local database schemas accept the new checkpoint record without migration. HTTP polling requires session affinity if Socket.IO is later spread across multiple workers. Presence remains process-local. Monitor oplog age, delta latency, fallback frequency and change-stream scan load before widening rollout. [MongoDB change-stream availability](https://www.mongodb.com/docs/manual/changestreams/), [Socket.IO multi-node deployment](https://socket.io/docs/v4/using-multiple-nodes/)

**Verification.** The 48 Node tests passed, including simulated devices catching up after a prolonged gap, a network change between pages, concurrent commits, out-of-order message state, account scoping and permission-filtered projection. A local Socket.IO test passed with two clients, polling-only transport and reconnect subscriptions. Frontend lint and the production build passed. Android debug and instrumentation APKs built. The headless Edge IndexedDB fixture timed out before reporting a result, and no Android device was attached to run the SQLite instrumentation. Live replica-set replay and physical-device network switching still need staging verification. [Backend tests](backend/tests/chatSync.test.js), [client tests](frontend/tests/chatSync.test.js), [IndexedDB fixture](frontend/tests/localDb.browser.js), [Android instrumentation](frontend/android/app/src/androidTest/java/com/whisper/chat/WhisperLocalDatabaseTest.java)

**Migration and risk.** Cut a migration epoch after all authoritative writers emit events, including old-client routes, native replies, group system messages and deletion jobs. Seed snapshots from existing Mongo state as of that epoch. Use a leased publisher with retries and duplicate-safe side effects, and monitor publication lag, retention and catch-up backlog. Before horizontal scale, replace process-local deletion coordination with durable state/transactional guards and test cross-node revoke and eviction.

## 6. Redis caching

Whisper uses Redis for derived data and short-lived coordination. MongoDB owns conversations, membership, profiles, messages and receipts. The authenticated delta endpoint continues to project committed data from MongoDB. [Redis connections and failure handling](https://redis.io/docs/latest/develop/clients/nodejs/produsage/)

- [x] Cache public profile projections for 60–70 seconds. Each lookup checks MongoDB for account existence, profile revision and privacy settings. The private self-profile comes directly from MongoDB.
- [x] Cache inbox previews and unread counts for 8–10 seconds. Each lookup checks room access and current preferences in MongoDB. Keys include the viewer, eligible rooms and history visibility. The Mongo change stream invalidates room activity after message and receipt writes and rotates the cache namespace on unscoped hard deletion or watcher interruption.
- [x] Maintain per-account, per-socket presence leases for 45 seconds with a 15-second renewal. Authorized typing state expires after four seconds. Joining a room can recover an active indicator. Redis failure falls back to in-process presence and live Socket.IO typing.
- [x] Rate-limit sign-in and signup together at 40 requests per minute per IP. Signed-in limits are 120 per minute per account for each search, chat sync and message commands, and 60 per minute for link previews. HTTP 429 includes `Retry-After`. During an outage each worker enforces a bounded local limit.
- [x] Bound Redis command waits to 100 ms, disable the offline queue and pause cache traffic briefly after errors. MongoDB serves reads during Redis downtime. Socket.IO uses the in-memory adapter on single-instance deployments.

| Backend variable | Deployment use |
|---|---|
| `REDIS_URL` | Optional Redis endpoint. Use `rediss://` and private networking in production. Store credentials in the deployment secret manager. Use a server version supported by the installed client, such as Redis 7.2, 7.4 or 8.0, with key, sorted-set and Lua scripting permissions. |
| `REDIS_KEY_PREFIX` | Defaults to `whisper`. Use a distinct prefix for each environment. Workers in the same environment share the prefix. |
| `WHISPER_TRUST_PROXY_HOPS` | Defaults to zero. Set the exact trusted proxy hop count on deployments with a fixed proxy path so pre-authentication limits use the client IP. |
| `SOCKET_IO_REDIS_ADAPTER` | Set to `true` on multi-worker deployments. Enable sticky sessions for HTTP polling. The adapter initializes before the HTTP listener, with local operation on startup timeout. |
| `SOCKET_IO_REDIS_URL` | Optional separate Pub/Sub endpoint for multi-worker fan-out. Defaults to `REDIS_URL`. Use the same endpoint and prefix across workers. |

Deployment uses one Redis command connection per worker and two dedicated Pub/Sub connections when the adapter is enabled. Keep rate-limit and presence keys on a capacity-managed Redis instance. Allow the adapter's namespaced Pub/Sub channels in its Redis ACL. Cross-worker live fan-out can pause during Redis downtime, and durable deltas repair missed chat changes. Legacy broadcasts target current account rooms, so a stale socket subscription alone cannot receive chat content. [Socket.IO Redis adapter and session affinity](https://socket.io/docs/v4/redis-adapter/)

The 38 backend tests cover cache hits, scoped invalidation, profile privacy and deletion, presence and typing expiry, and local rate-limit fallback. The real Redis client test also injects a stalled TCP connection and verifies the command deadline. A live Redis deployment, multi-worker recovery and production load measurements remain unverified. [Redis integration](backend/services/redisRuntime.js), [presence, typing and rate limits](backend/services/redisEphemeral.js), [tests](backend/tests/redis.test.js)

## 7. React rendering and search optimization

**Baseline.** The timeline previously mounted one row per loaded message. With 6,000 loaded messages that meant 6,000 message rows, including off-screen bubbles and media controls. Search waited for both remote requests and repeated work when requests completed after the user changed the query.

- [x] Render a measured window of variable-height message rows with TanStack Virtual. Stable keys retain a row when an optimistic message is acknowledged. Date separators and sender grouping use the full loaded sequence. Reply and search jumps use message IDs. Focused rows and active voice playback stay mounted outside the visible window. Prepending history preserves the reader's position, and appends follow the tail within 32 pixels of the bottom. [TanStack Virtual API](https://tanstack.com/virtual/latest/docs/api/virtualizer)
- [x] Memoize conversation rows, keep their interaction handlers stable, defer off-screen layout with CSS and use keyed lookups for reply originals and room results. Retain the current bubble, media, selection and conversation layout.
- [x] Search saved messages in batches using the shared SQLite and IndexedDB account, room and timestamp index. Home search checks the latest 40 cached records per eligible conversation. In-chat search checks up to 320 recent cached records and the full loaded timeline. Substring matching runs over those indexed ranges. The storage schemas require no migration.
- [x] Debounce remote search by 250 ms, cancel requests as the search changes, and merge local, remote and paginated results by message ID. People and message results can arrive independently. MongoDB groups conversations with no history cutoff into one indexed room condition while retaining per-room cutoffs and the existing search cursor. A browser test also caught and verified the fix for revocations leaving stale conversations in local search.

Edge exercised a 6,000-message timeline at 1,280 and 360 pixels. It mounted 23 and 20 message rows respectively, and passed off-screen jumps, append and prepend anchoring, jump to latest and horizontal overflow checks. Real IndexedDB checks passed for cached search, account isolation and revocation cleanup. The 52 Node tests, frontend lint and the production build passed. The compressed Chat bundle grew from 153.53 kB to 169.26 kB. Physical Android, production render timings and live MongoDB query plans remain unverified. [Timeline fixture](frontend/tests/timeline.browser.jsx), [IndexedDB fixture](frontend/tests/localDb.browser.js), [Search tests](frontend/tests/timelineView.test.js)

## 8. Native Android FCM Reply and Mark as read

- [x] Render account-targeted FCM data messages natively in the background. A room has one Android MessagingStyle notification with up to eight recent entries, sender avatars and a tap that opens the conversation. Message IDs suppress duplicates and timestamps order late deliveries. Foreground alerts go through the existing Capacitor handler, which suppresses alerts in the open chat. Notification channels, app settings, per-chat mute and sender avatar privacy still apply. The lock-screen public version shows a generic alert. Android 12 and later require authentication for inline actions. [Android notifications](https://developer.android.com/develop/ui/views/notifications/build-notification)
- [x] Queue RemoteInput replies, Mark as read and FCM token rotation in network-constrained WorkManager. Work requests contain an opaque ID. The app encrypts the action and its account/session binding with Android Keystore. A reply uses its action ID as the idempotency key and records successful sending before marking the original notification read. Credential renewal retains queued actions for the same sign-in. Logout clears the queue and alert state. Work retries back off and expire after eight attempts or 24 hours. [WorkManager task scheduling](https://developer.android.com/develop/background-work/background-tasks/persistent)
- [x] Share the read command across the REST and Socket.IO paths. It checks current room access and visible history before marking through a message. Older reads preserve newer alerts. Read watermarks suppress late pushes, and a normal-priority FCM update can clear alerts on another Android device. Token registration binds a credential to the active account and session. Firebase invalid-token responses remove the matching delivery target.

**Rollout.** Deploy the backend before the Android bundle so FCM includes the required recipient ID. Use the same HTTPS origin in `VITE_API_URL` for the web view and native action worker. Android needs its Firebase configuration and the backend needs its Firebase Admin credential. Updated clients create a new secure notification binding after sign-in and discard pre-upgrade notification work. Android notification permission and Google Play services govern delivery. The worker relies on Android scheduling and network availability. Force-stop pauses FCM and background work until the app is reopened. Background or locked delivery can also be delayed by Doze, battery settings and device policy. [Firebase Android delivery](https://firebase.google.com/docs/cloud-messaging/android-message-priority), [Firebase force-stop behavior](https://firebase.google.com/docs/cloud-messaging/flutter/receive-messages)

**Affected.** [Native notification service](frontend/android/app/src/main/java/com/whisper/chat/WhisperMessagingService.java), [conversation alerts](frontend/android/app/src/main/java/com/whisper/chat/ChatAlerts.java), [action worker](frontend/android/app/src/main/java/com/whisper/chat/NotificationActionWorker.java), [Capacitor bridge](frontend/src/lib/pushNotifications.js), [FCM payload](backend/services/pushPayload.js), [read command](backend/services/chatRead.js).

**Verification.** The API 36 emulator exercised foreground routing and the real Android alert renderer with injected data messages. The tests checked grouped history, deduplication, RemoteInput capture, previews, mute policy, stale-session navigation, and dismissal through an older message. Android reported the device locked during the locked-screen renderer check. An offline force-stop and reopen preserved the encrypted queued reply and its saved send progress. The 55 Node tests, frontend lint, web build, Capacitor asset copy, and Android debug and instrumentation builds passed. [Native notification tests](frontend/android/app/src/androidTest/java/com/whisper/chat/ChatNotificationTest.java), [restart test](frontend/android/app/src/androidTest/java/com/whisper/chat/NotificationRestartTest.java), [backend tests](backend/tests/notificationActions.test.js)

Live FCM delivery and token rotation on physical phones remain unverified, including background reply delivery after reconnect, cross-device read updates, lock-screen interaction, reboot, Doze and manufacturer-specific battery restrictions.

## 9. Media compression and local attachment caching

**Findings.** The previous composer compressed camera photos and sometimes gzipped other files. The legacy JSON upload base64-encoded the wire bytes. Downloads loaded the Mongo binary before checking the viewer's access. Cache entries had no explicit storage budget, and generating a voice waveform could decode the full file.

**Affected.** [Composer](frontend/src/utility/InputBox.jsx), [attachment display](frontend/src/utility/AttachmentMessage.jsx), [voice display](frontend/src/utility/VoiceMessage.jsx), [shared media](frontend/src/utility/RoomSharedContent.jsx), [Storage settings](frontend/src/utility/StoragePage.jsx), [download cache](frontend/src/lib/attachmentCache.js), [outbox](frontend/src/lib/outbox.js), [API client](frontend/src/lib/api.js), [sync and invalidation](frontend/src/components/Chat.jsx), [media routes](backend/routes/messageRoutes.js), [uploads](backend/controllers/messageCommandController.js), [downloads](backend/controllers/messageController.js), [media validation and thumbnails](backend/services/mediaPreview.js).

- [x] Resize gallery and camera JPEGs with a maximum 2,048-pixel side when needed. Use lossless gzip for eligible large PDFs and text files. Preserve the original bytes of supported files selected as documents and preserve GIF animation. Accept already encoded MP4 and WebM and generate a local video poster when the first frame becomes available. Static image bubbles request orientation-corrected 480-pixel WebP previews. Original bytes remain available on demand.
- [x] Upload through an authenticated binary endpoint with progress and the existing durable outbox, retry rules and idempotency ledger. Keep the legacy JSON endpoint. Bound new uploads to the existing 3 MiB wire limit and gunzip output to 15 MiB. Check membership before unpacking the body and apply the canonical send permissions at commit. Validate attachment formats and image dimensions, cap concurrent gunzip and thumbnail work, and retain the voice duration metadata limit. Check membership and message visibility before reading the binary on downloads. Serve protected originals with private no-store headers and single byte ranges for video.
- [x] Share in-flight downloads by account, asset and variant within the app instance. Stream the response into a bounded Blob, fetch previews only when visible or requested, and load originals on demand. Save confirmed outbound bytes in the download cache for offline access. Limit waveform work to one small decode at a time. Release preview and playback object URLs as their components unmount. Remove cached originals and previews when synchronized deletions and room visibility changes invalidate them.
- [x] Upgrade the existing `whisper-downloads` IndexedDB from v1 to v2, backfill size and recency metadata and preserve previously downloaded blobs within the cache budget. Use this store in Capacitor's Android WebView and the browser. Bound the device cache to 128 MiB and 1,024 entries using least-recently-used eviction and the in-memory cache to 12 MiB. Storage settings show the signed-in account's cached bytes and offer a download-only clear action. Outbox jobs and staged media remain in the separate chat database. Clearing downloads leaves those rows and server data intact.

**Rollout.** Deploy the backend before updating clients. Install `sharp` through the backend lockfile with optional platform dependencies enabled. Keep the existing replica-set requirement for message commands and allow a binary request body of at least 3 MiB plus 16 KiB through the reverse proxy. No MongoDB migration or new environment variable is required. Existing URLs and message references remain valid.

**Limits.** The binary body remains bounded and buffered in Express, and MongoDB continues to buffer an individual stored blob. Video playback downloads a bounded copy before opening it. Video transcoding, larger uploads, a native file cache, forwarded-blob sharing and object storage remain follow-up work. Android still uses the existing native open and save bridges. Browser or WebView storage quotas can evict cached downloads independently of Whisper's limit.

**Measurements.** On one local synthetic 1,600 × 1,200 JPEG, the original was 1,368,100 bytes and the prior base64 representation was 1,824,136 bytes before JSON framing. The new 480-pixel WebP preview was 50,746 bytes and generated in 48 ms on the development machine. These figures describe one fixture. Production bandwidth, decode memory and Android device performance still need measurement.

**Verification.** The 60 Node tests, frontend lint, production web build and Android debug APK build passed. Tests cover original document bytes, animated GIF response bytes, authorization before binary access, video byte ranges, thumbnail generation and upload progress after restart. Edge verified cache migration, account isolation, download deduplication, retry, eviction, cancellation on clear and retention of staged uploads. Physical-device playback, document open and save, the Android WebView cache migration and a round trip against a live deployment remain unverified. See the [backend media tests](backend/tests/mediaHandling.test.js), [outbox tests](frontend/tests/outbox.test.js) and [browser IndexedDB tests](frontend/tests/localDb.browser.js).

## 10. Security, account isolation and resource optimization

**Findings.** The existing hashed sessions, account-scoped command IDs, visibility checks and transactional commands provided the starting point. The audit found a destructive logout purge, global presence and legacy profile broadcasts, missing room checks on legacy reactions, unnecessary profile reads on Firebase refresh, a link-preview connection that resolved the destination again after checking it, and logs that could include raw database and authentication errors.

**Implemented.**

- [x] Stop Socket.IO, sync and outbox work at the account boundary. Clear snapshots, recents, credentials, notification state and downloaded files. Rotate local database generations so stale handles cannot read or write after logout. Keep pending messages and upload chunks in the original account’s storage and resume on that account’s next sign-in. Park unsent Android notification replies in the Keystore-backed queue with the original operation ID, account and API origin. Account deletion explicitly discards that account’s local pending work.
- [x] Apply the shared room-access predicate to history, media, read receipts, message commands, sync and legacy socket subscriptions and reactions. Check blocked direct users, ownership and message-request state at the applicable entry points. Limit presence to accepted direct contacts with neither side blocked. Scope legacy profile updates to shared conversations. Preserve access to existing direct history after blocking and prevent new direct sends.
- [x] Restrict HTTP and Socket.IO browser origins, validate bearer and Socket.IO input, and make authenticated API responses private and uncached. Cap sign-ins at 20 per minute per IP, media downloads at 180 per minute per account, and inbound socket events at 150 per 10 seconds per connection. Bound gzip decoding across HTTP and socket paths to four concurrent jobs. Preserve the existing upload and attachment-cache budgets.
- [x] Pin link-preview connections to the validated DNS result and repeat validation for each redirect. Cap work at eight concurrent requests, 256 KiB per response and 300 account-scoped cache entries. Reuse concurrent previews for the same viewer and link. Keep title and description previews and omit automatic third-party thumbnail requests.
- [x] Disable Android app backup and retain database, credential, queue and WebView exclusions for device transfer. Keep the app session and notification binding in the native vault. Remove the duplicate FCM token from web storage and move Firebase SDK persistence on Android to IndexedDB. Suppress notification titles, avatars and message previews when the setting is off. Keep locked-screen public notifications generic. Redact raw exceptions from backend and Android notification logs. [Android backup and device-transfer rules](https://developer.android.com/identity/data/autobackup)
- [x] Disconnect the Android socket when the app is hidden and reconnect with delta sync on return. Keep a two-minute foreground recovery check for missed hints. Its maximum scheduled frequency fell from 80 to 30 checks per hour. Reject stale unchanged sync pages, fetch the profile only when required by the sign-in flow, cap in-memory room details at 32 entries, skip Redis presence refreshes during outages, and bound the default MongoDB pool to 30 connections per process. Use Node 22 and lockfile installs in Docker with narrowed build contexts. Keep the explicitly published Android release APKs available to the update endpoint.

**Affected.** [Account boundary](frontend/src/App.jsx), [local IndexedDB](frontend/src/lib/localDb/indexedDb.js), [native SQLite](frontend/android/app/src/main/java/com/whisper/chat/WhisperLocalDatabase.java), [Android reply queue](frontend/android/app/src/main/java/com/whisper/chat/NotificationActionQueue.java), [chat sync coordinator](frontend/src/lib/chatSync.js), [Socket.IO and API policy](backend/index.js), [room permissions](backend/services/roomPermissions.js), [presence access](backend/services/presenceAccess.js), [link previews](backend/controllers/linkPreviewController.js), [safe logging](backend/services/safeLog.js), [MongoDB pool](backend/config/db.js), [backend Dockerfile](backend/whisper-backend.dockerfile), [frontend Dockerfile](frontend/whisper-frontend.dockerfile).

**Deployment.** Set `WHISPER_ALLOWED_ORIGINS` to a comma-separated list of any additional browser origins, including staging and custom domains. The current public web origin and Capacitor Android origin are built in. Development also permits the standard local Vite and preview ports. Use `MONGO_MAX_POOL_SIZE` to override the per-process pool size and size it against the deployment’s MongoDB capacity. Set `WHISPER_TRUST_PROXY_HOPS` to the actual trusted hop count when deployed behind a proxy so IP-based limits use the correct address. Build images with `backend` and `frontend` as separate contexts and pass the public `VITE_API_URL` as a frontend build argument. No MongoDB or local database schema migration is required.

**Boundaries.** Logout while offline clears local access immediately. Remote revocation requires a reachable backend or revocation from another signed-in device. The web bearer and Firebase SDK state remain browser-readable to support existing offline sign-in recovery. A strict deployment CSP and HttpOnly browser-session migration require a separate rollout. Pending chat uploads remain in the app’s account-scoped local database. Android notification replies have native encryption at rest. Production notification delivery, concurrent permission revocation across backend instances, and CPU, memory, battery and network measurements remain part of staging verification.

**Verification.** All 65 Node tests, frontend lint, the production web build, Capacitor asset copy and the Android debug build passed. Node tests cover permission predicates, blocked presence, revoked devices, redacted exceptions, pinned DNS, viewer-isolated previews and out-of-order sync responses. Edge verified account switching, stale IndexedDB handles, cache clearing and retention of queued uploads. The offline Android API 36 instrumentation run passed nine SQLite and notification tests, including logout with queued uploads and replies, account switching, stale leases and account deletion. Docker image builds remain unverified because Docker was unavailable locally. The [backend security tests](backend/tests/securityBoundaries.test.js), [web storage fixture](frontend/tests/localDb.browser.js) and [Android tests](frontend/android/app/src/androidTest/java/com/whisper/chat/) contain the fixtures.

## 11. Final integration testing and rollout

### Final implementation status

The repository contains the Phase 1–10 implementation. Phase 11 ran the local release audit against the integrated app and the pre-upgrade checkpoint. Staging and physical-device acceptance are listed separately below.

| Phase | Implemented and exercised |
| --- | --- |
| 1. MongoDB and API | Compound indexes, accessible inbox summaries and unread counts, batch profiles, latest 40 messages and cursor history. The loopback replica set verified authorization, paging and the checkpoint comparison. |
| 2. Local databases | Android SQLite and web IndexedDB share an account-scoped repository. Browser and Android fixtures cover schema upgrades, stale handles, saved outbox bytes and account isolation. |
| 3. Local-first loading | Cached inbox and history, background updates, an offline web shell and local pagination. Browser storage and viewport tests exercise cached history, older-page anchoring and the 6,000-message timeline. |
| 4. Optimistic sending | Persistent outbox, attachment chunks, retry with backoff, operation IDs and transactional acknowledgments. Real duplicate HTTP submissions produced one canonical MongoDB message. The outbox suite simulates lost acknowledgments and restart. |
| 5. Delta and sockets | MongoDB change-stream checkpoints, scoped hints, reconnect and snapshot repair. Two real Socket.IO clients exercised WebSocket and polling transport, receipts and recovery of an edit made while disconnected. Client tests exercise expiry and cross-tab races. |
| 6. Redis | Optional presence, typing, read caches and rate limits. Tests exercise cache consistency with local fixtures and a real Redis client connected to a stalled endpoint. A Redis server and multi-worker adapter were unavailable for this run. |
| 7. Rendering and search | Virtualized timelines, stable scroll anchoring, indexed cached search and incremental remote results. Edge verified 1,280 px and 360 px layouts and jump, append and prepend behavior. |
| 8. Android notifications | Native grouped alerts, secure replies and read actions. Reply, replay, Mark as read and credential scope also passed through the real HTTP API backed by MongoDB. FCM delivery from a deployed project requires a separate device run. |
| 9. Media | Authorized binary uploads, originals and preview variants, progress, retry and a bounded local attachment cache. HTTP integration checked original document bytes and revocation after deletion. Automated fixtures cover GIF bytes, thumbnail validation, video ranges and cache eviction. |
| 10. Security and integrity | Account-bound logout, scoped presence and permissions, protected credentials, safe errors and origin and resource limits. The final integration run found and fixed an authentication regression that sent a scoped Android credential to the Firebase verifier on a general API route, producing a 503 when Firebase was unavailable. The route now returns 401. |

### Architecture and files

- React and Tailwind retain the current screens. The Capacitor app uses SQLite for its chat repository and the web app uses IndexedDB. Durable commands and their attachment chunks share the account’s local transaction. Media binaries use bounded, account-scoped IndexedDB in the browser and Android WebView. The production web service worker caches the app shell.
- Express authorizes commands and reads. MongoDB owns messages, groups, profiles, read and delivery arrays, and the idempotency ledger. Change streams provide a replay cursor. Socket.IO delivers live updates and sync hints. Push and socket publication follow the commit. Delta recovery repairs missed chat state. Firebase provides sign-in and FCM, and Android uses WorkManager and Keystore-backed credentials for notification actions.
- Redis is optional. MongoDB remains authoritative. The Redis adapter is for deployments with multiple Socket.IO instances. Legacy endpoints and events remain for compatible older clients. Browser and Android clients retain equivalent account and room permission checks on the server.
- Backend changes center on [Express and Socket.IO](backend/index.js), [history and media](backend/controllers/messageController.js), [room flows](backend/controllers/roomController.js), [sessions and profiles](backend/controllers/userController.js), [message commands](backend/services/messageCommands.js), [delta sync](backend/services/chatSync.js), [Redis](backend/services/redisRuntime.js) and [additive indexes](backend/models/).
- Frontend changes center on [startup and account state](frontend/src/App.jsx), [Chat](frontend/src/components/Chat.jsx), [local storage](frontend/src/lib/localDb/), [outbox](frontend/src/lib/outbox.js), [sync](frontend/src/lib/chatSync.js), [timeline](frontend/src/utility/Messages.jsx), [composer](frontend/src/utility/InputBox.jsx), [attachment cache](frontend/src/lib/attachmentCache.js), [Storage settings](frontend/src/utility/StoragePage.jsx) and the [web service worker](frontend/app-shell-worker.js).
- Android changes include the [SQLite bridge](frontend/android/app/src/main/java/com/whisper/chat/WhisperLocalDatabase.java), [notification renderer](frontend/android/app/src/main/java/com/whisper/chat/ChatAlerts.java), [notification worker](frontend/android/app/src/main/java/com/whisper/chat/NotificationActionWorker.java) and [backup configuration](frontend/android/app/src/main/AndroidManifest.xml). The final audit removed the duplicate legacy Back override from [MainActivity](frontend/android/app/src/main/java/com/whisper/chat/MainActivity.java) and kept its AndroidX dispatcher callback. [Android guidance for custom Back navigation](https://developer.android.com/guide/navigation/custom-back/predictive-back-gesture)
- The final audit added the [replica-set integration runner](backend/tests/integration/replica.cjs), which can exercise a real browser with an optional local Playwright installation.
- Runtime additions are `@tanstack/react-virtual` on the frontend, `redis`, `@socket.io/redis-adapter` and `sharp` on the backend, and Android WorkManager 2.10.1. The audit removed the unused frontend `react-router-dom` and server-side `socket.io` packages. The frontend Socket.IO client and backend Socket.IO server remain in use. MongoDB and Playwright were local test tools and are outside the production manifests.

### Deployment and migrations

| Area | Requirements |
| --- | --- |
| Backend | Set `MONGO` to a transaction-capable replica set or sharded cluster with change-stream and read/write permissions. `PORT` defaults to 5000. Use Node.js 22 in deployment, install the lockfile with the platform-specific `sharp` dependencies, and admit at least 3 MiB plus 16 KiB for the binary command route. |
| MongoDB | Back up before rollout and prebuild the additive indexes if managing them explicitly with `MONGO_AUTO_INDEX=false`. Ensure the `messagecommands` collection and its user index exist. Keep message IDs, legacy receipt arrays and command ledger rows. No history rewrite or receipt backfill is required. Optionally set `MONGO_MAX_POOL_SIZE` to fit the deployment’s per-instance connection budget. |
| Web and edge | Set `VITE_API_URL` to the intended backend and optionally `VITE_APP_VERSION` for display. Register additional origins in `WHISPER_ALLOWED_ORIGINS`. Set `WHISPER_TRUST_PROXY_HOPS` to the deployment’s real trusted hop count. Serve the web build over HTTPS so offline app-shell caching works. |
| Firebase and Android | Supply `FIREBASE_SERVICE_ACCOUNT_JSON` securely on the backend and use `FIREBASE_WEB_API_KEY` if the Firebase web key differs from the built-in project. Build Android with its matching client configuration and the same HTTPS API origin for the WebView and notification worker. Assign release version and signing settings according to the [Android publishing process](backend/releases/README.md). The debug build is a test artifact. |
| Optional Redis | Use `REDIS_URL` and `REDIS_KEY_PREFIX` for optional caches and limits. Set `SOCKET_IO_REDIS_ADAPTER=true` only for multi-worker Socket.IO, provide `SOCKET_IO_REDIS_URL` if Pub/Sub uses a separate endpoint, and enable polling session affinity. Verify reconnect and failover before enabling the adapter. |
| Optional operations | `ACCOUNT_DELETION_SINGLE_INSTANCE=true` allows operations protected by the single-instance activity gate. The Android update endpoint uses `ANDROID_LATEST_VERSION_CODE`, `ANDROID_LATEST_VERSION_NAME`, `ANDROID_UPDATE_URL`, `ANDROID_UPDATE_SHA256` and optional `ANDROID_UPDATE_NOTES`. |

Deploy the backend and index changes before the web and Android clients. The web local chat schema and Android SQLite upgrade in place, with legacy cached history imported per account. The attachment IndexedDB upgrade adds recency and size metadata and applies the cache budget. Allow older open tabs to close if they block IndexedDB migration. Verify pending queue recovery during rollout. A rollback that needs to preserve pending work should keep the upgraded client or let its outbox drain before a client downgrade.

### Measured comparison

| Measurement | Checkpoint | Final or observed result |
| --- | ---: | ---: |
| Initial history rows for the same synthetic 10,000-message conversation | 10,000 | 40, with the same newest 40 IDs and a cursor for older rows |
| Initial history JSON payload, before HTTP compression | 3,080,001 bytes | 12,484 bytes, a 99.6% reduction |
| Median loopback HTTP history round trip, five alternating warm requests per version | 141 ms | 12 ms |
| Latest-page MongoDB execution stats | Not collected on the checkpoint | 41 keys and 41 documents examined to deliver 40 rows and a pagination lookahead |
| Entry and lazy Chat JavaScript, gzip size from the recorded builds | 252.11 kB | 285.40 kB, a 13.2% increase |
| Mounted timeline rows with a 6,000-message fixture | Not counted on the checkpoint | 23 at desktop width and 20 at mobile width |

The history comparison runs both code versions against the same local MongoDB 7.0.24 data and indexes. It measures one synthetic chat on loopback, including response-body transfer and parsing. A repeat taken during emulator startup measured medians of 626 ms and 56 ms respectively, illustrating the impact of host contention. The build-size comparison uses the recorded checkpoint and final Vite builds. The Phase 9 image fixture separately measured a 50,746-byte preview for a 1,368,100-byte JPEG original. Production latency, battery, memory and launch time remain unmeasured.

### Verification results

- The full Node suites covered 50 backend and 16 frontend tests. Backend syntax checks, frontend lint, the production Vite build, Capacitor asset copy, and Android debug and instrumentation builds passed. Android lint passed with zero errors and 21 warnings after the Back override cleanup. Vite reported its existing Browserslist and large-chunk warnings.
- The loopback integration used a fresh MongoDB single-node replica set and real Socket.IO clients. It verified newest/older pages, no duplicate commit on retry, delivery/read receipts, edits across reconnect, media authorization and deletion, pending/accepted requests, blocking, and group add, remove and rejoin. Android-scoped HTTP Reply and Mark as read passed with a seeded device credential, including replay and rejection after revocation.
- The production Edge build passed username sign-in on two browser contexts, live messages, sending and downloading a document byte for byte, reopening a cached chat after a fully offline reload, and sending exactly one queued message after reconnect. Logout revoked the bearer and switching to an unrelated account left the previous timeline inaccessible. Edge also passed the IndexedDB migration and cache checks, and desktop and narrow-viewport timeline tests.
- The offline Android API 36 emulator passed nine SQLite and notification tests. The fixtures cover migrations, stale generations, account switching, queued media retention, notification routing and grouping, native RemoteInput capture, privacy, and removing notifications through the selected message. Both stages of the separate force-stop and reopen test passed, preserving the encrypted queued reply and its recorded send progress. The rebuilt APK passed a cold activity launch and stayed foreground after a system Back-input smoke test.
- Docker, a live Redis server, production Firebase sign-in and FCM delivery, device-to-device transfer and a previous signed Android build were unavailable for end-to-end verification. The isolated fixture does not use production credentials.

To reproduce the loopback integration, install the frontend and backend lockfiles, point `MONGOD_BINARY` to a local MongoDB executable, and run `node backend/tests/integration/replica.cjs` from the repository root. `BASELINE_BACKEND` optionally points to the checkpoint’s backend directory. `PLAYWRIGHT_MODULE` and `CHROMIUM_PATH` enable the production browser journey with an installed Chromium browser. The runner binds to loopback, starts a fresh replica set, and removes its fixture data on exit.

### Remaining acceptance

- On physical Android hardware, validate the signed upgrade from the previous released APK, cache migration, playback, document open/save and FCM delivery under battery restrictions, permission changes and network switching.
- Run a real Redis server and multi-worker adapter through outages, failover, simultaneous presence updates and permission revocation. Rehearse the Docker deployment and rollback. Account deletion and shared-history deletion use the documented single-instance gate.
- Repeat load and responsiveness measurements on production-shaped data and a named physical device. Record cold and cached startup, p95 send and sync latency, scroll timings, CPU, memory and battery. Establish baseline comparisons for those measures before widening rollout. The larger initial JavaScript budget merits tracking.
- The browser bearer remains readable by browser JavaScript. Attachment uploads retain the 3 MiB wire limit, with higher original-byte limits only for supported losslessly compressed files. Video uses existing MP4 or WebM encodings. Offline logout invalidates local access immediately and needs network access to revoke the backend session.

## Production-readiness verification

**Release status.** Suitable for a controlled staging rollout. Production approval and the device and infrastructure acceptance checks below remain outstanding. This verification uses local fixtures and does not deploy to production.

### Correctness fixes

- Account deletion now enters the exclusive gate directly for the same route spellings Express accepts, including case and trailing-slash variants. An HTTP connection closed while waiting for cleanup releases its reserved slot before work begins. Shared-history deletion now rejects pending direct requests using the same room-access predicate as history reads.
- Concurrent Mark as read requests now recheck eligibility on the write and report the number of messages actually modified. A request that changes zero rows no longer emits duplicate read notifications or triggers a read push.
- A media transfer checks its account lease and cancellation after disk operations before returning a blob to the caller. Attachment removal also clears any memory entry repopulated while the disk deletion was pending. See [the activity-gate tests](backend/tests/activityGate.test.js), [the MongoDB integration fixture](backend/tests/integration/replica.cjs) and [the IndexedDB browser fixture](frontend/tests/localDb.browser.js).

### Deployment configuration

| Required for | Configuration |
| --- | --- |
| Backend | `MONGO` points at a majority-capable MongoDB replica set or validated sharded cluster. Configure `NODE_ENV=production` and use the platform’s `PORT` or the default 5000. Use Node.js 22 for the production build. |
| Web and Android | Build with the production HTTPS `VITE_API_URL`. Add extra app origins via `WHISPER_ALLOWED_ORIGINS`; the current hosted web origin and Capacitor Android origin are already built in. Set `WHISPER_TRUST_PROXY_HOPS` only to the actual trusted proxy count. `VITE_APP_VERSION` is optional web display metadata. |
| Firebase sign-in and FCM | Set backend secret `FIREBASE_SERVICE_ACCOUNT_JSON` and build Android with client configuration from the same Firebase project. `FIREBASE_WEB_API_KEY` is optional when the built-in key matches the project. The native worker and WebView need the same trusted HTTPS API origin. |
| Managed MongoDB indexes | Set `MONGO_AUTO_INDEX=false` after prebuilding the indexes. `MONGO_MAX_POOL_SIZE` defaults to 30 per backend process and can be adjusted for the deployment’s pool and change-stream capacity. |
| Optional Redis and multi-worker Socket.IO | `REDIS_URL`, `REDIS_KEY_PREFIX`, `SOCKET_IO_REDIS_ADAPTER` and `SOCKET_IO_REDIS_URL` are documented below. |
| Optional operational features | Enable `ACCOUNT_DELETION_SINGLE_INSTANCE=true` only when one backend process handles all writes. Android updates use `ANDROID_LATEST_VERSION_CODE`, `ANDROID_LATEST_VERSION_NAME`, `ANDROID_UPDATE_URL`, `ANDROID_UPDATE_SHA256` and optional `ANDROID_UPDATE_NOTES`. |

### MongoDB migration and index checks

1. Back up the database before staging migration and test the restore. Keep existing message IDs, receipt arrays and command IDs. No document rewrite or receipt backfill is required. The updated app upgrades SQLite and IndexedDB in place; allow old browser tabs that hold an IndexedDB connection to close before upgrading that browser. Keep the upgraded clients available to drain pending commands before any client downgrade.
2. If auto-indexing is disabled, use a migration account to create the declared additive indexes. Use model `createIndexes()` or equivalent `mongosh` commands. Avoid `syncIndexes()` during this rollout because it can drop indexes outside the model declarations. Verify the compound timeline key `{ room: 1, timestamp: -1, _id: -1 }`, attachment and voice lookup indexes, unread query index, room membership and request indexes, and session lookup indexes. Ensure `messagecommands` exists with its unique `_id` key and `userId` index. Preflight the unique partial `{ userId: 1, clientMessageId: 1 }` index for conflicting legacy data before adding it.
3. Check `getIndexes()` and run `explain("executionStats")` for recent history, older cursors and inbox summaries with representative data. Give the runtime account read/write access plus the `find` and `changeStream` permissions needed for database-level watches. Confirm oplog retention against the planned offline window and test snapshot repair after expiration. Validate unique-index/shard-key compatibility before using a sharded deployment. The local integration tests used a single-node replica set. [MongoDB replication and transactions](https://www.mongodb.com/docs/manual/replication/) · [MongoDB change streams](https://www.mongodb.com/docs/manual/changestreams/)

### Redis setup and outage checks

1. Provision a private TLS Redis endpoint. Use a server version supported by the installed `redis@5.12.5` client, such as Redis 7.2, 7.4 or 8.0. The earlier Redis 6.2 recommendation was below the client’s tested support range. Put the `rediss://` URL in the backend secret store and use an environment-specific `REDIS_KEY_PREFIX`. Scope ACLs to the application’s keys, cache and expiry operations, rate-limit Lua scripts and sorted-set operations. [Node Redis 5.12.5](https://www.npmjs.com/package/redis/v/5.12.5) · [Redis ACL guidance](https://redis.io/docs/latest/manual/security/acl/)
2. Verify cache and rate-limit behavior on a single staging backend before enabling the adapter. For multiple workers, set `SOCKET_IO_REDIS_ADAPTER=true` and configure the same namespace across them. If Pub/Sub uses a separate instance, use `SOCKET_IO_REDIS_URL` and restrict access to the adapter channels. Enable load-balancer session affinity for Socket.IO polling. Restart the backend after fixing an adapter startup failure. [Socket.IO Redis adapter and session affinity](https://socket.io/docs/v4/redis-adapter)
3. Disconnect Redis in staging and test authenticated reads, writes, reconnect and recovery across workers. MongoDB remains authoritative. Local fallback rate limits and presence are per process. During a Redis outage, cross-worker Socket.IO delivery degrades; verify the client recovers missed state via delta synchronization. Leaving Redis unset is supported for a single backend instance.

### Release sequence and manual gates

1. Set secrets and allowed origins in staging. Provision database privileges and indexes. Release the backend first. Configure the reverse proxy for WebSocket upgrades, polling affinity where applicable, and request bodies large enough for the 3 MiB + 16 KiB binary envelope and 4,300 KiB legacy command JSON. Check `/health` and `/health/ready`, then run authenticated sends and delta sync. Readiness checks the MongoDB connection, so verify indexes, change streams, Redis and FCM independently.
2. Build the web release with the intended API origin and HTTPS hosting. Check service-worker updates, cold cached startup, prolonged airplane-mode recovery, account switching and logout in two tabs. Build and sign an Android release with a version code higher than the installed release. Upgrade a physical device from the currently signed app and check migrations with unsent work present. Verify native playback and open/save, notification permission changes, locked-screen and background delivery, Reply, Mark as read and recovery after opening the app following force-stop.
3. Rehearse rolling restarts and rollback with two backend instances, MongoDB primary change and a Redis failover. Test the container images in the target deployment environment. Measure CPU, heap and GC, bandwidth, scroll jank, startup-to-content, send and sync latency, and Android background wakeups and battery under realistic load. Proceed to a staged production cohort only after explicit approval.

**Known limits.** The legacy unpaged history endpoint and full storage inventory remain for compatibility. Large read-receipt histories still require a representative load test. The browser bearer is readable by browser JavaScript. FCM and socket publishing follow the MongoDB commit; a committed message can recover through delta sync even if its push was missed. Account and shared-history deletion use a process-local gate. Media keeps the existing upload and cache size limits. Application-wide memory, CPU and battery use have no production baseline.

### Readiness run results

- Backend syntax checks, 52 backend tests, 16 frontend tests, frontend lint and the production web build passed. Android lint and debug and instrumentation builds passed. Redis cache fixtures and the real-client stalled-connection test passed. A live Redis server, multi-worker adapter, and Docker builds were unavailable.
- The loopback MongoDB and production Edge run passed two-account live messaging, delivered and read receipts, retry deduplication, offline queue recovery after a full reload, reconnect delta repair after an edit, attachment upload and download, group membership, account switching and logout. It also passed the account deletion route with a trailing slash and uppercase spelling, and rejected history deletion while a direct request was pending. The native Reply and Mark as read HTTP endpoints passed against MongoDB with a scoped device credential; the test did not send FCM.
- Edge’s IndexedDB fixture verified the attachment account-switch race and stored outbox retention. It also mounted 23 of 6,000 message rows at 1,280 px and 20 at 360 px and passed scroll and jump checks.
- The rebuilt debug APK passed nine SQLite and notification instrumentation tests on an offline API 36 emulator, both stages of the encrypted reply-queue force-stop recovery test, and a cold activity launch. This was an emulator smoke test, not a measurement of cache-to-content time or a live FCM delivery test.
- The new 10,000-message fixture comparison reproduced 3,080,001 vs 12,484 uncompressed history bytes, a 99.6% decrease. The 40-message page examined 41 keys and 41 documents, including its lookahead. The entry and lazy Chat JavaScript total was 285.42 kB gzip for the current build, compared with 252.11 kB at the checkpoint. The earlier quieter loopback run measured 141 ms vs 12 ms median for the history request. The new run overlapped with other local checks and measured 1,290 ms vs 27 ms; these are fixture timings and do not establish production latency. Cached content displayed offline, with no production or device-wide startup, CPU, heap or battery timing inferred from that behavior.

## Implementation order and milestones

| Milestone | Exit condition |
| --- | --- |
| A. Measure and bound | Baseline captured and phases 1 and 10 foundational changes can ship behind compatibility paths. |
| B. Read from local storage | Phases 2–3 render a verified account's cached inbox and history across Android restart and web offline reload. |
| C. Send and converge | Phases 4–5 survive restart, lost ACK and event gaps without duplication. Release queue draining broadly only after durable catch-up and permission revocation pass. |
| D. Improve scale and native/media flows | Phases 6–9 meet measured resource and parity goals. Enable Redis only after outage and multi-node tests. Keep the native notification implementation interoperable during rollout. |
| E. Release | Remaining phase 10 checks and the phase 11 matrix pass. Document cohort rollout, data migration verification and recovery steps before expansion. |

## File inventory relative to the pre-upgrade checkpoint

<details>
  <summary>Added files (51)</summary>

- [backend/.dockerignore](backend/.dockerignore)
- [backend/controllers/messageCommandController.js](backend/controllers/messageCommandController.js)
- [backend/models/MessageCommand.js](backend/models/MessageCommand.js)
- [backend/services/chatRead.js](backend/services/chatRead.js)
- [backend/services/chatSync.js](backend/services/chatSync.js)
- [backend/services/mediaPreview.js](backend/services/mediaPreview.js)
- [backend/services/messageCommandInput.js](backend/services/messageCommandInput.js)
- [backend/services/messageCommands.js](backend/services/messageCommands.js)
- [backend/services/presenceAccess.js](backend/services/presenceAccess.js)
- [backend/services/redisEphemeral.js](backend/services/redisEphemeral.js)
- [backend/services/redisRuntime.js](backend/services/redisRuntime.js)
- [backend/services/safeLog.js](backend/services/safeLog.js)
- [backend/tests/activityGate.test.js](backend/tests/activityGate.test.js)
- [backend/tests/chatSync.test.js](backend/tests/chatSync.test.js)
- [backend/tests/integration/replica.cjs](backend/tests/integration/replica.cjs)
- [backend/tests/mediaHandling.test.js](backend/tests/mediaHandling.test.js)
- [backend/tests/messageCommands.test.js](backend/tests/messageCommands.test.js)
- [backend/tests/messageHistory.test.js](backend/tests/messageHistory.test.js)
- [backend/tests/redis.test.js](backend/tests/redis.test.js)
- [backend/tests/securityBoundaries.test.js](backend/tests/securityBoundaries.test.js)
- [frontend/.dockerignore](frontend/.dockerignore)
- [frontend/android/app/src/androidTest/java/com/whisper/chat/ChatNotificationTest.java](frontend/android/app/src/androidTest/java/com/whisper/chat/ChatNotificationTest.java)
- [frontend/android/app/src/androidTest/java/com/whisper/chat/NotificationRestartTest.java](frontend/android/app/src/androidTest/java/com/whisper/chat/NotificationRestartTest.java)
- [frontend/android/app/src/androidTest/java/com/whisper/chat/WhisperLocalDatabaseTest.java](frontend/android/app/src/androidTest/java/com/whisper/chat/WhisperLocalDatabaseTest.java)
- [frontend/android/app/src/main/java/com/whisper/chat/ChatAlerts.java](frontend/android/app/src/main/java/com/whisper/chat/ChatAlerts.java)
- [frontend/android/app/src/main/java/com/whisper/chat/LocalStoragePlugin.java](frontend/android/app/src/main/java/com/whisper/chat/LocalStoragePlugin.java)
- [frontend/android/app/src/main/java/com/whisper/chat/NotificationActionQueue.java](frontend/android/app/src/main/java/com/whisper/chat/NotificationActionQueue.java)
- [frontend/android/app/src/main/java/com/whisper/chat/NotificationSession.java](frontend/android/app/src/main/java/com/whisper/chat/NotificationSession.java)
- [frontend/android/app/src/main/java/com/whisper/chat/WhisperLocalDatabase.java](frontend/android/app/src/main/java/com/whisper/chat/WhisperLocalDatabase.java)
- [frontend/android/app/src/main/res/xml/backup_rules.xml](frontend/android/app/src/main/res/xml/backup_rules.xml)
- [frontend/android/app/src/main/res/xml/data_extraction_rules.xml](frontend/android/app/src/main/res/xml/data_extraction_rules.xml)
- [frontend/app-shell-worker.js](frontend/app-shell-worker.js)
- [frontend/src/lib/chatSync.js](frontend/src/lib/chatSync.js)
- [frontend/src/lib/historyWindow.js](frontend/src/lib/historyWindow.js)
- [frontend/src/lib/localDb/index.js](frontend/src/lib/localDb/index.js)
- [frontend/src/lib/localDb/indexedDb.js](frontend/src/lib/localDb/indexedDb.js)
- [frontend/src/lib/localDb/migrate.js](frontend/src/lib/localDb/migrate.js)
- [frontend/src/lib/localDb/repository.js](frontend/src/lib/localDb/repository.js)
- [frontend/src/lib/localSearch.js](frontend/src/lib/localSearch.js)
- [frontend/src/lib/messageHistory.js](frontend/src/lib/messageHistory.js)
- [frontend/src/lib/messageState.js](frontend/src/lib/messageState.js)
- [frontend/src/lib/outbox.js](frontend/src/lib/outbox.js)
- [frontend/src/lib/sessionPersistence.js](frontend/src/lib/sessionPersistence.js)
- [frontend/src/lib/timelineView.js](frontend/src/lib/timelineView.js)
- [frontend/tests/chatSync.test.js](frontend/tests/chatSync.test.js)
- [frontend/tests/historyWindow.test.js](frontend/tests/historyWindow.test.js)
- [frontend/tests/localDb.browser.js](frontend/tests/localDb.browser.js)
- [frontend/tests/outbox.test.js](frontend/tests/outbox.test.js)
- [frontend/tests/timeline.browser.jsx](frontend/tests/timeline.browser.jsx)
- [frontend/tests/timelineView.test.js](frontend/tests/timelineView.test.js)
- [WHISPER_UPGRADE.md](WHISPER_UPGRADE.md)

</details>

<details>
  <summary>Updated files (65)</summary>

- [backend/config/db.js](backend/config/db.js)
- [backend/config/socketRooms.js](backend/config/socketRooms.js)
- [backend/controllers/linkPreviewController.js](backend/controllers/linkPreviewController.js)
- [backend/controllers/messageController.js](backend/controllers/messageController.js)
- [backend/controllers/roomController.js](backend/controllers/roomController.js)
- [backend/controllers/userController.js](backend/controllers/userController.js)
- [backend/index.js](backend/index.js)
- [backend/middlewares/errorMiddleware.js](backend/middlewares/errorMiddleware.js)
- [backend/models/Message.js](backend/models/Message.js)
- [backend/models/Room.js](backend/models/Room.js)
- [backend/models/Session.js](backend/models/Session.js)
- [backend/package-lock.json](backend/package-lock.json)
- [backend/package.json](backend/package.json)
- [backend/routes/healthRoutes.js](backend/routes/healthRoutes.js)
- [backend/routes/messageRoutes.js](backend/routes/messageRoutes.js)
- [backend/routes/userRoutes.js](backend/routes/userRoutes.js)
- [backend/services/accountDeletion.js](backend/services/accountDeletion.js)
- [backend/services/mediaCleanup.js](backend/services/mediaCleanup.js)
- [backend/services/messageDeletion.js](backend/services/messageDeletion.js)
- [backend/services/pushPayload.js](backend/services/pushPayload.js)
- [backend/services/roomPermissions.js](backend/services/roomPermissions.js)
- [backend/tests/accountDeletion.test.js](backend/tests/accountDeletion.test.js)
- [backend/tests/devices.test.js](backend/tests/devices.test.js)
- [backend/tests/directBlockStatus.test.js](backend/tests/directBlockStatus.test.js)
- [backend/tests/notificationActions.test.js](backend/tests/notificationActions.test.js)
- [backend/tests/roomManagement.test.js](backend/tests/roomManagement.test.js)
- [backend/whisper-backend.dockerfile](backend/whisper-backend.dockerfile)
- [frontend/android/app/src/main/AndroidManifest.xml](frontend/android/app/src/main/AndroidManifest.xml)
- [frontend/android/app/src/main/java/com/whisper/chat/ChatNotificationPlugin.java](frontend/android/app/src/main/java/com/whisper/chat/ChatNotificationPlugin.java)
- [frontend/android/app/src/main/java/com/whisper/chat/MainActivity.java](frontend/android/app/src/main/java/com/whisper/chat/MainActivity.java)
- [frontend/android/app/src/main/java/com/whisper/chat/NotificationActionReceiver.java](frontend/android/app/src/main/java/com/whisper/chat/NotificationActionReceiver.java)
- [frontend/android/app/src/main/java/com/whisper/chat/NotificationActionWorker.java](frontend/android/app/src/main/java/com/whisper/chat/NotificationActionWorker.java)
- [frontend/android/app/src/main/java/com/whisper/chat/NotificationAvatar.java](frontend/android/app/src/main/java/com/whisper/chat/NotificationAvatar.java)
- [frontend/android/app/src/main/java/com/whisper/chat/SessionTokenStore.java](frontend/android/app/src/main/java/com/whisper/chat/SessionTokenStore.java)
- [frontend/android/app/src/main/java/com/whisper/chat/WhisperMessagingService.java](frontend/android/app/src/main/java/com/whisper/chat/WhisperMessagingService.java)
- [frontend/android/app/src/main/res/drawable-nodpi/people_avatars.webp](frontend/android/app/src/main/res/drawable-nodpi/people_avatars.webp)
- [frontend/index.html](frontend/index.html)
- [frontend/package-lock.json](frontend/package-lock.json)
- [frontend/package.json](frontend/package.json)
- [frontend/src/App.jsx](frontend/src/App.jsx)
- [frontend/src/components/Chat.jsx](frontend/src/components/Chat.jsx)
- [frontend/src/index.css](frontend/src/index.css)
- [frontend/src/lib/api.js](frontend/src/lib/api.js)
- [frontend/src/lib/attachmentCache.js](frontend/src/lib/attachmentCache.js)
- [frontend/src/lib/firebaseAuth.js](frontend/src/lib/firebaseAuth.js)
- [frontend/src/lib/pushNotifications.js](frontend/src/lib/pushNotifications.js)
- [frontend/src/lib/useAvatarSelection.js](frontend/src/lib/useAvatarSelection.js)
- [frontend/src/main.jsx](frontend/src/main.jsx)
- [frontend/src/socket.js](frontend/src/socket.js)
- [frontend/src/utility/AccountPage.jsx](frontend/src/utility/AccountPage.jsx)
- [frontend/src/utility/AttachmentMessage.jsx](frontend/src/utility/AttachmentMessage.jsx)
- [frontend/src/utility/ContactPage.jsx](frontend/src/utility/ContactPage.jsx)
- [frontend/src/utility/HomeSearchPage.jsx](frontend/src/utility/HomeSearchPage.jsx)
- [frontend/src/utility/InputBox.jsx](frontend/src/utility/InputBox.jsx)
- [frontend/src/utility/Messages.jsx](frontend/src/utility/Messages.jsx)
- [frontend/src/utility/PrivateRoomPage.jsx](frontend/src/utility/PrivateRoomPage.jsx)
- [frontend/src/utility/ReplyPreview.jsx](frontend/src/utility/ReplyPreview.jsx)
- [frontend/src/utility/RoomMemberPage.jsx](frontend/src/utility/RoomMemberPage.jsx)
- [frontend/src/utility/RoomSharedContent.jsx](frontend/src/utility/RoomSharedContent.jsx)
- [frontend/src/utility/StoragePage.jsx](frontend/src/utility/StoragePage.jsx)
- [frontend/src/utility/VoiceMessage.jsx](frontend/src/utility/VoiceMessage.jsx)
- [frontend/vite.config.js](frontend/vite.config.js)
- [frontend/whisper-frontend.dockerfile](frontend/whisper-frontend.dockerfile)
- [README.md](README.md)
- [backend/config/activityGate.js](backend/config/activityGate.js)

</details>

<details>
  <summary>Removed files (2)</summary>

- `frontend/src/lib/historyCache.js`
- `frontend/tests/historyCache.test.js`

</details>
