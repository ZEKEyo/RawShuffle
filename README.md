# RawShuffle — True Random Playlist Shuffle (YouTube & Spotify)

<p>
  <a href="https://chromewebstore.google.com/detail/kpgjodgagibnijgjbedbfpnmddijijdh">
    <img src="https://img.shields.io/badge/Chrome_Web_Store-Install_(Chrome_/_Brave_/_Vivaldi)-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Install on Chrome Web Store (Chrome, Brave, Vivaldi)" />
  </a>
  <a href="https://microsoftedge.microsoft.com/addons/detail/rawshuffle-%E2%80%94-true-random-/ifnjccbiadefmpkbdlihamcfdpahbhcm">
    <img src="https://img.shields.io/badge/Microsoft_Edge_Add--ons-Install_(Edge_Desktop_/_Android)-0078D7?style=for-the-badge&logo=microsoftedge&logoColor=white" alt="Install on Microsoft Edge Add-ons (Edge Desktop &amp; Android)" />
  </a>
  <!-- Uncomment once Firefox Add-ons review completes:
  <a href="https://addons.mozilla.org/firefox/addon/rawshuffle/">
    <img src="https://img.shields.io/badge/Firefox_Add--ons-Install_for_Firefox-FF7139?style=for-the-badge&logo=firefoxbrowser&logoColor=white" alt="Install on Firefox Add-ons" />
  </a>
  -->
</p>

**RawShuffle** is a free, open-source Chrome, Edge & Firefox extension that replaces YouTube's and Spotify Web's biased playlist shuffle with a **true, unbiased randomizer** that works across your **entire** playlist—even if it has 2,500+ songs.

> **Using the Spotify Desktop App instead of the browser?** Grab our companion Spicetify extension at **[ZEKEyo/RawShuffle-Spicetify](https://github.com/ZEKEyo/RawShuffle-Spicetify)** — includes beginner-friendly guides for **Official Spotify + Spicetify** (Windows/macOS/Linux) and an all-in-one ad-free **LibreSpot** setup for Windows.

## Why RawShuffle?
Built-in shuffles on YouTube and Spotify only index a small window of your playlist or heavily favor songs you recently played or liked. RawShuffle loads **every song** in your playlist (Public, Unlisted, or Private—no API key required), picks a mathematically unbiased random track from `1` to `N`, and jumps straight to it with instant autoplay.

## Supported Browsers & Platforms

### Browsers
| Browser | Status | Notes |
| :--- | :--- | :--- |
| **Google Chrome, Brave, Vivaldi, Opera** | Supported | Install directly from the **[Chrome Web Store](https://chromewebstore.google.com/detail/kpgjodgagibnijgjbedbfpnmddijijdh)** (includes **Vivaldi Android**). Built-in global hotkeys (`Ctrl+Shift+7`–`0`) + optional Windows helper for `Alt+F5`–`F8`. |
| **Microsoft Edge (Desktop & Android)** | Supported | Install directly from **[Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/rawshuffle-%E2%80%94-true-random-/ifnjccbiadefmpkbdlihamcfdpahbhcm)**. Built-in global hotkeys (`Ctrl+Shift+7`–`0`) + optional Windows helper for `Alt+F5`–`F8`. |
| **Mozilla Firefox (Desktop & Android)** | Supported | Auto-pinned to toolbar; full `m.youtube.com` support on **Firefox for Android** (pairs great with uBlock Origin); use optional Windows helper on desktop for unfocused background hotkeys. |
| **Safari (iOS, iPadOS & macOS)** | Supported | Works immediately on iOS Safari via [`userscript/RawShuffle.user.js`](userscript/RawShuffle.user.js) (Userscripts app, with 1-tap Miniplayer PiP), inside LiveContainer (`mobile/ios-app/`), or as an MV3 Safari Web Extension (`dist/safari`). |

### Platforms & Websites
| Platform / Website | Status | Notes |
| :--- | :--- | :--- |
| **YouTube (`youtube.com` & `m.youtube.com`)** | Supported | Full `1..N` playlist indexing on both desktop and mobile web (Public, Unlisted, and Private), instant skipping, PiP miniplayer support, and autoplay. |
| **YouTube Music (`music.youtube.com`)** | Supported | Full `1..N` playlist indexing (Public, Unlisted, Private & Liked Music), movable floating bar with live `#X / Y` counter, native Next/Prev/MediaSession hijacking, and video Miniplayer (PiP). |
| **Spotify Web (`open.spotify.com`)** | Supported | Opt-in inside the popup (requests `open.spotify.com` permission only when turned on). Supports playlists, Liked Songs, albums, Miniplayer, and a movable/hideable bar. |
| **Spotify Desktop App (Spicetify)** | Supported | Available on **Spicetify Marketplace** and **[ZEKEyo/RawShuffle-Spicetify](https://github.com/ZEKEyo/RawShuffle-Spicetify)** (works with Official Spotify + Spicetify, or all-in-one ad-free Windows setup via LibreSpot). |
| **SoundCloud & More** | Planned | Additional streaming platforms will be added based on community demand. |

---

## Features
- **Works on Huge Playlists (2,500+ Songs):** Automatically indexes the entire playlist instead of stopping at the first 50–100 tracks.
- **True Unbiased Randomness:** Picks every other song with an identical mathematical chance (`1 / (N - 1)`) via Web Crypto CSPRNG + rejection sampling, never repeating the same track back-to-back.
- **Instant Playlist Search (`🔍`):** Search every loaded song in memory by title, artist, YouTube channel/uploader, album, or `#trackNumber` (`↑`/`↓`/`Enter`/`Esc`) without triggering site shortcuts while typing.
- **Picture-in-Picture & Miniplayer Support:** Hooks the browser Media Session API and Spotify's floating Document Picture-in-Picture Miniplayer so Next/Previous buttons always follow RawShuffle.
- **Full Manual-Pick History:** Clicking any song manually inserts it into your shuffle history so **Previous** and **Next** step cleanly through both random skips and manual song picks.
- **Movable & Collapsible Floating Bar + Live Play/Pause (`⏮ ⏸ ⏭`):** Every RawShuffle bar includes a live-synced Play/Pause toggle between Previous and Next. Always draggable (`⋮⋮`) and collapsible (`—`) on YouTube Music, Spotify Web, and mobile (plus optional floating mode on desktop YouTube).
- **Auto-Skip Blocking Popups:** Automatically confirms YouTube content warnings (*"I understand and wish to proceed"*) and *"Continue watching?" / "Are you still listening?"* prompts so hands-free playback never stalls.
- **Exclusive Hotkey Platform Toggle:** Switch hotkeys between **YouTube** and **Spotify** inside the popup so having both playlists open at once never skips or pauses the wrong tab.
- **Auto-Disable Native Shuffle & Smart Shuffle (ON by default, optional):** Automatically turns off YouTube's and Spotify's built-in shuffle buttons so they can't hijack your queue.
- **Reduce Session Repeats (OFF by default, optional):** Pure uniform randomness by default, or flip ON to make tracks already heard this session much less likely to repeat.
- **Lava Lamp Randomness (OFF by default, optional):** XOR-mixes extra entropy from Cloudflare's wall of lava lamps into your device's local CSPRNG (with instant offline fallback so skipping never lags).

---

## Spotify Desktop App (Spicetify & Ad-Free Options)
Prefer the **Spotify Desktop app** instead of Spotify Web? Use the dedicated Spicetify extension at **[ZEKEyo/RawShuffle-Spicetify](https://github.com/ZEKEyo/RawShuffle-Spicetify)**—it takes about 2 minutes to set up:

| What you want | Recommended setup |
| :--- | :--- |
| **Official Spotify + RawShuffle (Main / Recommended)** | Install the standard [Spotify Desktop app](https://www.spotify.com/download) + [Spicetify](https://spicetify.app/docs/getting-started) + Marketplace, then install **RawShuffle** from the **Extensions** tab *(change **Sort by** to **Recently Updated** or click **Load more** before searching `RawShuffle`)*. Optional: grab **Adblockify** inside Marketplace. **[Step-by-step guide →](https://github.com/ZEKEyo/RawShuffle-Spicetify#method-1-official-spotify--spicetify-recommended)** |
| **All-in-One Ad-Free Spotify ([SpotX](https://github.com/SpotX-Official/SpotX)) + Marketplace (Windows, no commands)** | Use **[LibreSpot](https://github.com/SysAdminDoc/LibreSpot)** — it bundles SpotX, Spicetify, and Marketplace together out of the box and avoids the missing-Marketplace conflict that happens when SpotX and Spicetify are installed separately. **[Step-by-step guide →](https://github.com/ZEKEyo/RawShuffle-Spicetify#method-2-all-in-one-ad-free-setup-with-librespot-windows)** |
| **Manual / No-Marketplace Install** | Use the 1-click Windows `.bat` installer or copy `rawshuffle.js` straight into your Spicetify `Extensions` folder. **[Step-by-step guide →](https://github.com/ZEKEyo/RawShuffle-Spicetify#method-3-manual-install-advanced--no-marketplace)** |

---

## Mobile & iOS Setup (Safari Userscripts, LiveContainer App & `.dylib` Tweaks)

Everything for mobile lives right inside this repository—and every GitHub Release automatically builds and attaches all **8 platform assets** (`rawshuffle-chrome.zip`, `rawshuffle-firefox.zip`, `rawshuffle-safari-webext.zip`, `rawshuffle-windows-companion.zip`, `RawShuffle.user.js`, `RawShuffle-LiveContainer.ipa`, `RawShuffleSpotify.dylib`, and `RawShuffleYT.dylib`):

| Option | Platform & Target | Setup & Highlights | Free Apple ID / 0 SideStore Slots? |
| :--- | :--- | :--- | :--- |
| **A. Safari Userscript** *(Easiest for iOS Safari)* | iOS Safari (`m.youtube.com`, `music.youtube.com`) | Install the free **[Userscripts](https://apps.apple.com/us/app/userscripts/id1463298887)** App Store extension, save **[`RawShuffle.user.js`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/RawShuffle.user.js)** into its folder, and enable **Userscripts** in *Settings → Apps → Safari → Extensions*. Includes SPA unmuted autoplay, 1-tap Miniplayer (`⧉`), background visibility guard, and compact movable `⏮ ⏸ ⏭` bar. | **Yes** (0 SideStore slots, never expires) |
| **B. LiveContainer Standalone App** | iOS YouTube & YouTube Music inside **[LiveContainer](https://github.com/LiveContainer/LiveContainer)** | Download **`RawShuffle-LiveContainer.ipa`** from [Releases](https://github.com/ZEKEyo/RawShuffle/releases/latest) and import into LiveContainer (`+`). Keeps Google Sign-In in-app (blocks official YouTube/Safari redirects), supports 1-swipe Miniplayer (PiP) + background audio, native YT Music Next/Prev + CarPlay/Lock Screen controls, and uses **0 App Extensions**. See [`mobile/ios-app/`](mobile/ios-app/). | **Yes** (0 extra App IDs) |
| **C. Native iOS `.dylib` Tweaks** *(Zero CydiaSubstrate)* | Native iOS **YouTube** ([YouMod](https://github.com/Tonwalter888/YouMod) / `uYouEnhanced`) & **Spotify** ([EeveeSpotifyReincarnated](https://github.com/SideloadLabs/EeveeSpotifyReincarnated) Unpatched) | Download **`RawShuffleYT.dylib`** and **`RawShuffleSpotify.dylib`** from [Releases](https://github.com/ZEKEyo/RawShuffle/releases/latest), place each in its own folder under `On My iPhone → LiveContainer → Tweaks/`, and assign via **LiveContainer → App Settings → Tweak Folder**. See highlights below & [`mobile/ios-tweaks/`](mobile/ios-tweaks/). | **Yes** (0 extra App IDs) |
| **D. Android Mobile Browsers** | Edge Android, Vivaldi Android, Firefox for Android | Install RawShuffle from **[Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/rawshuffle-%E2%80%94-true-random-/ifnjccbiadefmpkbdlihamcfdpahbhcm)** (Edge), **[Chrome Web Store](https://chromewebstore.google.com/detail/kpgjodgagibnijgjbedbfpnmddijijdh)** (Vivaldi), or Firefox Add-ons (Firefox Android) for full `m.youtube.com` support. | N/A (Android) |

### Native iOS `.dylib` Highlights (`v1.2.13`)
* **`RawShuffleYT.dylib` (YouTube iOS `v21.45.4` / YouMod):**
  * **Order-Preserving Random Jump:** Keeps your playlist in its exact `1..N` order instead of scrambling the Up Next list, jumping directly via YouTube's native `YTWatchFlowController` on Next, Previous, Autoplay, Shuffle tap, or floating-pill quick jump.
  * **Breaks YouTube's 200-Song Cap:** Indexes your entire `2,500+` playlist in the background (authenticated iOS browse for Private playlists & Liked Videos, plus public/unlisted fallback).
  * **Clean `0:00` Starts & Synced Header:** Resets playback cleanly to `0:00` on every jump (zero timestamp carryover) and syncs both the draggable **`✓ #X/N`** pill and YouTube's native Engagement Panel header counter past `#200`.
* **`RawShuffleSpotify.dylib` (Spotify iOS `v9.2.2` / EeveeSpotifyReincarnated Unpatched):**
  * **Hardware CSPRNG Queue & Orbit Hooks:** Shuffles upcoming playlist tracks across both Spotify's UI queue (`SPTPlayerContextPage` / `SPTPlayerQueueImplementation`) and C++ Orbit engine (`ESPContextPlayerClientImpl`) while preserving manually queued songs at the front.
  * **Smart Shuffle Blocker & Floating Pill:** Blocks Spotify's Smart Shuffle recommendations (toggleable anytime from the draggable **`✓ RawShuffle`** pill), with optional **Reduce Session Repeats**.

## Easy Setup: Windows Background Hotkeys (`Alt+F5`, `Alt+F6`, `Alt+F7`)
Want to skip or pause YouTube or Spotify Web while your browser is minimized or while playing a full-screen game?

### Why Does This Need a Separate Download?
Browser extensions live inside a strict security sandbox and cannot listen to your keyboard outside the browser unless the browser allows it:
- **Firefox's limit:** Firefox blocks extensions from listening to *any* keyboard shortcuts when the browser is minimized or unfocused. Without the helper, Firefox shortcuts only work while Firefox is the active window.
- **Chrome's limit:** Chrome (and Edge/Brave) *does* allow extensions to use global shortcuts natively (`Ctrl+Shift+7`–`0`), **but** Google blocks extensions from binding `F1`–`F12` keys (like `Alt+F5`, `Alt+F6`, `Alt+F7`).

### Do I Need to Install the Windows Helper?

| Browser | Built-in Background Hotkeys (No Download) | Need the Windows Helper? |
| :--- | :--- | :--- |
| **Chrome / Edge / Brave / Vivaldi** | **Yes** — `Ctrl+Shift+7` (Prev), `Ctrl+Shift+8` (Pause), `Ctrl+Shift+9` (Next), `Ctrl+Shift+0` (Toggle) work unfocused out of the box (customizable at `chrome://extensions/shortcuts`). | **Optional.** Only install it if you specifically want **`Alt+F5` / `Alt+F6` / `Alt+F7` / `Alt+F8`** (or other `F1`–`F12` keys) in the background. |
| **Firefox** | **No** — `Alt+F5` / `Alt+F6` / `Alt+F7` / `Alt+F8` only work while Firefox is the active window. | **Yes**, if you want shortcuts to work while minimized or in another app/game. |

### 3-Step Install (Takes 30 Seconds)
1. **Download & Unzip** [`rawshuffle-windows-companion.zip`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/rawshuffle-windows-companion.zip) from the [Releases page](https://github.com/ZEKEyo/RawShuffle/releases/latest) (or use the `companion/` folder in this repo).
2. **Double-click `Install-Windows-Hotkeys.bat`** and follow the quick prompt (no Administrator password needed). It automatically registers Chrome, Edge, Brave, and Firefox and installs cleanly into `%LOCALAPPDATA%\RawShuffle-Hotkeys`, so you can safely delete the unzipped Downloads folder afterward.
3. Click the **RawShuffle** icon in your browser and turn **Windows Background Hotkeys** **ON**.

- **Default Shortcuts:** `Alt+F5` (Previous), `Alt+F6` (Play/Pause), `Alt+F7` (Next), `Alt+F8` (Turn RawShuffle On/Off).
- **Customizing Keys:** Click **Edit Keybinds** in the RawShuffle popup (or edit `config.json` in `%LOCALAPPDATA%\RawShuffle-Hotkeys`).

### Security & How the Windows Hotkeys Helper Works
Every file in `companion/` is readable plain text:
- **What `Install-Windows-Hotkeys.bat` does:** Checks for Python 3, writes local Native Messaging JSON manifests, and adds user-level registry keys under `HKCU:\Software\...\NativeMessagingHosts\com.rawshuffle.companion`. **No Administrator privileges** are requested or needed.
- **Not a keylogger:** `rawshuffle_companion.py` uses Windows' native `user32.RegisterHotKey()` API to subscribe *only* to the 4 configured shortcuts. Windows never sends any other keystrokes to the script.
- **Zero internet, zero telemetry, zero dependencies:** Uses only Python's built-in standard library, makes zero network calls, and talks strictly to your browser over local `stdio`.
- **No always-on background service:** Your browser launches the script only while the toggle is ON, and Windows terminates it immediately when you close your browser or turn the toggle OFF.
- **1-click uninstall:** Double-click `Uninstall-Windows-Hotkeys.bat` (inside `%LOCALAPPDATA%\RawShuffle-Hotkeys`) to delete both the `HKCU` registry entries and the entire installed folder.

---

## FAQ
- **"Not trusted by Enhanced Safe Browsing" warning in Chrome?** Google shows this standard notice on newly published Chrome Web Store extensions for users with Chrome's optional *Enhanced protection* enabled until a new developer account builds a few months of history. RawShuffle is 100% open source and runs entirely locally.

## Technical Details (Under the Hood)
- **RNG Engine (`src/rng.js`):** Uses `crypto.getRandomValues()` (OS hardware CSPRNG) with **rejection sampling** to eliminate modulo bias. When **Lava Lamp Randomness** is enabled, pre-fetched Cloudflare LavaRand bytes are XOR-mixed with local CSPRNG output—so external entropy can only add unpredictability and never weaken or slow down local randomness. When **Reduce Session Repeats** is enabled, track weights decay exponentially (`0.25^plays`).
- **Self-Hosted LavaRand Endpoint:** Includes `cloudflare-worker/worker.js` if you want to deploy your own free Cloudflare Worker endpoint.

## Building & Loading Locally
- **Windows (No Node.js needed):** Double-click `Build-Extensions.bat`.
- **Cross-platform (Node.js):** Run `npm run build`.

Then load the generated folders:
- **Chrome / Edge / Brave / Vivaldi:** `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `dist/chrome`.
- **Firefox:** `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `dist/firefox/manifest.json`.
- **Safari (iOS / iPadOS / macOS):** Run the **Build Safari iOS IPA & Xcode Project** workflow under GitHub **Actions** (builds an unsigned `.ipa` for SideStore/LiveContainer plus an Xcode project), or upload `rawshuffle-safari-webext.zip` from Releases directly to **App Store Connect → Safari Web Extension Packager**.
