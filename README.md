# RawShuffle — True Random Playlist Shuffle

<p>
  <a href="https://chromewebstore.google.com/detail/kpgjodgagibnijgjbedbfpnmddijijdh">
    <img src="https://img.shields.io/badge/Chrome_Web_Store-Install_(Chrome_/_Brave_/_Vivaldi)-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Install on Chrome Web Store (Chrome, Brave, Vivaldi)" />
  </a>
  <a href="https://microsoftedge.microsoft.com/addons/detail/rawshuffle-%E2%80%94-true-random-/ifnjccbiadefmpkbdlihamcfdpahbhcm">
    <img src="https://img.shields.io/badge/Microsoft_Edge_Add--ons-Install_(Edge_Desktop_/_Android)-0078D7?style=for-the-badge&logo=microsoftedge&logoColor=white" alt="Install on Microsoft Edge Add-ons (Edge Desktop &amp; Android)" />
  </a>
  <a href="https://addons.mozilla.org/firefox/addon/rawshuffle/">
    <img src="https://img.shields.io/badge/Firefox_Add--ons-Install_(Desktop_/_Android)-FF7139?style=for-the-badge&logo=firefoxbrowser&logoColor=white" alt="Install on Firefox Add-ons (Desktop &amp; Android)" />
  </a>
  <a href="https://zekeyo.github.io/RawShuffle/">
    <img src="https://img.shields.io/badge/Website-Landing_Page_%26_Privacy-10B981?style=for-the-badge&logo=githubpages&logoColor=white" alt="RawShuffle Landing Page &amp; Privacy Policy" />
  </a>
</p>

**RawShuffle** is a free, open-source playlist shuffler for **YouTube**, **YouTube Music**, and **Spotify** that replaces biased built-in shuffles with a **mathematically unbiased CSPRNG randomizer** across your **entire** playlist—even with **2,500+ songs**.

> **Using the Spotify Desktop App instead of the browser?** Grab the companion Spicetify extension at **[ZEKEyo/RawShuffle-Spicetify](https://github.com/ZEKEyo/RawShuffle-Spicetify)** (supports Official Spotify + Spicetify on Windows/macOS/Linux, or an all-in-one ad-free Windows setup via LibreSpot).

---

## Install & Platform Matrix

Every GitHub Release automatically builds and attaches all **9 platform assets** via GitHub Actions.

| Platform | Supported Services | How to Install | Highlights |
| :--- | :--- | :--- | :--- |
| **Chrome, Brave, Vivaldi, Opera** *(Desktop & Vivaldi Android)* | YouTube, YT Music, Spotify Web *(opt-in)* | **[Chrome Web Store](https://chromewebstore.google.com/detail/kpgjodgagibnijgjbedbfpnmddijijdh)** | Universal keyboard & mouse hotkeys in-tab + built-in global `Ctrl+Shift+7`–`0` + optional Windows helper for global keyboard & mouse combos. |
| **Microsoft Edge** *(Desktop & Android)* | YouTube, YT Music, Spotify Web *(opt-in)* | **[Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/rawshuffle-%E2%80%94-true-random-/ifnjccbiadefmpkbdlihamcfdpahbhcm)** | Universal keyboard & mouse hotkeys in-tab + built-in global `Ctrl+Shift+7`–`0` + optional Windows helper for global keyboard & mouse combos. |
| **Mozilla Firefox** *(Desktop & Android)* | YouTube, YT Music, Spotify Web *(opt-in)* | **[Firefox Add-ons (AMO)](https://addons.mozilla.org/firefox/addon/rawshuffle/)** | Auto-pinned to toolbar; universal keyboard & mouse hotkeys in-tab; pairs great with uBlock Origin on Firefox Android; optional Windows helper for unfocused desktop keyboard & mouse combos. |
| **Android Standalone App** *(Android 8.0+)* | YouTube, YT Music, Spotify Web *(Widevine DRM)* | Download **[`RawShuffle-Android.apk`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/RawShuffle-Android.apk)** *(or track via [Obtainium](https://github.com/ImranR98/Obtainium))* | Direct install, never expires. Background audio, Lock Screen/Bluetooth/Android Auto controls, native PiP, and in-app sign-in. See [`mobile/android-app/`](mobile/android-app/). |
| **iOS Safari Userscript** *(Easiest for iOS)* | YouTube, YT Music, Spotify Web | Install **[Userscripts](https://apps.apple.com/us/app/userscripts/id1463298887)** → drop in **[`RawShuffle.user.js`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/RawShuffle.user.js)** | 0 SideStore slots, never expires. SPA unmuted autoplay, sticky Song/Video toggle, 0:00 track start, 1-tap Miniplayer (`⧉`), and compact movable bar. |
| **iOS LiveContainer App** *(0 App Extensions)* | YouTube, YT Music, Spotify *(Connect)* | Download **[`RawShuffle-LiveContainer.ipa`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/RawShuffle-LiveContainer.ipa)** → import into **[LiveContainer](https://github.com/LiveContainer/LiveContainer)** | 0 extra SideStore slots. Keeps sign-in in-app, background audio, PiP, and CarPlay/Lock Screen controls. *(Note: iOS `WKWebView` lacks Widevine DRM, so the Spotify tab works for full indexing, search & Spotify Connect.)* See [`mobile/ios-app/`](mobile/ios-app/). |
| **iOS Native `.dylib` Tweaks** *(Zero CydiaSubstrate)* | Native iOS YouTube ([YouMod](https://github.com/Tonwalter888/YouMod) / `uYouEnhanced`) & Spotify ([EeveeSpotifyReincarnated](https://github.com/SideloadLabs/EeveeSpotifyReincarnated)) | Download **[`RawShuffleYT.dylib`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/RawShuffleYT.dylib)** & **[`RawShuffleSpotify.dylib`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/RawShuffleSpotify.dylib)** | 0 extra SideStore slots. Order-preserving random jumps past YouTube's 200-song cap (`RawShuffleYT`) and Orbit CSPRNG hooks (`RawShuffleSpotify`). See [`mobile/ios-tweaks/`](mobile/ios-tweaks/). |
| **Spotify Desktop App** *(Windows / macOS / Linux)* | Official Spotify Desktop App | **[ZEKEyo/RawShuffle-Spicetify](https://github.com/ZEKEyo/RawShuffle-Spicetify)** *(also on Spicetify Marketplace)* | 2-minute setup for Official Spotify + Spicetify or all-in-one ad-free Windows LibreSpot. |
| **SoundCloud & More** | *Planned* | — | Additional streaming platforms will be considered based on community demand. |

---

## Key Features
- **Full Playlist Indexing (2,500+ Songs):** Loads Public, Unlisted, Private, and Liked playlists completely—no API key required—instead of looping over the first 50–200 tracks.
- **True Unbiased Randomness:** Uses hardware Web Crypto CSPRNG (`crypto.getRandomValues`) with rejection sampling so every other track has an exact `1 / (N - 1)` probability, never repeating back-to-back.
- **Smooth YouTube Music Experience:** Preserves your explicit **Song / Video** tab preference across skips (gracefully falling back to Song on audio-only tracks and returning to Video on the next video track), enforces clean `0:00` track starts, and avoids full page reloads so Safari autoplay stays unlocked.
- **Instant Playlist Search (`🔍`):** Filter 100% of loaded songs locally by title, artist, channel, album, or `#number` (`↑`/`↓`/`Enter`/`Esc`) without triggering site shortcuts while typing.
- **Universal Keyboard & Mouse Hotkeys:** Click **Edit Keybinds** in the popup to record almost any combination of keyboard keys and mouse buttons (`Alt+Mouse4`, `Ctrl+Mouse5`, `MiddleClick`, `Mouse4+Mouse5`, `Numpad+`, `F1`–`F24`, single keys, or in-tab wheel chords), with an exclusive YouTube/Spotify target switch and an optional zero-hook Windows helper for unfocused/in-game use.
- **Movable & Collapsible Bar + Live Controls (`⏮ ⏸ ⏭`):** Draggable (`⋮⋮`) and collapsible (`—`) floating bar on YouTube Music, Spotify Web, and mobile (optional floating mode on desktop YouTube), plus full Media Session & PiP Miniplayer support.
- **Manual-Pick History:** Clicking any track manually inserts it into shuffle history so **Previous** and **Next** step cleanly through both random skips and manual picks.
- **Auto-Disable Native Shuffle & Blocking Popups:** Automatically disables native YouTube Shuffle and Spotify Smart Shuffle, and auto-confirms *"I understand and wish to proceed"* / *"Continue watching?"* prompts.
- **Optional Modes:** Toggle **Reduce Session Repeats** (`0.25^plays` decay) or **Lava Lamp Randomness** (XOR-mixes Cloudflare LavaRand bytes from `csprng.xyz` with instant offline fallback).
- **100% Local & Privacy-First:** Zero analytics, zero telemetry, zero ads, and zero data collection. Read the **[Privacy Policy](https://zekeyo.github.io/RawShuffle/privacy.html)**.

---

## Universal Keyboard & Mouse Hotkeys (`Alt+F5`–`F8`, `Alt+Mouse4`, `MiddleClick`, etc.)
Want to skip or pause YouTube or Spotify Web while your browser is minimized or while playing a full-screen game?

| Browser | Without Windows Helper | Need the Windows Helper? |
| :--- | :--- | :--- |
| **Chrome / Edge / Brave / Vivaldi** | Custom keyboard & mouse combos work inside media tabs, plus `Ctrl+Shift+7`–`0` work unfocused out of the box. | **Optional.** Install it if you want mouse buttons, keyboard+mouse chords (`Alt+Mouse4`, `MiddleClick`, `Mouse4+Mouse5`), `Alt+F5`–`F8`, Numpad, or single keys globally while minimized or gaming. |
| **Firefox** | Custom keyboard & mouse combos work inside media tabs (and standard shortcuts work while Firefox is active). | **Yes**, if you want keyboard or mouse hotkeys to work while Firefox is minimized or unfocused. |

### 3-Step Setup (No Admin Required)
1. **Download & Unzip** [`rawshuffle-windows-companion.zip`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/rawshuffle-windows-companion.zip) from [Releases](https://github.com/ZEKEyo/RawShuffle/releases/latest) (or use the `companion/` folder).
2. **Double-click `Install-Windows-Hotkeys.bat`** — installs cleanly to `%LOCALAPPDATA%\RawShuffle-Hotkeys` and registers Chrome, Edge, Brave, and Firefox under `HKCU` (zero admin rights needed).
3. Open the **RawShuffle** popup, flip **Windows Background Hotkeys** **ON**, and click **Edit Keybinds** to record any keyboard + mouse combo (syncs live with no restart).

### Security Summary
Every file in [`companion/`](companion/) is readable plain text using only Python 3's standard library:
- **Not a keylogger & zero game latency:** Uses `user32.RegisterHotKey()` for standard keyboard combos and targeted `GetAsyncKeyState()` checks *only* for your 4 configured mouse/chord bindings—zero low-level OS hooks (`WH_KEYBOARD_LL`/`WH_MOUSE_LL`).
- **Zero internet / zero background daemon:** Communicates strictly over local `stdio` and exits immediately when your browser closes or the toggle is turned OFF.
- **1-click uninstall:** Double-click `Uninstall-Windows-Hotkeys.bat` inside `%LOCALAPPDATA%\RawShuffle-Hotkeys`.

---

## Building Locally
- **Cross-platform (Node.js):** `npm run build` (outputs `dist/chrome`, `dist/firefox`, and `dist/safari`).
- **Windows (No Node.js):** Double-click `Build-Extensions.bat`.
- **All-Platform CI Release:** Tag `vX.Y.Z` or manually run **Actions → Build & Release RawShuffle (All Platforms)** to build browser zips, `RawShuffle.user.js`, `RawShuffle-Android.apk`, `RawShuffle-LiveContainer.ipa`, and both iOS `.dylib` tweaks.

## FAQ
- **"Not trusted by Enhanced Safe Browsing" in Chrome?** Google displays this standard banner on newly published Chrome Web Store extensions for users with Chrome's *Enhanced protection* enabled until a developer account builds a few months of history. RawShuffle is 100% open source and runs entirely locally.
