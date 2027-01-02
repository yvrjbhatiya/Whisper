# Whisper upgrade roadmap

## Delivery measurements and checks (local only)

Run `node tests/mls/release.mjs --browser --timing` from frontend with the disposable MongoDB, Firebase emulator and browser prerequisites used by the release fixture. It compares metadata hints with direct ciphertext over the same socket, ten synthetic DMs per case. Send to authenticated timeline update, upper median in ms on one run:

| Extra event GET delay | Hint then fetch | Direct |
| --- | ---: | ---: |
| None | 151 | 150 |
| 80 ms | 205 | 82 |

The simulated delay applies only to the delta request. Host load varied across runs. These figures exclude physical display, real FCM and hosted infrastructure. The fixture also checks duplicate and malformed hints, receipt of a reply during a blocked upload and exact document recovery. An active room checks for missed messages every three seconds while its socket is down and network access is available. Existing background suspension and secure resume checks remain.

No new flags, schema change or hosting changes. Both client and backend updates are needed for direct delivery. Check both phones with live FCM and production-like network delays before release.

## Android 2.2.0 (40) · release preparation

Build 40 uses the existing production app ID, Firebase project and Render origin. The backend supports the previous recipient's public identity lookup during rollout. A build 39 style request and a build 40 style request were exercised with the local relay. Actual mixed APKs still need testing. Update all participants before using larger groups or new introductions. Keep the existing update advertisement until the signed APK has been tested, uploaded and its downloaded SHA-256 verified. Use `backend/releases/whisper-2.2.0.apk` and the corresponding `/downloads/whisper-2.2.0.apk` path.

## MLS hardening and simultaneous setup · local only

The existing MLS transport now handles simultaneous direct requests, atomic one-time package consumption, remembered device identities, periodic device key updates and a restrictive release Content Security Policy. See WHISPER_SECURITY.md for trust assumptions and retry rules.

Changed paths include backend/controllers/roomController.js, backend/mls/{relay,keyPackages,wire}.mjs, frontend/src/mls/{device,identity,runtime,wire}.js, frontend/src/lib/{mlsSession,firebaseAuth}.js, frontend/index.html and frontend/vite.config.js. Regression coverage lives in frontend/tests/mls/{release,releaseBrowser,releaseClient,twoWay,releasePolicy}.mjs and the mlsIdentity and themeStartup unit tests.

Local verification using Node 24, a disposable MongoDB replica set, Firebase Auth emulator and Edge

- 92/92 focused Node tests passed across frontend tests, MLS phase 4 and backend room management.
- From frontend, `node tests/mls/release.mjs --browser --capacity` passed. Coverage included concurrent requests and Welcome retries, invalid Welcome and cross-room package reuse rejection, an artificially overdue refresh, old-client capability gating, a queued reply across refresh, two-way ciphertext inspection, browser media recovery, reconnect, code mismatch, five browser members and delivery to 24 recipients in a 25-client group using in-memory stores.
- Lint, MLS release build, release marker checks, Android sync and `node tests/mls/releasePolicy.mjs` passed. The policy test intercepts network requests and uses mobile emulation. It checks login rendering, theme, the real built encryption worker, blocked inline script and blocked connection.
- Offline debug Java compilation and 3/3 JVM tests passed, including two MLS vault scope tests. Vite reported a large chat chunk. There were also deprecation and test-bundler warnings.

Rollout requires coordinated backend and app updates after independent review. The relay adds a unique sparse index on mls_setup.initKey, public package metadata, mls_endpoints.refreshV1, the room identities endpoint and a refresh Commit operation. No new environment variables, protocol library, version change, APK or live data migration. Keep the existing directKey unique index. Avoid a mixed-client setup window. Build 39 recipients read public signing credentials from the original signed frames. Build 40 recipients use the identities endpoint. Updates only begin after every current endpoint advertises support. Do not downgrade clients after the first refresh Commit. Preserve database and device state.

Before publishing, check delayed or expired initial enrollment, client replacements, mixed-version upgrades and rollback, real sign-in and push, and a signed update on physical phones. Expired unused packages fail closed and may require enrollment recovery. Release policy permits the configured Whisper service for APK downloads. Review any additional download host, Firebase challenge provider or OAuth provider before use. No live deployment or physical-phone verification was performed.

## 25-person private groups · local only

The owner counts toward the limit. Deploy the updated backend first and update all apps before expanding beyond eight people. Older builds may reject larger rosters. No new environment variables or database migration. Changes cover the room controller, MLS limits, relay, roster and wire validation, client device and runtime, PrivateRoomPage and capacity tests. Recovery now omits undefined captions when collecting text history.

The local release test with --capacity --browser --groups-only passed using disposable MongoDB and Firebase Auth emulator accounts. An invitation and a password join raced for the last slot. Only one succeeded, both paths rejected the 26th account, and that account could not read the package list. All 24 recipients authenticated the sender's message in the 25-client test using in-memory client stores. Five browser contexts also passed automatic addition and reload tests. All 91 focused tests, frontend lint, MLS-only production build and Android sync passed. Vite warned about large chunks. The 100-device limit was checked in roster tests only. Physical Android load and mixed-version rollout remain untested.

## Automatic personal and group connections · local only

Accepting a request and adding an accepted contact as the group owner start encryption automatically on eligible primary devices. Users can draft while waiting and compare codes from the contact or group profile if desired. The owner’s pending Add action survives a directory refresh or app restart. A changed identity, linked device, missing direct channel or unrecorded older invitation can still require attention.

Update the backend first, then update all participating apps. No new environment variables or migration. The MLS directory now signals group setup and includes the current accounts. Group additions notify connected clients. The relay accepts quiet direct MLS events for public code exchange. Existing pending additions can be approved by the owner from Members using Connect via personal chat. No action is required for normal original-member enrollment. Members must connect at least once. Offline or missing keys can delay sending.

Changed the room controller, MLS relay, Chat, PrivateRoomPage, mlsSession, MLS runtime, device and groupSetup, MlsRoom, VerifyEncryption, composer, encryption status and related tests. Local verification used tests/mls/release.mjs --browser with disposable MongoDB, Firebase Auth emulator and Edge. Four accepted personal chats, original group setup, two offline additions across an owner reload, five-account delivery, earlier history isolation, mismatch blocking, recovery, media and receipts passed. Composer opening and notice tests passed for direct and group drafts, disabled early sending and message anchoring. All 83 unit and room-management tests, lint, the MLS-only production web build and Capacitor Android sync passed. Vite reported large chunks. Physical phones, mixed-version rollout, live delivery and independent security review remain outstanding.

## Post-build 37 chat fixes · local only

The operator reports that main messaging is live. The checks below for build 37 are historical. Ship the updated backend before distributing the next signed client. No new environment variables or data migration are needed.

- Accepted requests trigger MLS setup through the directory, including when a client has stale room data. Restored chat activity, delivery and read indicators, voice playback controls and reverse scrolling in the picker.
- Fixed Mongoose push registration and Android recipient session filtering. Launch both updated clients with notification permission enabled. Test a fresh request, background delivery, privacy settings, typing, audio and keyboard scrolling on real phones before rollout.
- Local checks covered the acceptance Socket.IO event, automatic setup, mismatch blocking, offline replay and receipts using a Firebase emulator, MongoDB replica set and Edge. The bundled composer test used simulated Android insets. Production MLS build, Capacitor sync, release Java compilation, Gradle unit tasks, lint and 129 Node tests passed. Live FCM and independent security review remain unverified.

## 2.1.7 (37) signed candidate · unpublished

This supersedes earlier local version and signing notes. The live update check advertised 2.1.6 (36) and its hash matched the baseline APK. The last main backend check returned 200 from `/health/ready` without the MLS header and 404 from `/api/mls/v1/directory`. Hold the announcement and update variables. Build 37 requires the coordinated MLS backend.

- Android sync, Gradle release assembly, 3 release JVM tests and debug instrumentation assembly passed on JDK 21. Frontend and backend each passed 64 Node tests. The three npm audits reported zero known vulnerabilities. This does not cover native dependencies or replace independent security review.
- Verified `backend/releases/whisper-2.1.7.apk` using `frontend/scripts/verifyMlsApk.ps1`. Main package, original signing certificate, production MLS manifest and all 123 files from dist matched. SHA-256 `10d23f0c4961ba885cd4bd5521016c7aa93c3f2bf1333f83a329d423ac5ce8d2`. Recheck after any rebuild.
- A clean offline Android 16 (API 36) emulator launched the published APK, accepted the signed in-place update with unchanged app ID and first-install time, then launched build 37 and relaunched after force-stop. No real account or chat data was present.
- Separate debug instrumentation on that emulator passed 17 tests (2 vault, 3 local database, 12 notification) plus both seed and verify runs of the offline notification queue restart test. The vault fixture uses the debug storage scope. This is not evidence of release-key recovery, live FCM delivery or encrypted sending from notifications.
- Before publication, obtain independent review of the exact release source, test signed upgrades with populated accounts on physical devices, confirm recovery and live FCM, settle legacy outboxes and coordinate server and client rollout. See the operator sequence below. Do not use the old APK as a rollback after activation.

## Private chat integration · local candidate

- The main and Render Test clients use automatic initial MLS setup. Open the chat on each original device. If some devices are offline, setup waits. Additional devices still require approval. Use the three-dot menu to compare codes, inspect devices, pin or mute, and open older history. See [security assumptions](WHISPER_SECURITY.md).
- Home combines private rooms by their original room reference, retaining names, avatars, custom filters, message previews, timestamps and unread counts. Open older messages separately from the encrypted chat. No history conversion, deletion or database migration. The encrypted chat uses the shared composer, timeline, profile and group navigation. Encrypted forwarding is still limited to the current chat. Android notifications still open the app for encrypted replies.
- Changed the MLS device and runtime, delivery and session handling, timeline previews, conversation rows, chat and encryption UI, and the relay. The relay signals setup via `mls:setup` and includes `pendingSetup` in its authenticated directory. Update the relay and clients together after approval. No added dependencies or environment variables. Do not publish the current version.
- Local tests passed for automatic DM and three-device group setup, wrong codes, comparison persistence, the combined row and read-only history round trip, encrypted files and offline recovery. Separate browser runs covered device approval, revocation, group additions, recovery, GIFs, stickers, and blocked legacy writes. Unit tests passed for 62 frontend and 64 backend cases. The earlier Android sync described below predates these changes. Repeat the signed upgrade, device, notification and recovery checks after independent review and before rollout.

## Main Whisper E2EE candidate · local verification

This section supersedes older build commands and audit status. No release was signed, installed, pushed or deployed. No production configuration or database changes. Main remains 2.1.6 (36). Keep the old APK out of any encrypted release announcement.

**Local checks completed**

- 126/126 Node tests, frontend lint, main production build and default Android sync passed. All 22 manifest entries matched dist, synced and merged Android assets. The test origin and an MLS opt-out were refused. Gradle release asset checks, Java compilation, 3 JVM tests and debug instrumentation compilation passed. The updated notification instrumentation was compiled only. The APK verifier read the existing signer and refused 2.1.6 as an update. No new signed artifact was available for the positive check.
- Firebase emulator, temporary MongoDB replica set and two Edge contexts passed MLS DM/group routes, rejection, deduplication, removal, ciphertext checks, encrypted photo and thumbnail recovery, offline reload, reconnect, simulated vault delay and missed hints. The release browser refused a composer and verified label for unverified legacy history. Required, frozen and subsequent off restarts rejected legacy private DM/group writes over REST and Socket.IO. A separate loopback-only legacy browser fixture passed history, media, account switching, logout, offline and navigation tests.
- Live npm audit reported zero known issues for frontend, backend and frontend/tests/mls after the ws and tooling updates. Installed package versions matched all three lockfiles. No claim about native dependency advisories or independent review. See [security limits](WHISPER_SECURITY.md).

**Release sequence for the operator after review and explicit approval**

1. Resolve pending legacy sends first. Confirm the highest distributed build and use a higher code, provisionally 2.1.7 (37). Use the original signing key. Build from the reviewed sources including the new MLS directories and scripts. Node 24, npm ci, then npm run android:sync in frontend. Both standard build and sync select MLS. Use npm run build:render-test only for isolated tests. Keep the main Firebase Android file and main origin. Verify the signed candidate with frontend/scripts/verifyMlsApk.ps1 -Apk <path> against the same dist. Compare the update hash with the published download before advertising it.
2. Verify a signed in-place upgrade, account and chat locks, recovery, process death, revocation and real FCM on approved test devices. Use a coordinated maintenance window. Stop old writers first. For the main Render service use backend as root, npm ci and npm run start:mls. Retain the current private MONGO URI with an explicit main database, main FIREBASE_SERVICE_ACCOUNT_JSON, existing Firebase web, CORS, proxy, Redis and media configuration. Set NODE_ENV=production. WHISPER_MLS_MODE=frozen pauses private writes. Only use required for the approved activation. The existing npm start command supports the earlier off mode and is not the guarded release command.
3. Check /health/ready for HTTP 200 and X-Whisper-Private-Messaging set to mls-v1. Confirm anonymous /api/mls/v1/directory returns 401. Upgrade every participant and serve the matching web build. Compare codes out of band on both devices, verify the chat header and encrypted send/receive before general access. If necessary pause with frozen on this revision. Do not downgrade to an older writer. Never remove the activation marker.

Main changes span backend/mls, scripts/startMls.cjs, routes/healthRoutes.js, tests, frontend build and verification scripts, Vite, Android Gradle and notification actions, and the dependency manifests and locks. The staging timing instrumentation is excluded.

## MLS release runbook · candidate only

**Do not publish 2.1.6 as encrypted.** This entry supersedes the previous Phase 10 status. Both local APKs verified under the same signer, with package `com.whisper.chat` and version codes 35 and 36. None of the seven JS files in 2.1.6 contained the release MLS API path. The new source and synced assets do not change those APKs or any installed app. No production activation, version change, signing or deployment occurred. See [security limits](WHISPER_SECURITY.md) first.

### Manual steps in order

1. **Use a separate test deployment first.** Keep real users and production data out. Include new source directories `backend/mls`, `frontend/src/mls`, `frontend/scripts`, tests and both lockfiles. Render backend root `backend`, Node 24.22.3, build `npm ci`, start `npm start`. Use `NODE_ENV=production`, `MONGO` pointing at a disposable replica set with transactions, majority writes, change streams and index creation, and a matching server-only `FIREBASE_SERVICE_ACCOUNT_JSON`. Keep the existing Firebase, Redis and legacy media configuration. Set `WHISPER_ALLOWED_ORIGINS` to exact comma-separated browser origins and configure `WHISPER_TRUST_PROXY_HOPS` only for trusted proxies. Use the same test Firebase project in `frontend/src/lib/firebaseAuth.js`, `frontend/android/app/google-services.json` and backend credentials. Use test accounts, no auth emulator or fixture flags on hosted builds. Never put private credentials in Vite variables.
2. **Enable only the isolated test server** with `WHISPER_MLS_MODE=required`. Confirm `GET /health/ready` returns 200 and unauthenticated `GET /api/mls/v1/directory` returns 401. A 404 indicates the relay is unavailable. New collections are `whisper_security`, `mls_rooms`, `mls_events`, `mls_endpoints`, `mls_setup`, `mls_media`, `mls_backups` and `mls_backup_files`. Startup creates indexes including unique room/event ID, room/sequence and room/device pairs, and TTL indexes for 30-day snapshots. Writes increment `mlsWrites` on the source room. No historical messages or files are converted.
3. **Build for the intended service** from the repository root in PowerShell. Replace the example origin with the actual test origin. For web-only builds use `npm run build:mls` and serve `dist` over HTTPS. No `-PmlsStage`, ordinary sync or debug relay. The MLS build checks for fixture markers and writes a manifest for the Android release asset check. It does not verify the backend's live configuration.

   ```powershell
   Set-Location frontend
   npm ci
   $env:VITE_API_URL = "https://your-test-api.example.com"
   npm run android:sync:mls
   ```

4. **Test on real phones.** Use fresh Firebase sessions and an accepted DM. Open the Private · MLS entry on both devices and compare verification codes in person or on another trusted channel. Repeat with a group owner and members. Never approve unmatched codes. Link replacement devices from a trusted device before signing out. Verify offline restart and exactly-once delivery, group changes, blocking, revocation, encrypted media, snapshot recovery, account switching, app/chat lock, generic FCM navigation, process death, and signed upgrades retaining data. Check device logs, hosted database, network and push payloads for synthetic private text and secrets. Check both themes, keyboard and WebView compatibility. Verify old clients cannot write private messages.
5. **Review before release.** Require a current dependency audit, independent MLS and key-storage review, retention and deletion review, and explicit approval. Discuss limits with users. Resolve pending legacy outboxes before cutover, keep original history, and verify trusted recovery devices. No automatic re-encryption or history transfer. Check quotas for MongoDB media. Keep publishing blocked if a required feature is missing.
6. **Only after approval**, choose an unused higher version in `frontend/android/app/build.gradle` (2.1.7 / 37 if 36 is still highest). Restore the approved production Firebase configuration and set `VITE_API_URL` to the approved HTTPS API origin. Repeat step 3. Confirm the Gradle release check prints the correct origin. Use Android Studio Generate Signed Bundle / APK with the original signing key. Test the signed candidate privately. Verify package, signer, version and SHA-256 before publishing.
7. **Coordinate cutover.** Stop old writers and workers before enabling required mode. Use a maintenance window with the reviewed backend, all supported clients upgraded and the matching web bundle. Never overlap old and new servers. Check health, directory authentication and a verified private exchange before inviting users. Monitor error rates, retries, sequence conflicts and database usage without logging request bodies, tokens or keys. For a pause use `WHISPER_MLS_MODE=frozen` on the same revision. After required mode, off/unset also starts frozen. Never delete the marker or return to older writable servers. Keep local storage and encrypted queues intact.
8. **Publish only the verified artifact.** Files under `backend/releases` are publicly served at `/downloads/<filename>` when deployed. Compute `(Get-FileHash -Algorithm SHA256 -LiteralPath <apk-path>).Hash` using the final file. Set `ANDROID_LATEST_VERSION_CODE`, `ANDROID_LATEST_VERSION_NAME`, `ANDROID_UPDATE_URL` (direct HTTPS), `ANDROID_UPDATE_SHA256` and `ANDROID_UPDATE_NOTES`. Check `/api/app-update/android?versionCode=36`, the downloaded hash and an in-place upgrade. Update variables advertise the file. They cannot add encryption to it.

### Evidence from this workspace

- During a physical screen-off check on both test phones, the vault became unavailable and the encrypted chat view was removed. After the user unlocked the phones, both running apps reported authorized rooms, online status and fresh MLS event requests without restarting. No messages were sent during the physical resume checks.

- The separate Android **Whisper Test** app (`com.whisper.chat.mlstest`) now retries foreground reconnection after missed network signals or a delayed vault unlock. `MainActivity.java` reports focus recovery, `mlsSession.js` rechecks access and `mlsDelivery.js` reconnects an inactive socket after authorization. `frontend/tests/mls/release.mjs --browser` passed with simulated delayed vault access, a missed online event, rapid resumes and subsequent encrypted delivery. Frontend lint, the isolated Render test build and Android test build passed. On the Moto g64 5G and Xiaomi 2201116PI, open chats returned online and resumed event requests after 12 seconds on Home and after two rapid switches. These checks used the test server and unchanged version 2.1.6 (36). They do not certify production or background delivery.

- Gradle `verifyMlsRelease` checked the manifest from `frontend/scripts/buildMls.mjs` and the local Capacitor configuration. Release asset merge passed for `https://whisper-593j.onrender.com`. All 24 generated files matched both the synced and merged assets byte-for-byte. This catches accidental ordinary syncs. It is not an APK signature or proof of server readiness.
- Node frontend/backend/MLS tests passed 124/124. Both standalone replica integrations passed, including required-mode legacy send rejection, history reads and frozen restart. The ordinary suite initially timed out waiting for indexes and passed with disposable test indexing explicitly enabled.
- Release router and client tests with disposable MongoDB and the Firebase emulator passed for DM and group traffic, conflicts, unauthorized requests, event deduplication, cursor recovery, removal and media. Two isolated Edge contexts exercised the release runtime, synthetic tokens, IndexedDB and offline reload with one delivery after reconnect. The HTTPS requests were routed locally. This did not exercise hosted Firebase or a signed Android app.
- Shared UI staging runs passed for verification, replies, edits, search, reactions, same-room forwarding, deletion, offline drafts/retry, attachment byte comparisons and corrupt download rejection. Durable group run passed MongoDB restart, enrollment, linking, restore, revocation and post-join history checks. Marker scans covered selected test requests, stored fields and socket hints. No production inspection.
- Frontend lint, production MLS build, Capacitor sync, release manifest, Java compilation, debug instrumentation compilation and release JVM tests passed (three tests, including two vault-scope tests). Vite reported chunks over 500 kB. Offline lockfile dry runs passed. Automatic approval review blocked a live npm audit because transmission of dependency metadata to the public registry was not authorized. Cached checks are incomplete. No physical tests, live FCM, independent review or signed candidate verification yet.

## Android sync · Phase 10 gate

**Local sync complete. Encrypted release on hold.** Standard Vite build and release marker scan passed. Capacitor synced 15 byte-identical web files plus the two Cordova shims. Verified the bundled HTTPS origin `https://whisper-593j.onrender.com`, application ID and Firebase Android package match for `com.whisper.chat`. No connection to live services was tested. Node tests passed 124/124, frontend lint passed, and AAPT2 and javac compiled 20 focused inputs including AppUpdatePlugin. Vite still reports large chunks. No full APK build, installation, real update, physical Android or live FCM test was performed.

**Approved Android candidate 2.1.6 (36).** Updated `frontend/android/app/build.gradle` from 2.1.5 (35), the last local release metadata. Application ID and signing settings are unchanged. Rechecked all 15 synced assets and the release marker scan. The local update route using the new Gradle version and synthetic URL and checksum offered 36 to 35, withheld it from 36 and 37, and rejected a missing checksum. Confirm the highest distributed version and certificate before distribution. No signed APK, download link or checksum was produced. Keep live update metadata unchanged while the security gate is blocked.

Suggested notes for 2.1.6: “Clearer chat encryption and privacy information, improved notification controls, smoother gestures and more responsive settings.”

Gradle could not open the wrapper cache lock. Both automatic permission reviews timed out. The release manifest, full Java compilation and unit tests remain unverified for 36. From `frontend/android` rerun `.\gradlew.bat --offline :app:processReleaseMainManifest :app:compileReleaseJavaWithJavac :app:testReleaseUnitTest` with cache access.

## Phase 9 · Final private release assessment

**Hold the encrypted release.** The production service still accepts server-readable private messages. There is no environment switch that completes MLS. [Security boundaries and legacy options](WHISPER_SECURITY.md#phase-9--private-release-decision) describe the missing production integration. No live data, keys, version, signing, Android sync, APK, deployment or activation changes.

**Implemented.** Account and chat status now use separate resolvers, live verified MLS state, fail-closed send checks and explicit legacy labeling. See the security log for the component and runtime paths. Both package manifests and lockfiles have targeted overrides. Frontend Firestore uses `@grpc/grpc-js@1.14.7`, Capacitor CLI uses `tar@8.2.3`, Sucrase uses `glob@14.0.7` with `minimatch@11.0.30`, and backend transitive `uuid` is 14.0.3. These include major-version overrides. Use Node **24.22.3** as the tested baseline, superseding older Node 22 guidance. Verify upgrades against live Firebase and clean CI before distribution.

| Phase 9 check | Observed result |
| --- | --- |
| `node --test frontend/tests/*.test.js backend/tests/*.test.js frontend/tests/mls/*.test.mjs` | 124 passed, zero failed or skipped. Includes access, lock policy, privacy, queue ordering, archive integrity and limits, MLS removal, substitution, tamper and replay rejection, status rendering and composer/motion logic. |
| `node backend/tests/integration/replica.cjs` with local mongod and browser disabled | Passed legacy delivery, idempotency, receipts, offline edit, delta reconnect, permissions, groups, requests, block/delete, binary attachments, reserved writes and notification preview, replay, Reply, read, mute and revocation. Latest page of 40 returned 12,484 bytes, examined 41 keys and 41 documents. This is a local query observation. |
| Frontend lint, normal Vite build, `node tests/mls/build.mjs`, `node tests/checkReleaseBoundary.mjs --compare-staging` from frontend | Passed. Four local probe/emulator markers present only in the staging JS. No matching PEM private-key header in scanned scripts. Limited marker scan cannot certify absence of all secrets. Production Chat chunk 659.77 kB, 201.61 kB gzip. Vite still warns about chunks above 500 kB. |
| Dependency checks | Offline npm ci dry runs on copies of both manifests and locks passed. Node module loads, UUID generation, Capacitor 8.6.3 template extraction, Sucrase and glob smoke tests passed. No locked versions matched the 27 frontend and one backend direct advisory ranges in the two cached npm reports. Live registry DNS failed. Fresh audits of all three packages, clean network installs and hosted compatibility remain required. |
| Android | SDK 36 AAPT2 and JDK 21 javac compiled 19 source inputs including MainActivity, vault, notification and instrumentation sources with cached classpaths. Deprecation notes. Full Gradle was blocked by wrapper lock access. Tests were not executed on Android. |
| Unverified this pass | Edge launch blocked by Crashpad permissions. Automatic approval review timed out for browser, Gradle and online audit attempts. The Phase 6 emulator and Phase 7–8 browser results below predate these changes. No physical phones, live pushes, hosted services, independent review or new frame-rate measurements. |

## Phase 10 · Gated release checklist

These are future instructions. Stop at each unmet gate. Use a separate staging Firebase project, Mongo database and Redis prefix with synthetic accounts. Keep auto-deploy off until approval.

1. **Complete production code first.** Move the reviewed client, transport and crypto dependencies out of the fixture boundary. Retain the test guards. Add a persistent authenticated device directory with verifiable signing keys, admission, revocation, encrypted backup/recovery and release Keystore access. Define immutable protocol and membership metadata and distinct room IDs. Require server-side protocol and minimum supported client checks across creation, lookup, ordinary REST, sockets, attachments, retries, background actions and older clients. Prevent duplicate legacy DMs after cutover. Enforce epoch, authenticated sender, transaction ID, sequence and membership atomically across restarts and competing writers. Add an audited, default-off cohort control and independent write freeze. Neither exists for production today.
2. **Set Render configuration in staging.** Service root `backend`, Node runtime, build `npm ci`, start `npm start`, readiness `/health/ready`. Set `NODE_VERSION=24.22.3`, `NODE_ENV=production`, secret `MONGO` for the intended replica set, secret `FIREBASE_SERVICE_ACCOUNT_JSON` as the complete service account JSON, `WHISPER_ALLOWED_ORIGINS` as comma-separated exact web origins and `WHISPER_TRUST_PROXY_HOPS` for the verified proxy chain. Let Render supply `PORT`. Match the client Firebase project, Android `com.whisper.chat` configuration and backend credentials. Set `FIREBASE_WEB_API_KEY` if the built-in client key differs. No service-account secrets in Vite or Android. Leave `VITE_STAGE_AUTH_EMULATOR`, `FIREBASE_AUTH_EMULATOR_HOST`, demo project settings and `-PmlsStage` out of releases.
3. **Preflight database and cache.** Test a backup restore first. Follow “MongoDB migration and index checks” below, preflight uniqueness, use additive model `createIndexes()` under a migration account and verify `getIndexes()` and query plans. Then set `MONGO_AUTO_INDEX=false`, tune `MONGO_MAX_POOL_SIZE` from 30. No production MLS schema exists to apply in Phase 9. For the new reviewed migration require unique room/device, room/event ID and room/sequence, transactionally persisted membership, admission epochs, cursor and revocation, unique room/owner/archive/file and expiry indexes on archives and files. Never point fixtures at live data, copy test collections, use destructive index sync or TTL live chat history. Configure optional `REDIS_URL` via TLS and a unique `REDIS_KEY_PREFIX`. Use `SOCKET_IO_REDIS_ADAPTER=true` and `SOCKET_IO_REDIS_URL` only with tested multi-instance routing. Test outage, restart and socket reconnect. Keep private plaintext, keys and decrypted previews out of Redis. No Cloudinary configuration is required by this checkout.
4. **Reproduce the candidate.** In a clean checkout run `npm ci` and `npm audit` separately in `backend`, `frontend` and `frontend/tests/mls`. Also audit production dependencies with `npm audit --omit=dev`. Review changes to the overrides, resolve or formally disposition advisories and rerun the table above. Install staging backend first only with deployment permission. Check `/health`, `/health/ready`, Firebase token validation, change streams, WebSocket upgrades, polling affinity and limits on uploads. Confirm test endpoints are inaccessible.
5. **Web and native client.** From `frontend` set `$env:VITE_API_URL="https://<approved-api-host>"` in PowerShell with the actual HTTPS origin, then run `npm run lint`, `npm run build`, `node tests/checkReleaseBoundary.mjs`, `npx cap sync android`. Verify `dist` and copied assets, matching trusted native API origin and Firebase client file. From `frontend/android` run `.\gradlew.bat :app:compileDebugJavaWithJavac :app:testDebugUnitTest` and on disposable test devices `.\gradlew.bat :app:connectedDebugAndroidTest`. Use the production-mode candidate against staging for release-specific checks. Never distribute the probe build.
6. **Two phones and leakage drill.** On two physical Android devices test fresh enrollment and an in-place upgrade, independently compare codes, send direct and group messages and every supported media type. Test reply, edit, reaction, search, forward, recorded voice, long histories, both themes, panels, keyboard height changes, rapid navigation, back, background and cold restart. Queue while offline, kill the process, reopen, reconnect, lose an acknowledgement and confirm exactly one ordered delivery. Test PIN, biometrics, locked chat links, logout, account switch, recovery after replacement and live FCM under lock, background, resume and force-stop/reopen. Add a third untrusted client, try old builds, mismatched keys, revoked sessions, removal, stale epochs, replay and tampering. All must fail safely.
7. **Prove ciphertext.** Use unique synthetic text, caption, filename and recognizable file bytes. Confirm recipients recover exact content. In the isolated fixture only, inspect `db.mls_probe_events.find({room: testRoom}, {_id:0,seq:1,wire:1}).limit(3)` in the disposable database. For the production candidate map to its actual approved schema. Verify opaque wire frames, authenticated IDs and no corresponding legacy rows. Scan raw and decoded event, media, thumbnail, backup, log, Redis, API, socket and FCM records for test markers and usable secrets without printing keys. Check any external object store if introduced. Confirm wrong-device and corrupted data rejection. Encoded-looking data alone is insufficient.
8. **Approval and signing.** Record independent security review, remediate findings, confirm recovery, staged client floor and rollback rehearsal. Verify the approved candidate 2.1.6 (36) exceeds every distributed version code. After the release gate passes, open the synced Android project in Android Studio, choose Build → Generate Signed Bundle / APK → APK → app → original keystore and alias → release. Keep signing credentials outside Git. Run `apksigner verify --verbose --print-certs <apk>` and `Get-FileHash -Algorithm SHA256 <apk>`, compare the certificate with the installed release and privately distribute the verified file after approval. Use the existing `ANDROID_*` update variables listed below if publishing an update. No Play Store step is required.
9. **Separately approve activation.** Promote the tested backend with new encrypted-room creation off. Deploy the checked web assets and require compatible clients on all participating devices. Resolve pending legacy writes without changing their transport. Verify trusted devices, freeze corresponding legacy writes, enable only the approved test cohort on new encrypted IDs and repeat the leakage drill before expansion. Monitor redacted errors, failed decryptions, queue depth and duplicate rates. On failure freeze encrypted sends and enrollment, keep compatible readers, keys, queues, protocol records and membership history intact. Restore only a compatible version. Never downgrade a room to plaintext or restore stale cryptographic state.

## Phase 8 · Motion and touch gestures

**Locally verified.** No new dependency, Android sync, version change, APK, deployment or production encryption activation. The Phase 7 input controller, native IME resize, message keys, outbox and virtualization remain in place.

- `lib/motion.js`, `feedback.js`, `screenMotion.js`, `main.jsx` and `index.css` share timing, easing, spring sampling, reduced-motion behavior, background suspension and interruption handling. Rapid back/forward changes settle the previous navigation and handle the browser’s rejected readiness promise when skipping a transition. Browsers without View Transitions navigate immediately. Locked content is removed on relock without retaining an outgoing snapshot.
- `Chat`, `HomeFilterPager`, `SwipeToReply`, `SheetPanel`, `Modal`, `PrivacyControls`, `PickerGrip` and `ZoomableImage` use pointer capture, axis or handle constraints, cancellation and transform-based motion. The pager measures tab positions when a gesture stage changes, then interpolates the indicator alongside the list. Pinches track their midpoint and cannot accidentally dismiss the viewer on release. Reply uses a distance threshold and once-per-gesture feedback. Sheet and media dismissal consider recent speed and direction.
- `Messages`, `MotionPanel`, `InputBox`, `ComposerPanel`, `composer.css`, `ConfirmationDialog`, `NotificationsPopover` and `AttachmentMessage` share motion for transient controls, status, reply/edit previews, tabs and progress. Newly signalled, visible arrivals can animate once. History, paging and receipts do not trigger bubble entrances.
- `MlsRoom`, `PrivatePreview`, the isolated `tests/mls/{runtime,device}.js` adapter and `backend/tests/integration/mls.mjs` use the existing event ID as a live hint on fresh relay inserts. The hint cannot create a message. Rows still come from the local send path or verified timeline. Verified images reuse the viewer. Private preview cleanup and background dismissal do not wait for animation.

### Verification

- Node frontend, backend and MLS suites passed 118/118 including `tests/motion.test.js`. Frontend lint, production Vite and isolated MLS builds passed. Vite still warns about chunks over 500 kB. Offline Android `:app:compileDebugJavaWithJavac` succeeded with 82 tasks up to date.
- Edge with `tests/composer.browser.cjs`, `gestures.browser.jsx` and `timeline.browser.jsx` passed touch tracking, interruption, cancellation, system-edge exclusion, empty filters, independent scroll restoration, swipe reply, drag dismissal, pinch, repeated settings/profile/notification navigation, theme switching and reduced motion. Pagination, virtual remount, receipt, background and resumed live animation checks passed. Composer passed at 390 × 810, 320 × 620, 800 × 360 and 1280 × 780 using simulated IME events. The independent-action browser fixture also passed.
- The local two-device MLS browser run (`tests/mls/app.mjs --motion`) observed two distinct entrances per device for one outgoing and one incoming message through acknowledgements and edits. Reply, reaction, search, forwarding, deletion, offline reload, lost-ack retry, reconnect, encrypted media checks and marker scans passed.
- The isolated `--stress` browser run passed simulated 25-hour offline expiry, multi-page catch-up, ordered messages, unique server sequences, UI logout, prior-session rejection and an unapproved account switch. Mongoose warned about the deprecated `new` query option in the staging tests.

### Timeline measurements

Headless Edge development fixture, 390 × 800, 6,000 initial rows, 15 live appends over 90 animation frames. Run `node tests/composer.browser.cjs --profile-timeline` from `frontend` with local Playwright and Chromium configured. Times are milliseconds.

| Sample | React commits | Total React Profiler render time | Median interval | P95 interval | Intervals >25 ms | Long tasks | Layout shift |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Before Phase 8 | 68 | 313.6 | 16.7 | 16.8 | 2 | 0 | 0 |
| After 1 | 60 | 488.1 | 16.7 | 33.2 | 5 | 0 | 0 |
| After 2 | 64 | 388.1 | 16.7 | 16.8 | 1 | 0 | 0 |
| After 3 | 58 | 491.1 | 16.7 | 16.9 | 3 | 0 | 0 |

The median was stable. All three runs recorded more aggregate React render time than the single baseline, and one showed slower tail frames. Treat this as a performance risk. Profile row updates on representative hardware before concluding there is a speed improvement or stable 60 FPS. The fixture measures frame callbacks, not displayed frames.

**Remaining checks.** Physical Android IME heights, gesture navigation, haptics, system interruption, visual flash inspection, low-end and high-refresh frame pacing still require hardware. Simulated touch, visibility and keyboard events do not verify those paths. Independent security review and all production rollout gates remain in effect.

## Phase 7 · Independent actions and rendering stability

**Local verification only.** No release, version change, APK, production data migration or encryption activation. The MLS environment remains isolated. Existing release and independent security review gates still apply.

### What changed

- A single privacy save used to lock six audience buttons and two switches. Settings also shared one pending flag across notification changes, unblocking, update checks and sharing. The new account-scoped action stores separate unrelated operations, deduplicate a repeated row action and serialize rapid changes to the same preference. Switches show the latest intent immediately. Only a confirmed response changes the saved account, and a failed final change exposes the last confirmed value with a small error notice. Audience changes, account operations, membership permissions and revocation still require confirmation. Theme, accent, font and existing local preferences keep their local paths.
- The backend accidentally assigned read-receipt changes to typing. The notification handler also replaced unrelated values. Both now use validated, field-specific writes. Blocking supports an explicit desired state with atomic add/remove and retains the legacy toggle API. A monotonic account revision protects profile, privacy, notification and block updates against late REST, socket and sync snapshots. Account-only changes no longer fan out to contacts or reload room summaries. Visibility and access changes still invalidate affected data.
- Profile saves patch edited fields and preserve subsequent typing and selection. Avatar changes, blocked accounts, message requests, device logout, storage deletion, shared files, group details, member actions and app sharing have narrower pending states. Cached requests remain visible during refresh. Confirmed rows and cached storage entries update locally. Conflicting operations such as revoking all other sessions and revoking an individual session remain interlocked.
- Pin and mute changes coalesce per room and field. Legacy reactions use a temporary display projection and explicit Socket.IO add/remove acknowledgements. Existing clients can still toggle. Message edits, deletion and uploads use the existing outbox. Pending removal is labeled separately. MLS actions remain on their encrypted transport. MLS downloads and recovered files use per-file pending state with up to two transfers per queue and visibility checks before presenting results. No new persistent decrypted cache.
- The timeline reuses its row index for normal replies and avoids building a second full key map for every receipt or append. Stable client message keys, virtualization and scroll anchoring remain in place. The composer keeps a stable input ref and uses the existing selection restoration path for mentions. Android continues using native IME insets and WebView resize. Redundant panel style writes were removed. No new bridge, timers or animation library.

### Verification

| Check | Observed result |
| --- | --- |
| Delayed typing save, 360 × 500 Edge fixture | Before, 8 controls disabled with no immediate switch movement. After, 0 disabled and immediate movement. Rapid changes, reversed responses, scoped rollback, independent notification saves, profile selection and cached request rows passed. |
| Disposable MongoDB and Firebase emulator | Six concurrent preference and unblock writes preserved individual values and revisions. Private settings broadcasts targeted the correct account. Independent typing and receipt writes passed. |
| 6,000-row Edge development fixture, 15 appends over 90 animation frames | Before and after the timeline index change, 62 React commits, median interval 16.7 ms, zero recorded long tasks and zero layout shift. P95 16.9 → 16.8 ms, intervals over 25 ms 3 → 2, total Profiler render time 382.7 → 388.3 ms. One run each. No reliable speedup or device FPS conclusion. |
| Composer browser fixture | Passed 390 × 810, 320 × 620, 800 × 360 and 1280 × 780, including light/dark, reduced motion, simulated IME events, panel switching, selection and scroll anchoring. The harness now waits for the mounted composer after navigation commit instead of waiting for every resource. |
| MLS isolated browser integration | Direct messaging, reply, edit, reaction, forward, deletion, search, encrypted media byte checks, corrupt download rejection, lost acknowledgement retry, offline reload and reconnect passed. The simulated 25-hour offline return, 85-message catch-up, logout, account switch rejection, durable private group, database restart, verified device linking, revocation, recovery and membership checks passed. |
| Toolchain | 116/116 Node tests passed. Frontend lint, production build, isolated MLS build and Android offline debug Java compilation passed. Vite still warns about large chunks and the emulator suite reports existing Mongoose deprecations. |

**Files.** Frontend changes cover `App.jsx`, `components/Chat.jsx`, `lib/{actionState,useActions,reactionState,useAvatarSelection,useComposerSurface}.js` and the settings, privacy, profile, contact, device, room, storage, notification, messages, MLS and input components in `src/utility`. Backend changes cover `models/User.js`, `controllers/userController.js`, `index.js`, `services/{privacy,chatSync,messageReactions,socketFailure}.js`. Tests include `backend/tests/accountPrivacy.test.js` and `frontend/tests/{actions.test.js,granular.browser.cjs,preferences.mongo.mjs,composer.browser.cjs}`.

**Compatibility.** Update the backend before distributing the web or Android client. Older servers can reset notification preferences on a partial PATCH and lack reaction acknowledgements. Existing records start at revision zero and MongoDB creates `profileRevision` on first write. No new environment variables, packages or manual migration. Previous read-receipt intent cannot be inferred from the old typing field. Users affected by that bug should check both switches.

**Remaining verification.** Physical Android IME timing, back gestures, low-memory behavior, FCM and battery usage remain unmeasured. Repeat on representative phones with slow networks, concurrent signed-in devices, real notification permissions and background/resume. Browser tests used synthetic accounts or controlled responses. They do not establish production latency, memory savings, zero flicker on every device or full live coverage of all legacy socket, storage and administration actions.

## Phase 6 · Transport cleanup

This section supersedes earlier Matrix instructions. The pre-cleanup branch is `checkpoint/before-mls-cleanup` at `db4c0b6`. See [security and historical recovery](WHISPER_SECURITY.md#phase-6--mls-only-in-isolated-staging). No live data, release version or deployment was changed.

**Removed files.** The 32 removals comprise the following groups.

- Backend removed `services/matrixDirectory.js`, `tests/matrixDirectory.test.js`, the directory route and its authentication special case. Android removed `MatrixAlerts.java` and `MatrixWebViewTest.java`.
- Frontend libraries removed `matrixAccount`, `matrixArchive`, `matrixBindings`, `matrixHistory`, `matrixRecovery`, `matrixRoster`, `matrixStage`, `matrixSync`, `matrixTimeline` and `privateDeviceStore`. Removed components were `MatrixConversation`, `MatrixDevices`, `MatrixRoom`, `MatrixVerification` and the unreferenced `PasswordModal`. The active group join modal remains.
- Removed the Matrix test directory's Android HTML and probe, app, Android build script, entry, HTML, media, provisioning, runner and Tuwunel configuration. Removed `matrixRoster.test.js`, `matrixTimeline.test.js` and `privateDevice.browser.cjs`. The Firebase fixture moved to `frontend/tests/mls/firebase.mjs`. No standalone Matrix Docker definition was found. Whisper's Docker files remain.

**Retained and simplified.** Sixteen files moved or were renamed. MLS now owns the session, directory hook, platform checks, sealed queue, media preparation, worker, cache, media typing, Android vault and debug resources. Kept shared cache eviction and protocol boundary tests. Removed redundant media abort listeners and timers on completion. The existing service worker, composer, animations and virtualization were left intact. The frontend lockfile dropped from 595 to 579 package entries after removing `matrix-js-sdk` and 15 transitive entries. Retain the attachment WASM dependency. Refresh installs with `npm ci --prefix frontend` and `npm ci --prefix frontend/tests/mls`.

**Build and test.** Use the Phase 5 MLS commands. The fixture build now uses `mls-stage` and Android `-PmlsStage`. Retire `WHISPER_MATRIX_STAGE`, the Matrix probe and stage flags and homeserver configuration. No new environment variables. Keep the local Firebase emulator. Production E2EE remains disabled.

Measured sums of files under each Vite assets directory, in bytes, with gzip applied per file

| Build | Raw before | Raw after | Gzip before | Gzip after |
| --- | ---: | ---: | ---: | ---: |
| Production | 7,137,811 | 2,053,652 | 2,614,142 | 767,636 |
| MLS fixture | 7,434,117 | 7,432,915 | 2,709,580 | 2,709,129 |

The production reduction came primarily from excluding the unused worker and WASM asset. This is build size, not a measured startup or message latency improvement.

**Phase 6 results.** Baseline 119/119, final 108/108 Node tests including backend and MLS tests. Eleven retired tests covered the removed Matrix implementation. Frontend lint, production and MLS builds, Android debug assembly and Android instrumentation compilation passed. Browser DM, private group, durable group and security probe passed. The API 36 emulator passed `--android --durable` with a linked browser. No Matrix server was used. Vite large-chunk and dependency deprecation warnings remain. No physical-device, live FCM or full instrumentation run. The outstanding Phase 5 release gates remain in force.

## MLS Phase 5 · Durable storage and readiness checks

**Local staging only.** No deployment, release package, version increment, live migration or production activation. The Matrix build remains separate. The existing composer and virtualized message list are unchanged.

- `backend/tests/integration/mlsStore.mjs`, `mlsArchive.mjs` and `mls.mjs` implement MongoDB persistence, transactions, sequence indexes, relay restart, archive retention and device-scoped access. `frontend/tests/matrix/firebase.mjs` enables the disposable replica set only on request. No new environment variables or dependencies. Start a new local fixture for the new sequence schema. Never point the tests at an existing database.
- `frontend/tests/mls/device.js`, `media.js`, `recovery.js`, `runtime.js`, `frontend/src/lib/mlsTimeline.js` and `frontend/src/utility/MlsRoom.jsx` implement ordered acknowledgements, bounded history and authenticated media export through the existing recovery panel. Live keys and pending jobs are never imported from a snapshot.
- Use Phase 2 and 3 tool prerequisites and a replica-set-capable local MongoDB binary. From the repository root run `node --test frontend/tests/*.test.js backend/tests/*.test.js frontend/tests/mls/*.test.mjs` and `node frontend/tests/mls/build.mjs`. Run `node frontend/tests/mls/run.mjs` and `node frontend/tests/mls/app.mjs` sequentially. Repeat the app command with `--durable`, `--durable --group`, `--group` and `--stress`. The durability checks intentionally interrupt their private MongoDB child and remove a synthetic original upload. Additional checks are in `durabilityCheck.mjs`, `phase5.test.mjs`, `phase4.test.mjs` and `archiveAccess.test.mjs`.
- For Android use the existing debug-only MLS build and isolated emulator instructions with `--android --stress`. Never install these fixtures on a real user's phone. The emulator check force-stops the debug app and manually relaunches it. See [Phase 5 security notes](WHISPER_SECURITY.md#mls-phase-5--durable-local-staging-and-release-gate) for release gates and limitations.

**Phase 5 verification.** 119 Node tests passed with no skips, along with lint, production and both staging builds, Android Java compilation and debug assembly. Browser checks passed for DM and group restart, attachment recovery, logout, account isolation, simulated 25-hour expiry, 85 missed messages, duplicate suppression and ordering. The API 36 emulator passed force-stop and relaunch plus cross-device recovery. For Android set `ADB_BINARY` to the SDK adb executable, reverse the Firebase emulator port 9099 and run the app harness with `--android --stress` and `--android --durable` separately, resetting only the disposable debug app between runs. The harness maps emulator port 5000 to its assigned host port. No physical device was tested. Release is blocked on independent review, outstanding dependency findings, representative infrastructure and device checks and explicit approval.

## MLS Phase 4 · Local multi-device staging

**Production remains off.** Matrix is still a separate build option. No release APK, version change, live data migration, production dependency or new environment variable. Existing ordinary chats remain server-readable. See [device trust and recovery limits](WHISPER_SECURITY.md#mls-phase-4--device-linking-recovery-and-invitations).

- `frontend/tests/mls/roster.js`, `device.js`, `wire.js`, `runtime.js` and `backend/tests/integration/mls.mjs` handle distinct session endpoints, public key verification, Add and Remove commits, new-member Welcome delivery, post-join cursors, revocation and account-scoped archives. The synthetic directory is now version 3. Start a fresh fixture for testing.
- `frontend/src/utility/MlsRoom.jsx` adds controls behind the existing chat title. `frontend/src/lib/mlsTimeline.js` treats an incoming message from another device on the same account as confirmed and preserves the local draft. The existing composer and virtualized timeline remain in place. Requests are checked on demand. `frontend/tests/mls/recovery.js` loads on demand and reads history in bounded pages. Recovery opens a separate read-only text snapshot. It requires a linked device and a saved recovery code.
- Refresh the isolated package and lockfile dependencies with `npm ci --prefix frontend/tests/mls` for `jose@6.3.1`. Use the Phase 2 and 3 local test prerequisites. Run `node --test frontend/tests/mls/*.test.mjs`, then `node frontend/tests/mls/build.mjs`. Run `node frontend/tests/mls/app.mjs --devices` and `node frontend/tests/mls/app.mjs --devices --group` sequentially. The new checks live in `phase4.test.mjs` and `app.mjs`. Use only synthetic accounts and disposable infrastructure.

**Verification.** Seven focused and 107 existing Node tests passed. The original browser probe, DM and group regressions, both linking scenarios, frontend lint, normal build, MLS and Matrix staging builds, production marker checks and Android debug build passed. API 36 emulator verification passed with `--android --devices`, including pause, resume, recovery and revocation. Physical-device and hosted testing remain open. The next gate requires durable relay state, crash and concurrency checks, archive lifecycle policy and independent review. Production activation still requires explicit approval.

## MLS Phase 3 · Media and private groups in local staging

**Release decision remains blocked.** The existing production backend, live database, app version and production encryption settings were left unchanged. Matrix remains available in its separate staging build. No new package or hosting service is required for this test.

- `frontend/tests/mls/device.js`, `wire.js`, `runtime.js` and `backend/tests/integration/mls.mjs` now support an initial group roster, independently checked public device codes, multi-recipient MLS Welcome, owner removal, key rotation and old-epoch send handling. The fixture provisions one DM or one group per run. The protected home list and existing virtualized conversation remain in use.
- `frontend/tests/mls/media.js`, `frontend/src/lib/mlsTimeline.js` and `matrixMedia.js` reuse the attachment worker and encrypted byte cache. The pending message and upload persist together. Receivers check integrity before displaying or exporting a file. `InputBox.jsx`, `Messages.jsx` and `MlsRoom.jsx` connect the existing picker and composer. `MatrixConversation.jsx` and MLS share `PrivatePreview.jsx`. A private attachment tap now works after using the selection menu.
- The MLS shell now intentionally includes the existing 4,926,729-byte Rust WebAssembly asset for offline attachment processing. The Matrix messaging runtime stays separate. The worker loads for media operations. Large media, memory use on low-end devices and battery impact need device measurements.
- Tests are in `frontend/tests/mls/app.mjs`, `mediaCheck.mjs`, `run.mjs` and `frontend/tests/mlsTimeline.test.js`. See [Phase 3 security notes](WHISPER_SECURITY.md#mls-phase-3--encrypted-attachments-and-private-groups) for the trust boundary, limitations and reproduction commands.

**Checks.** 107/107 Node regression tests and the separate MLS removal test (`frontend/tests/mls/rotation.test.mjs`) passed. Direct and group browser runs checked exact exports, corruption rejection, offline uploads and recovery. Group tests covered concurrent senders, owner removal, blocked old-epoch sends and access restrictions. A three-client API 36 emulator plus Edge run passed, including vault suspension, media receipt and an Android-originated synthetic document. The final media sequence used one WebView worker. Frontend lint, normal production build, isolated MLS and Matrix builds and debug Android compilation passed. Vite reported large chunks and Mongoose warned about the deprecated `new` option.

**Remaining limits.** No physical device, live Firebase or hosted Matrix tests. Test real camera, microphone, Android file picker, save/export, long offline recovery and device replacement separately. Owner removal works in the preconfigured test roster. Later additions, rejoining, multiple devices per member, production transaction handling and independent review remain open. No production encryption activation.

## MLS Phase 2 · Personal messaging in the local staging interface

Implemented one synthetic two-device DM through the existing home list, virtualized message bubbles and composer. The local test uses Firebase Auth emulation, the Whisper backend permission checks, MongoDB and a separate Socket.IO path. The normal build has no MLS enrollment. Matrix remains a separate fallback build. Existing production messages remain server-readable.

- Added independent public-code verification, optimistic sends, encrypted drafts and paged history, local search, replies, edits, reactions, deletion and confirmed same-chat forwarding. Reconnect can drain sealed pending frames while Home is visible. No media or group integration in Phase 2.
- Reused the vault, session and rendering code. Split the Matrix bindings from the shared device vault so the MLS shell no longer precaches the unused 4,926,729-byte Matrix WASM asset. The final local MLS runtime chunk was 156,784 bytes minified. These are asset sizes, not measurements of perceived speed.
- [Chat integration test](frontend/tests/mls/app.mjs) passed in two Edge contexts and between Edge and a Capacitor API 36 emulator. The Android run also checked background and resume. The browser sender performed offline reload, draft restoration and lost-ack recovery in both runs. Each run stored eight events for eight operations. The automatic retry reused the exact frame. The [timeline tests](frontend/tests/mlsTimeline.test.js) include 81 messages and a concurrent append between page loads.
- 105/105 frontend and backend Node tests passed. Composer tests passed at 390 × 810, 320 × 620, 800 × 360 and 1280 × 780. The Matrix device persistence and missing-key test passed. Both staging builds and the isolated Android debug build passed. No physical Android, live Firebase, hosted Matrix or production test in this phase.

See [security notes](WHISPER_SECURITY.md#mls-phase-2--local-personal-chat) for files, setup and limitations. No new production dependencies, variables, database migration, Capacitor sync, version change or deployment. The Android fixture uses only the opt-in `-PmlsStage` debug assets. Further phases and production enrollment remain blocked pending approval. Require independent security review before rollout.

Frontend lint and the normal production build passed. The production asset scan found none of the checked Matrix or MLS staging markers. Vite reported large chunks and Mongoose warned about the deprecated `new` option during fixture sign-in.

## MLS Phase 1 · Prototype verified locally

The isolated [browser and Android test](frontend/tests/mls/run.mjs) and [test relay](backend/tests/integration/mls.mjs) passed verified two-device text delivery using Whisper account checks, Socket.IO and disposable MongoDB without a Matrix homeserver. Both final runs passed offline recovery, lost acknowledgement replay, tamper rejection and unauthorized device exclusion. The first signing configuration failed on Android WebView 133. Both clients now use standard MLS suite 2 in this experiment. See [security notes](WHISPER_SECURITY.md#mls-phase-1--local-text-prototype) for measurements, scope, reproduction and risks.

The existing Node regression suite passed 101/101, frontend lint passed and the normal production build passed with Vite's large-chunk warning. Scanned production assets contained none of the checked MLS or Matrix test markers. The isolated test dependency audit reported zero known vulnerabilities.

Matrix remained available in staging. Phase 1 made no app or production configuration change.

## Step 2 · Verified local Matrix integration

Staging now checks Firebase revocation for the account directory, protects the latest 120 verified rows per room and restores the browser shell offline. The offline authorization window is 24 hours. One SDK client per linked device handles open and closed enrolled rooms while Whisper is running. The debug Android app pauses sync in the background and rechecks authorization on resume. Legacy history and production message routing are unchanged.

Passed 97/97 Node tests, frontend lint, staging and production builds, the Firebase Auth emulator and browser suite, Matrix multi-device and group tests, 11/11 API 36 emulator instrumentation tests and a full Android WebView to browser round trip with pause and resume. No live Firebase project, physical device or live FCM test. No release APK or deployment. See [security notes, changed files, test configuration and remaining gates](WHISPER_SECURITY.md#step-2--authenticated-staging-offline-history-and-shared-sync).

Normal Android Java compilation, MongoDB replica integration, legacy browser checks and composer tests at four viewport sizes passed. Production assets had no detected staging markers. Remaining gates include hosted staging, offline media, long-gap reconciliation, live notification delivery, physical Android testing and independent security review. The Step 1 notes below describe the earlier implementation.

## Step 1 · Matrix in the Whisper app

**Staging only.** A distinct loopback build opens assigned Matrix rooms from the existing home list. Normal Whisper chats remain server-readable. No conversion, deployment, version change or Android sync. The new directory maps synthetic Firebase users to pre-provisioned Matrix rooms. Matrix handles membership, messages, verification and keys. Whisper handles account authorization. Neither protocol falls back to the other.

The built app passed a two-browser test at 390 × 840 in light and dark modes with synthetic Whisper sessions and a real local Matrix server. Tested device linking, mutual SAS, text delivery, return from Home, offline send through reload, encrypted replies, document upload, four encrypted events without a duplicate, older history after 41 room updates, online session revocation and local unlink. Fixed an empty-state overlay that blocked pagination. The test waits for both device-key uploads. It did not authenticate against Firebase or use a physical Android device.

Node passed 94/94. Frontend lint, production and staging builds, Matrix multi-device and group tests, MongoDB replica regression and the unchanged four-size composer rerun passed. The first two composer attempts timed out. Large chunk warnings remain. No staging markers were detected in the production asset scan. No physical Android verification in this step.

Before broadening staging, verify dedicated Firebase sign-in and revocation, cold offline history, background sync and encrypted queues across device changes. Finish encrypted action parity and native integration. Require independent review before activation. See [changed files, local setup and limitations](WHISPER_SECURITY.md#step-1--whisper-application-integration-local-staging-only).

## Matrix staging · stage 0

The isolated Tuwunel and Matrix JS SDK browser fixture registered two synthetic accounts, synced three devices and retained one signing identity across reload. Added legacy destination guards, patched critical npm dependencies and removed two obsolete MongoDB options rejected by the new driver. The normal build still uses legacy chat. [Boundary, files, test setup and next gate](WHISPER_SECURITY.md)

### Stages 1 and 2 · staging devices

Real Matrix SAS and encrypted DM delivery passed. Three server events survived four send attempts including a byte-identical retry. The unverified login failed to decrypt, then linked through Devices and received a new encrypted message. Blocking excluded it from the next local send. Matrix deletion invalidated its token and the peer sender rotated its session. A fourth browser restored history with the independent recovery key. Password alone and a wrong recovery key failed. matrixRoster.js compares current server and SDK state before sending. Changed recipients hold sealed retries. Overlapping offline revocation and stale restored sessions need more testing. [Files, assumptions and evidence](WHISPER_SECURITY.md)

### Stage 3 · bounded staging media

matrixMedia.js, matrixMediaWorker.js and matrixMediaType.js handle original bytes, metadata, captions and encrypted thumbnail descriptors in the staging composer. tests/matrix/media.mjs exercised PNG, GIF, sticker, WAV and WebM previews and exact exports. Local search and corrupted document refusal passed. Ten uploads included four thumbnails. Limit 3 MiB. Require durable pre-upload recovery, encrypted caching, larger-file handling and native media checks.

### Stage 4 · staged private groups

matrixStage.js and MatrixConversation.jsx enforce the approved participant list. The three-member test passed joined-only history, SAS comparisons, group delivery, a denied non-admin kick, membership pause and rotation excluding the removed member. A new explicit roster is required to reopen the group. Production administration, overlapping membership changes and offline senders remain open. Existing groups remain legacy.

### Stage 5 · local Android protection, partial

MatrixVault, MatrixVaultPlugin and MatrixAlerts add debug-only device storage and generic notification handling. AppLock, ChatAlerts, ChatNotificationPlugin, WhisperMessagingService and clipboard handling guard local access. API 36 passed 10 instrumentation tests including activity recreation, scoped Keystore records, simulated key loss, protected push and tap rejection and single-use generic actions. The browser independently confirmed the private receipt and reply handoff. Reply requires an unlocked composer and explicit send. No production push registration, live FCM test or physical device qualification.

An additional MatrixWebViewTest passed on a fresh offline API 36 emulator. The debug-only tests/matrix/buildAndroid.mjs fixture proved SDK identity, protected token and pending row persistence across activity recreation and consumed an Android Reply intent once in the Capacitor WebView. The ordinary debug build was restored. See [offline test instructions](WHISPER_SECURITY.md#offline-capacitor-handoff). A complete native network send, process death and device replacement remain unverified.

### Stage 6 · no release approval

The synthetic MongoDB and Edge journey passed including protocol rejection, account switching, logout, offline reload, live messages, notifications API, themes and mobile filter gestures. A 40-row history response measured 12,484 bytes, 41 index keys and 41 documents examined. One legacy receive window measured five layouts, 13 style recalculations and 72 ms aggregate task time. These are local observations. No production speedup is inferred.

Node tests passed 92/92. Frontend lint, release Java compilation, browser device persistence and the four-viewport composer rerun passed. The production build passed with a 652.27 kB Chat warning. No staging markers were found. The final Matrix first-send sample measured 1,003 ms including Playwright. Profile live roster queries, media worker startup and thumbnail memory. SIGINT reproduced the headless console error. Use SIGTERM and wait for exit. Final server log had zero errors. No synthetic markers matched a literal scan of 364 files and the log. This scan cannot establish absence of encoded or compressed values.

The new lockfiles removed all four previously reported critical audit entries. Five high and three moderate frontend entries and eight moderate backend entries remain. No production Matrix configuration, migration, deployment, version change or APK. Keep new private conversations on the existing explicitly server-readable path until approval and independent review. [Detailed release checklist, test environment and remaining risks](WHISPER_SECURITY.md)

## Historical Security Phase 3 — release blocked

Added the live encryption status to Privacy, contact and group information, and distinguished login sessions from cryptographic device verification. The production browser and isolated replica-set checks passed. The dependency audit reported critical advisories in the frontend and backend. End-to-end message transport and individual chat lock remain open. No deployment, protocol activation, migration, version increment or release APK. [Validation and release requirements](WHISPER_SECURITY.md)

## Security and privacy Phase 2 — partial

Added Firebase password changes and recent-auth bulk device logout, Android app lock with a Keystore-protected PIN and optional biometrics, and account-wide profile and communication privacy. Direct read-receipt privacy, generic Firebase previews and optional Android gallery export are covered. Individual chat locking and live Firebase and physical Android checks remain open. No deployment, version bump or APK build. [Security implementation and remaining work](WHISPER_SECURITY.md)

## Encryption Phase 1 — partial, inactive

Added a browser device crypto store, an SDK-based private attachment codec and generic message push payloads. Existing rooms, outbox jobs, native replies and history still use the legacy message protocol. Device enrollment, verified key distribution, membership rotation and a versioned transport cutover are pending. [Implementation, tests and deployment decision](WHISPER_SECURITY.md)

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
