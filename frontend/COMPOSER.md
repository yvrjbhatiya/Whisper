# Composer behavior and verification

`src/lib/useComposerSurface.js` owns the active mode for each room. The modes are closed (`none`), keyboard, emoji and attachments. A departing panel stays mounted and inert only for the handoff or closing transition. Room changes unmount the controller and remove its keyboard and viewport listeners.

The composer uses the same visual viewport height as the chat. Android uses `adjustResize` with Capacitor SystemBars and Keyboard events. The slot below the composer reserves only the part of the last keyboard height that the viewport has released. Heights are remembered in memory by viewport width. The first opening falls back to 280–320 CSS pixels, with a lower cap on short screens. Emoji search switches to a compact results area when the keyboard shrinks the viewport.

`ComposerPanel.jsx` keeps navigation outside the animated tab content. It lazy-loads the native-glyph emoji picker, opens the existing file chooser for GIFs and sends the existing emoji-based stickers. Audio uses the voice-message path for playable clips under 3 MB and up to two minutes. Sending a sticker preserves the text draft. Search and emoji insertion use separate fields. Backspace operates on grapheme clusters where the browser supports Intl.Segmenter.

The toolbar has a search button, a segmented Emoji/GIF/Stickers switch and backspace. Category navigation stays below the scrollable emoji grid. Search displays one horizontally scrollable, virtualized row of emoji and matching stickers above a focused field. A changed query resets the horizontal offset and slides the results in from the right over 145 ms, unless reduced motion is enabled. The search module loads the installed emoji picker’s English keyword data on demand. The back arrow and the app Back handler return to the previous picker tab.

Dragging the centered handle down on either picker moves the picker and composer together. A short pull snaps back. A longer pull or quick downward flick dismisses the picker without reopening the keyboard. Tapping the attachment icon a second time restores the message keyboard only if it was visible when the attachment panel opened.

The attachment sheet offers Gallery, Camera, Video, Audio, Document, GIF, Stickers and Emoji. On Android, Show recent photos requests image and video access. The system picker remains available without that grant. With access, tap Gallery or swipe up to expand the four-column grid. Recents opens a list of visible albums and Videos. The folder button opens the system picker for additional sources and multi-selection. Android Back dismisses the album menu first, then collapses the sheet.

Android queries MediaStore for supported photos and videos in pages of 48, ordered by date added and ID. Album counts and covers are queried when the menu opens. Only visible and nearby thumbnails are requested. Selecting an item reads the original into the existing preview flow. HD preserves original JPEG bytes under the 3 MB limit. Normal JPEG selection can compress larger photos. Permission and media state refresh when the app returns to the foreground.

On the web the compact strip reuses up to eight photos accepted by the send queue in the mounted conversation, with an 8 MB combined limit. The system picker supplies new files.

The CSS and motion components use 200 ms to open, 165 ms to close, 135 ms for tab and panel content, 140 ms for the tab indicator, 110 ms for icons, 90 ms for presses and 135 ms for multiline sizing. Keyboard handoffs follow resize and IME events. The reduced-motion preference bypasses the animations.

## Repeatable checks

Run from `frontend` with Node.js and the repository dependencies installed.

- `node --test tests/composerLayout.test.js` checks panel sizing, selection replacement and emoji deletion.
- After a build, `node tests/composer.browser.cjs --opening --bundled-gestures --recording` checks direct and group entry, search, virtualized arrivals, receipt width, reduced motion and simulated voice capture. The recording fixture uses synthetic data and does not request a microphone.
- On Android, hold the microphone and slide left to cancel or up to lock. Lifting after lock must leave Send and Discard available. At two minutes the locked recording should release the microphone and wait for a choice. Backgrounding or leaving the room must discard it without sending.
- Test a long conversation on a low-end phone with gesture and three-button navigation. Check rapid Back, reading older messages during arrivals, switching keyboards and pickers, interrupting a thumbnail preview, and repeating with reduced motion. Capture device frame times separately from browser profiling.
- `node tests/composer.browser.cjs` starts a local Vite fixture. Set `PLAYWRIGHT_MODULE` to the absolute path of an installed playwright-core package and `CHROMIUM_PATH` to the Chromium or Edge executable. The fixture uses 6,000 messages and stub send callbacks. It exercises the actual React composer and timeline, with simulated viewport changes and a mock Capacitor Keyboard bridge at 390 px.
- For an Android debug build, run `npm run build`, `npx cap copy android`, then `.\gradlew.bat :app:assembleDebug :app:testDebugUnitTest` from `android`. The JVM test is the starter arithmetic test.

Browser checks passed at 390 × 810, 320 × 620 with reduced motion, 800 × 360 and 1280 × 780. The browser checks also cover returning from sticker search and choosing a recently sent photo from the thumbnail strip. The two portrait scenarios used simulated 345 px and 230 px keyboard heights. The measured input top stayed unchanged across each keyboard-to-panel swap. The separate MongoDB and browser integration suite verified real message sending, attachment transfer, offline reload and queue recovery.

## Physical Android checks still needed

No phone was visible to ADB during verification. On a device, repeat with two keyboard heights, gesture and three-button navigation, light and dark themes, and portrait and landscape orientations.

1. Open a room with the keyboard closed. Type several lines, select text, switch to emoji, search and insert. Confirm the selection and draft survive rapid switches.
2. Switch tabs and repeatedly toggle attachments while the IME is moving. Check for flashes, overlapping surfaces and empty bottom space. Test rotation while the keyboard is visible.
3. Cancel camera and gallery selection. Send a GIF, sticker and short audio clip. Verify picker state, draft and delivery to another account.
4. Exercise system Back with a preview, search, a panel, the keyboard and finally the conversation. Verify the header and reading position stay stable in a long room.
5. Record Android frame timings during the transitions on a lower-end device. Device frame rate and vendor keyboard timing remain unverified.
