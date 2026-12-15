# Privacy Policy — RawShuffle

**Effective Date:** December 15, 2026  
**Product:** RawShuffle — True Random Playlist Shuffle (Chrome Web Store ID: `kpgjodgagibnijgjbedbfpnmddijijdh`, Microsoft Edge Add-ons ID: `ifnjccbiadefmpkbdlihamcfdpahbhcm`, Mozilla Firefox Add-ons, and companion extensions)  
**Developer:** Ezekiel Motz (`ZEKEyo`)

## 1. Summary
**RawShuffle does not collect, sell, rent, share, or transmit any personal or sensitive user data to the developer or any third party.** All playlist indexing, true-random shuffling, instant playlist search, and session history features run 100% locally inside your browser.

---

## 2. Information Accessed & How It Is Used

### Local Settings & Session Data
RawShuffle uses your browser's built-in `storage` API and page `sessionStorage` solely to store:
- Your extension preferences (RawShuffle ON/OFF state, Auto-Disable Native Shuffle, Reduce Session Repeats, optional Lava Lamp Randomness toggle, optional Spotify Web toggle, floating bar position, hotkey configuration, and optional Windows Companion toggles for Hotkeys, Taskbar Widget, and Discord Rich Presence).
- Temporary, session-only playlist indexes, play counts, and shuffle history so that **Previous**, **Next**, and **Instant Playlist Search** work smoothly while you listen.

This data stays exclusively on your device and is never sent to any external server.

### Website Content (YouTube, YouTube Music & Optional Spotify Web)
When you open a playlist on `youtube.com`, `m.youtube.com`, `music.youtube.com`—or on `open.spotify.com` if you explicitly opt in and grant permission—RawShuffle reads playlist track metadata (track/video IDs, titles, artists/channels, and albums) in your browser strictly to:
1. Index the full playlist locally so every track has an equal chance of being selected.
2. Power the local **Instant Playlist Search** overlay.
3. Control track transitions, autoplay, and native shuffle toggles.

RawShuffle uses your browser's own active session solely to fetch additional pages of the playlist you already have open. Playlist titles, track lists, and listening history are never transmitted to the developer or any third-party analytics service.

---

## 3. Permissions Used
- **`storage`:** Saves your local settings on your device.
- **`tabs`:** Identifies open YouTube, YouTube Music, or Spotify Web tabs so the popup and custom keyboard/mouse hotkeys control the active media tab.
- **`scripting`:** Dynamically registers optional Spotify Web scripts on `open.spotify.com` only after you explicitly turn on **Spotify Web** and grant site permission.
- **`nativeMessaging` (Optional):** Requested only if you enable one or more of the three independent Windows Companion toggles (**Windows Background Hotkeys**, **Windows Taskbar Widget**, and/or **Discord Rich Presence**). The helper uses zero low-level OS input hooks (`RegisterHotKey` + targeted `GetAsyncKeyState` strictly for your 4 configured bindings) and zero `explorer.exe` injection, and communicates exclusively on your local PC via a `stdio` pipe, local Discord IPC (`\\.\pipe\discord-ipc-*` if Discord Rich Presence is enabled), and a loopback-only `127.0.0.1:41937` bridge (with strict Origin validation if the Taskbar Widget is enabled for multi-browser / Spotify Desktop sync)—with zero external internet access and zero Discord account login. When Discord Rich Presence is enabled on regular `youtube.com`, the browser extension may perform anonymous, cookie-free (`credentials: "omit"`) lookups against `www.youtube.com` and `music.youtube.com` solely to verify whether a video is music and confirm accurate artist/title credits.
- **Host Permissions (`youtube.com`, `m.youtube.com`, `music.youtube.com`, `csprng.xyz`, and optional `open.spotify.com` — never wildcard `https://*/*`):** Restricted strictly to the streaming websites you use with RawShuffle and the optional entropy endpoint described below.

---

## 4. Optional Third-Party Entropy Service (`csprng.xyz`)
By default, RawShuffle uses only your device's built-in hardware cryptographic random number generator (`crypto.getRandomValues()`).

If you manually turn on **Lava Lamp Randomness**, RawShuffle makes anonymous HTTPS `GET` requests to `https://csprng.xyz/v1/api` solely to retrieve raw random bytes to XOR-mix with your local CSPRNG. **No cookies, user identifiers, playlist data, or browsing history are included in these requests.** If you are offline or disable this toggle, no requests are made.

---

## 5. Data Sharing, Analytics & Advertising
- **No Analytics or Telemetry:** RawShuffle contains no Google Analytics, crash reporters, ad networks, or tracking pixels.
- **No Remote Code:** RawShuffle does not download or execute remote JavaScript code.
- **No Sale or Transfer of Data:** Because RawShuffle does not collect personal or sensitive user data, no user data is ever sold, shared, or transferred to third parties.

---

## 6. Chrome Web Store Limited Use Compliance
RawShuffle's use of information received from browser APIs adheres strictly to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the **Limited Use** requirements.

---

## 7. Data Deletion
You can clear all locally stored RawShuffle preferences at any time by clearing extension storage or uninstalling RawShuffle from your browser.

---

## 8. Changes to This Privacy Policy
If this policy is updated in a future release, the updated text and effective date will be posted on this page.

---

## 9. Contact
If you have any questions about this Privacy Policy or RawShuffle's privacy practices, please open an issue at:  
**https://github.com/ZEKEyo/RawShuffle/issues**
