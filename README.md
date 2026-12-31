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
| **Chrome, Brave, Vivaldi, Opera, Zephium** *(Desktop & Vivaldi Android)* | YouTube, YT Music, Spotify Web *(opt-in)* | **[Chrome Web Store](https://chromewebstore.google.com/detail/kpgjodgagibnijgjbedbfpnmddijijdh)** | Universal keyboard & mouse hotkeys in-tab + built-in global `Ctrl+Shift+7`–`0` + optional Windows helper for global keyboard & mouse combos. |
| **Microsoft Edge** *(Desktop & Android)* | YouTube, YT Music, Spotify Web *(opt-in)* | **[Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/rawshuffle-%E2%80%94-true-random-/ifnjccbiadefmpkbdlihamcfdpahbhcm)** | Universal keyboard & mouse hotkeys in-tab + built-in global `Ctrl+Shift+7`–`0` + optional Windows helper for global keyboard & mouse combos. |
| **Mozilla Firefox** *(Desktop & Android)* | YouTube, YT Music, Spotify Web *(opt-in)* | **[Firefox Add-ons (AMO)](https://addons.mozilla.org/firefox/addon/rawshuffle/)** | Auto-pinned to toolbar; universal keyboard & mouse hotkeys in-tab; pairs great with uBlock Origin on Firefox Android; optional Windows helper for unfocused desktop keyboard & mouse combos. |
| **Android Standalone App** *(Android 8.0+)* | YouTube, YT Music | Download **[`RawShuffle-Android.apk`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/RawShuffle-Android.apk)** *(or track via [Obtainium](https://github.com/ImranR98/Obtainium))* | Direct install, never expires. Background audio, Lock Screen/Bluetooth/Android Auto controls, native PiP, and in-app sign-in. See [`mobile/android-app/`](mobile/android-app/). |
| **iOS Safari Userscript** *(Easiest for iOS)* | YouTube, YT Music | Install **[Userscripts](https://apps.apple.com/us/app/userscripts/id1463298887)** → drop in **[`RawShuffle.user.js`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/RawShuffle.user.js)** | 0 SideStore slots, never expires. SPA unmuted autoplay, sticky Song/Video toggle, 0:00 track start, 1-tap Miniplayer (`⧉`), and compact movable bar. |
| **iOS LiveContainer App** *(0 App Extensions)* | YouTube, YT Music | Download **[`RawShuffle-LiveContainer.ipa`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/RawShuffle-LiveContainer.ipa)** → import into **[LiveContainer](https://github.com/LiveContainer/LiveContainer)**, or add **[`livecontainer.json`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/livecontainer.json)** as a source for easy updates | 0 extra SideStore slots. Keeps sign-in in-app, background audio, PiP, CarPlay/Lock Screen controls, SPA Back/Forward, and swipe-down to minify video. *(For Spotify on iOS, use `RawShuffleSpotify.dylib` below.)* See [`mobile/ios-app/`](mobile/ios-app/). |
| **iOS Native `.dylib` Tweaks** *(Zero CydiaSubstrate)* | Native iOS YouTube ([YouMod](https://github.com/Tonwalter888/YouMod) / `uYouEnhanced`) & Spotify ([EeveeSpotifyReincarnated](https://github.com/SideloadLabs/EeveeSpotifyReincarnated)) | Download **[`RawShuffleYT.dylib`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/RawShuffleYT.dylib)** & **[`RawShuffleSpotify.dylib`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/RawShuffleSpotify.dylib)** | 0 extra SideStore slots. Instant playlist search (`🔍`), order-preserving random jumps past YouTube's 200-song cap (`RawShuffleYT`), and Orbit CSPRNG hooks (`RawShuffleSpotify`). See [`mobile/ios-tweaks/`](mobile/ios-tweaks/). |
| **Spotify Desktop App** *(Windows / macOS / Linux)* | Official Spotify Desktop App | **[ZEKEyo/RawShuffle-Spicetify](https://github.com/ZEKEyo/RawShuffle-Spicetify)** *(also on Spicetify Marketplace)* | 2-minute setup for Official Spotify + Spicetify or all-in-one ad-free Windows LibreSpot. |
| **SoundCloud & More** | *Planned* | — | Additional streaming platforms will be considered based on community demand. |

---

## Key Features
- **Full Playlist Indexing (2,500+ Songs):** Loads Public, Unlisted, Private, and Liked playlists completely—no API key required—instead of looping over the first 50–200 tracks.
- **True Unbiased Randomness:** Uses hardware Web Crypto CSPRNG (`crypto.getRandomValues`) with rejection sampling so every other track has an exact `1 / (N - 1)` probability, never repeating back-to-back.
- **Smooth YouTube Music Experience:** Preserves your explicit **Song / Video** tab preference across skips (gracefully falling back to Song on audio-only tracks and returning to Video on the next video track), enforces clean `0:00` track starts, and avoids full page reloads so Safari autoplay stays unlocked.
- **Instant Playlist Search (`🔍`):** Filter 100% of loaded songs locally by title, artist, channel, album, or `#number` (`↑`/`↓`/`Enter`/`Esc`) without triggering site shortcuts while typing—across desktop browsers, mobile apps, and iOS `.dylib` tweaks.
- **Windows Taskbar Now-Playing Widget:** Optional, clean Windows 11-styled taskbar pill (dark/light adaptive, draggable, Normal & Compact modes) via the Windows Companion showing track name, live elapsed/total time, progress bar, and 1-click **Search, Previous, Play/Pause, Next, Refresh, and Settings** controls. Automatically hides when viewing the exact playing browser tab, Spotify Desktop window, or fullscreen apps/games—works across Chrome, Edge, Brave, Vivaldi, Opera, Firefox, and Spotify Desktop (`RawShuffle-Spicetify`).
- **Desktop Discord Rich Presence (YouTube & YouTube Music):** Optional local Discord IPC integration via the Windows Companion showing **Listening to YouTube / YouTube Music** with live progress bar, corroborated artist/title parsing, a subtle `via RawShuffle` corner icon, a live-updating (25s) **Listen Along** button, strict **Music Only Mode** (hides podcasts, gaming clips & non-music videos even inside playlists), and **Games Take Priority** (plus optional BetterDiscord & Vencord plugins for simultaneous game + music cards).
- **Universal Keyboard & Mouse Hotkeys:** Click **Edit Keybinds** in the popup to record almost any combination of keyboard keys and mouse buttons (`Alt+Mouse4`, `Ctrl+Mouse5`, `MiddleClick`, `Mouse4+Mouse5`, `Numpad+`, `F1`–`F24`, single keys, or in-tab wheel chords), with an exclusive YouTube/Spotify target switch and an optional zero-hook Windows helper for unfocused/in-game use.
- **Movable & Collapsible Bar + Live Controls (`⏮ ⏸ ⏭`):** Draggable (`⋮⋮`) and collapsible (`—`) floating bar on YouTube Music, Spotify Web, and mobile (optional floating mode on desktop YouTube), plus full Media Session & PiP Miniplayer support.
- **Manual-Pick History:** Clicking any track manually inserts it into shuffle history so **Previous** and **Next** step cleanly through both random skips and manual picks.
- **Auto-Disable Native Shuffle & Blocking Popups:** Automatically disables native YouTube Shuffle and Spotify Smart Shuffle, and auto-confirms *"I understand and wish to proceed"* / *"Continue watching?"* prompts.
- **Optional Modes:** Toggle **Reduce Session Repeats** (`0.25^plays` decay) or **Lava Lamp Randomness** (XOR-mixes Cloudflare LavaRand bytes from `csprng.xyz` with instant offline fallback).
- **100% Local & Privacy-First:** Zero analytics, zero telemetry, zero ads, and zero data collection. Read the **[Privacy Policy](https://zekeyo.github.io/RawShuffle/privacy.html)**.

---

## Windows Companion: 1 Installer, 3 Independent Toggles
Installing [`rawshuffle-windows-companion.zip`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/rawshuffle-windows-companion.zip) once (no Administrator password required) unlocks **three modular Windows desktop features** across **Chrome, Edge, Brave, Vivaldi, Opera, Zephium, Firefox, and Spotify Desktop**:

1. **Windows Background Hotkeys** — global keyboard & mouse button combos (`Alt+F5`–`F8`, `Alt+Mouse4`, `MiddleClick`, etc.) while minimized or gaming.
2. **Windows Taskbar Now-Playing Widget** — clean, dark/light-adaptive Windows 11 taskbar pill with track name, live elapsed/total time, Search, Prev/Play/Next, Refresh, Settings, Compact Mode, and exact active-tab auto-hide.
3. **Discord Rich Presence** — local *Listening to YouTube / YouTube Music* card with Music Only Mode, Games Take Priority, and live Listen Along button.

Each of the three features has its own **independent ON/OFF toggle** inside the RawShuffle browser popup (all OFF by default). Leaving any portion OFF keeps it completely dormant, and turning all three OFF closes the helper immediately.

### 3-Step Companion Setup (No Admin Required)
1. **Download & Unzip** [`rawshuffle-windows-companion.zip`](https://github.com/ZEKEyo/RawShuffle/releases/latest/download/rawshuffle-windows-companion.zip) from [Releases](https://github.com/ZEKEyo/RawShuffle/releases/latest) (or use the [`companion/`](companion/) folder).
2. **Double-click `Install-Windows-Hotkeys.bat`** — installs cleanly to `%LOCALAPPDATA%\RawShuffle-Hotkeys` and registers Chrome, Edge, Brave, Vivaldi, Opera, Chromium, and Firefox under `HKCU` (zero admin rights needed).
3. Open the **RawShuffle** popup and turn ON whichever toggles you want: **Windows Background Hotkeys**, **Show Now-Playing Widget on Taskbar**, and/or **Show YouTube & YT Music on Discord**.

---

## Universal Keyboard & Mouse Hotkeys (`Alt+F5`–`F8`, `Alt+Mouse4`, `MiddleClick`, etc.)
Want to skip or pause YouTube or Spotify Web while your browser is minimized or while playing a full-screen game?

| Browser | Without Windows Helper | Need the Windows Helper? |
| :--- | :--- | :--- |
| **Chrome / Edge / Brave / Vivaldi / Opera** | Custom keyboard & mouse combos work inside media tabs, plus `Ctrl+Shift+7`–`0` work unfocused out of the box. | **Optional.** Install it if you want mouse buttons, keyboard+mouse chords (`Alt+Mouse4`, `MiddleClick`, `Mouse4+Mouse5`), `Alt+F5`–`F8`, Numpad, or single keys globally while minimized or gaming. |
| **Firefox** | Custom keyboard & mouse combos work inside media tabs (and standard shortcuts work while Firefox is active). | **Yes**, if you want keyboard or mouse hotkeys to work while Firefox is minimized or unfocused. |

Click **Edit Keybinds** in the popup to record any keyboard + mouse combo—changes sync live with no restart.

---

## Windows Taskbar Now-Playing Widget
Turn on **Show Now-Playing Widget on Taskbar** in the RawShuffle popup for a clean, non-distracting Windows 11-styled taskbar pill matching Windows Dark/Light mode:
- **Track Info & Controls:** Displays track title, live elapsed/total timer (`1:24 / 3:45`), razor-thin progress bar, and 1-click **Search (`⌕`), Previous (`⏮`), Play/Pause (`⏸`/`▶`), Next (`⏭`), Refresh (`↻`), and Settings (`⚙`)** buttons. Click the title to jump right back to the playing tab or Spotify window, or drag horizontally to place it anywhere along the taskbar.
- **Exact Active-Tab & Fullscreen Auto-Hide:** Automatically hides when you are looking at the exact browser tab playing audio, when Spotify Desktop is focused, or during fullscreen games/videos.
- **Compact Mode & Synced Turn-Off:** Toggle **Compact Mode** (in the popup or the widget's `⚙` menu) for a ~37% narrower pill on crowded taskbars, or click **Turn Off Taskbar Widget** inside `⚙` to disable it in sync with RawShuffle settings.
- **Works Across All Supported Browsers & Spotify Desktop:** Supports Chrome, Edge, Brave, Vivaldi, Opera, Zephium, Firefox (YouTube, YT Music, Spotify Web) and **Spotify Desktop** (`RawShuffle-Spicetify`) via localhost-only `127.0.0.1:41937`. Using Spotify Desktop without a browser open? Run `Start-Taskbar-Widget.bat` inside `%LOCALAPPDATA%\RawShuffle-Hotkeys`.
- **Zephium Browser (Windows):** Install RawShuffle from the Chrome Web Store inside Zephium. The companion recognizes Zephium's window (`zephium-desktop.exe`), so the widget hides while you look at the playing tab, just like in other browsers. Updating from an older companion? Run `Install-Windows-Hotkeys.bat` again.

### Companion Security Summary
Every file in [`companion/`](companion/) is readable plain text using only Python 3's standard library:
- **Not a keylogger, zero game latency & zero `explorer.exe` injection:** Uses `user32.RegisterHotKey()` for standard keyboard combos and targeted `GetAsyncKeyState()` checks *only* for your 4 configured mouse/chord bindings—zero low-level OS hooks (`WH_KEYBOARD_LL`/`WH_MOUSE_LL`).
- **Zero internet, isolated Python (`-I`), & strict input validation:** Runs in Python isolated mode (`-I`), communicates strictly over local `stdio`, Discord IPC (`\\.\pipe\discord-ipc-*`), and loopback-only `127.0.0.1:41937` (with strict Origin checks when the Taskbar Widget is enabled), strictly validates YouTube video IDs and thumbnail hosts, and exits immediately when your browser closes or all three toggles are OFF.
- **1-click uninstall:** Double-click `Uninstall-Windows-Hotkeys.bat` inside `%LOCALAPPDATA%\RawShuffle-Hotkeys`.

---

## Discord Rich Presence (YouTube & YouTube Music)
Show **Listening to YouTube** or **Listening to YouTube Music** on your Discord desktop profile with zero Discord account login—runs 100% locally over Discord's official IPC pipe (`\\.\pipe\discord-ipc-*`) using the same Windows Companion. *(Spotify is untouched so Discord's native Spotify integration continues working normally.)*

- **Strict Music Only Mode (ON by default):** Automatically hides podcasts, gaming clips/montages, reactions, reviews, tutorials, vlogs, and YouTube Shorts—even if you are shuffling a playlist or the video has copyrighted background music.
- **Live "Listen Along" Button:** Refreshes every 25 seconds while playing so friends clicking **Listen Along** on desktop or iOS jump straight to your current playback position.
- **Smart Artist & Title Resolution:** Cross-checks YouTube Content ID attribution, YouTube Music metadata, Official Artist/Topic channels, and description credits (deduplicating repeated credits without altering band names like *Simon & Garfunkel* or *Lil Nas X*), and cleanly falls back to `YouTube` on ambiguous fan uploads.
- **Games Take Priority (ON by default):** Automatically pauses YouTube presence while any game is running (read-only Windows APIs, zero `OpenProcess` calls), and restores it when you exit.

### Bonus: Simultaneous Game + YouTube RPC (BetterDiscord or Vencord)
Want Discord to behave like Spotify's native integration—keeping **🎮 Playing VALORANT** (or any game) pinned on your mini status bar while **both** your game and your live **Listening to YouTube** card (with live 25s **Listen Along** updates) appear on your full profile?

- **Easiest (30-second drag & drop — BetterDiscord):** Drop [`ActivityPriority.plugin.js`](vencord-plugin/betterdiscord/ActivityPriority.plugin.js) into BetterDiscord's Plugins folder and toggle it ON (zero compiling required).
- **Vencord / Equicord users:** Because Vencord's standard installer intentionally blocks custom `userplugins`, installing [`activityPriority/index.ts`](vencord-plugin/activityPriority/index.ts) requires a local source build—automated via [`Install-Vencord-ActivityPriority.ps1`](vencord-plugin/Install-Vencord-ActivityPriority.ps1) (supports both Vencord & Equicord).
- Full beginner-friendly instructions for both clients are in **[`vencord-plugin/README.md`](vencord-plugin/README.md)**. Once enabled, turn **Games Take Priority** **OFF** in the RawShuffle popup while leaving **Show YouTube & YT Music on Discord** **ON**.

*(On vanilla Discord without either plugin, keep **Games Take Priority** **ON**—turning it off without the plugin causes Discord's status bar to alternate between your game and YouTube whenever a song changes or refreshes.)*

---

## Building Locally
- **Cross-platform (Node.js):** `npm run build` (outputs `dist/chrome`, `dist/firefox`, and `dist/safari`).
- **Windows (No Node.js):** Double-click `Build-Extensions.bat`.
- **All-Platform CI Release:** Tag `vX.Y.Z` or manually run **Actions → Build & Release RawShuffle (All Platforms)** to build browser zips, `RawShuffle.user.js`, `RawShuffle-Android.apk`, `RawShuffle-LiveContainer.ipa`, and both iOS `.dylib` tweaks.

## Transparency & AI-Assisted Development
In the spirit of full transparency, **RawShuffle is a vibecoded, AI-assisted open-source project built with Google Gemini 4 Neon.**

Rather than asking for blind trust, the project is structured so anyone can verify what it does in minutes:
- **100% open-source & readable:** All extension code, userscripts, mobile apps, and the dependency-free Windows Python helper are plain text with zero obfuscation or minification.
- **Reproducible CI builds:** Every release asset (`.zip`, `.apk`, `.ipa`, `.dylib`) is compiled directly from this repository via [`.github/workflows/release.yml`](.github/workflows/release.yml).
- **Privacy & security by design:** Zero telemetry, zero analytics, zero remote code execution, strictly scoped host permissions (no `https://*/*`), and isolated-mode (`python -I`) local execution for the optional companion.

Bug reports, code reviews, security audits, and pull requests are always welcome.

## FAQ
- **"Not trusted by Enhanced Safe Browsing" in Chrome?** Google displays this standard banner on newly published Chrome Web Store extensions for users with Chrome's *Enhanced protection* enabled until a developer account builds a few months of history. RawShuffle is 100% open source and runs entirely locally.
- **Is this AI-generated / vibecoded?** Yes — RawShuffle is built with **Google Gemini 4 Neon** and tested heavily on real playlists across desktop browsers, Android, iOS, and Discord. Every line of source code is public and built transparently through GitHub Actions so you can inspect or audit anything before installing.
