# RawShuffle — True Random YouTube Playlist Shuffle

**RawShuffle** is a free, open-source Chrome & Firefox extension that replaces YouTube's biased playlist shuffle with a **true, unbiased randomizer** that works across your **entire** playlist—even if it has 2,500+ songs.

## Why RawShuffle?
YouTube's default shuffle only loads the first 50–100 videos and heavily favors songs you recently played or liked. RawShuffle reads **every song** in your playlist (Public, Unlisted, or Private—no API key required), picks a completely unbiased random number from `1` to `N`, and jumps straight to that song with instant autoplay.

## Supported Browsers & Websites

### Browsers
| Browser | Status | Notes |
| :--- | :--- | :--- |
| **Google Chrome** | Supported | Built-in background hotkeys (`Alt+Shift+Arrows`) + optional Windows helper for `Alt+F5`–`F7`. |
| **Mozilla Firefox** | Supported | Auto-pinned to toolbar; use optional Windows helper for unfocused background hotkeys. |
| **Microsoft Edge, Brave, Opera, Vivaldi** | Supported | Uses the Chrome package (`dist/chrome` / Chrome Web Store). |
| **Safari / Other Browsers** | Planned | On the roadmap for future releases. |

### Websites
| Website | Status | Notes |
| :--- | :--- | :--- |
| **YouTube (`youtube.com`)** | Supported | Full `1..N` playlist indexing (Public, Unlisted, and Private), instant SPA skipping, and autoplay. |
| **YouTube Music (`music.youtube.com`)** | Supported | Core true-random shuffling and hotkey controls. |
| **Spotify Web Player** | Planned | On the roadmap for future releases. |
| **SoundCloud** | Planned | On the roadmap for future releases. |
| **More Streaming Platforms** | Planned | Additional sites will be added based on community demand. |

---

## Features
- **Works on Huge Playlists (2,500+ Songs):** Automatically loads the full playlist instead of stopping at the first 100 tracks.
- **True Unbiased Randomness:** Picks every other song with an identical mathematical chance (`1 / (N - 1)`), with zero modulo bias and never repeating the same song back-to-back.
- **Clear Active Indicator:** Shows **`✓ RawShuffle is Active · #Track / Total`** right inside YouTube's playlist header and lights up the green **`ON`** toolbar icon.
- **Auto-Disable YouTube Shuffle (ON by default, optional):** Automatically turns off YouTube's built-in shuffle button so YouTube can't hijack your queue.
- **Reduce Session Repeats (OFF by default, optional):** Pure uniform randomness by default, or flip this switch ON to make songs you already heard this session much less likely to repeat.
- **Lava Lamp Randomness (OFF by default, optional):** Mixes extra entropy from Cloudflare's famous wall of lava lamps into your device's local random generator (with instant offline fallback so skipping never lags).
- **Instant Skipping & Autoplay:** Uses YouTube's built-in in-page navigation so skipping is fast and keeps Firefox's autoplay working smoothly.

---

## Easy Setup: Windows Background Hotkeys (`Alt+F5`, `Alt+F6`, `Alt+F7`)
Want to skip or pause YouTube while your browser is minimized or while playing a full-screen game?

### Why Does This Need a Separate Download?
Browser extensions live inside a strict security sandbox and cannot listen to your keyboard outside the browser unless the browser allows it:
- **Firefox's limit:** Firefox blocks extensions from listening to *any* keyboard shortcuts when the browser is minimized or unfocused. Without the helper, Firefox shortcuts only work while you are actively clicked inside the Firefox window.
- **Chrome's limit:** Chrome (and Edge/Brave) *does* allow extensions to use background shortcuts natively, **but** Google blocks extensions from binding `F1`–`F12` keys (like `Alt+F5`, `Alt+F6`, `Alt+F7`).

### Do I Need to Install the Windows Helper?

| Browser | Built-in Background Hotkeys (No Download) | Need the Windows Helper? |
| :--- | :--- | :--- |
| **Chrome / Edge / Brave** | **Yes** — `Alt+Shift+Left` (Prev), `Alt+Shift+Down` (Pause), `Alt+Shift+Right` (Next) work unfocused out of the box. | **Optional.** Only install it if you specifically want **`Alt+F5` / `Alt+F6` / `Alt+F7`** (or other `F1`–`F12` keys) to work in the background. |
| **Firefox** | **No** — `Alt+F5` / `Alt+F6` / `Alt+F7` only work while Firefox is the active window. | **Yes**, if you want shortcuts to work while minimized or in another app/game. |

### 3-Step Install (Takes 30 Seconds)
1. **Download & Unzip** `rawshuffle-windows-companion.zip` from the Releases page (or use the `companion/` folder in this repo).
2. **Double-click `Install-Windows-Hotkeys.bat`** and follow the quick prompt (no Administrator password needed). It automatically installs cleanly into `%LOCALAPPDATA%\RawShuffle-Hotkeys`, so you can safely delete the unzipped Downloads folder afterward.
3. Click the **RawShuffle** icon in Chrome or Firefox and turn **Windows Background Hotkeys** **ON**.

- **Default Shortcuts:** `Alt+F5` (Previous), `Alt+F6` (Play/Pause), `Alt+F7` (Next), `Alt+F8` (Turn RawShuffle On/Off).
- **Customizing Keys:** Open `companion/config.json` in Notepad, edit any keybind, save, and toggle the switch off and back on.

### Security & How the Windows Hotkeys Helper Works
For advanced or security-conscious users—every file in `companion/` is readable plain text:
- **What `Install-Windows-Hotkeys.bat` does:** Checks for Python 3, writes a local Native Messaging JSON manifest, and adds one user-level registry key under `HKCU:\Software\...\NativeMessagingHosts\com.rawshuffle.companion`. **No Administrator privileges** are requested or needed.
- **Not a keylogger:** `rawshuffle_companion.py` uses Windows' native `user32.RegisterHotKey()` API to subscribe *only* to the 4 configured shortcuts. Windows never sends any other keystrokes to the script.
- **Zero internet, zero telemetry, zero dependencies:** Uses only Python's built-in standard library, makes zero network calls, and talks strictly to your browser over local `stdio`.
- **No always-on background service:** Your browser launches the script only while the toggle is ON, and Windows terminates it immediately when you close your browser or turn the toggle OFF.
- **1-click uninstall:** Double-click `Uninstall-Windows-Hotkeys.bat` (inside `%LOCALAPPDATA%\RawShuffle-Hotkeys`) to delete both the `HKCU` registry entries and the entire installed folder.

---

## Technical Details (Under the Hood)
- **RNG Engine (`src/rng.js`):** Uses `crypto.getRandomValues()` (OS hardware CSPRNG) with **rejection sampling** to completely eliminate modulo bias. When **Lava Lamp Randomness** is enabled, pre-fetched Cloudflare LavaRand bytes are XOR-mixed with local CSPRNG output—so external entropy can only add unpredictability and never weaken or slow down local randomness. When **Reduce Session Repeats** is enabled, track weights decay exponentially (`0.25^plays`).
- **Self-Hosted LavaRand Endpoint:** Includes `cloudflare-worker/worker.js` if you want to deploy your own free Cloudflare Worker endpoint.

## Building & Loading Locally
- **Windows (No Node.js needed):** Double-click `Build-Extensions.bat`.
- **Cross-platform (Node.js):** Run `npm run build`.

Then load the generated folders:
- **Chrome / Edge / Brave:** `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `dist/chrome`.
- **Firefox:** `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `dist/firefox/manifest.json`.
