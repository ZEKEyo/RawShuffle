# RawShuffle — Windows Companion (Background Hotkeys + Discord Rich Presence)

Want to press **almost any combination of keyboard keys and mouse buttons** (like **`Alt+F5`–`F8`**, **`Alt+Mouse4`**, **`Ctrl+Mouse5`**, **`MiddleClick`**, **`Mouse4+Mouse5`**, **`Shift+RightClick`**, **`Numpad+`**, or **`F9`**) to control YouTube, YouTube Music, or Spotify Web even when your browser is minimized or you're playing a full-screen game? This tiny optional helper makes that work on **Chrome, Edge, Brave, and Firefox**.

## Why Can't This Just Run Inside the Extension?
Browser extensions live inside a strict security sandbox and cannot listen to your keyboard or mouse outside the browser unless the browser explicitly allows it:
- **Firefox's limit:** Firefox blocks extensions from receiving *any* shortcuts when the browser is minimized or unfocused. Without this helper, custom combos only work while focused on your tab (and standard shortcuts only while Firefox is active).
- **Chrome's limit:** Chrome (and Edge/Brave/Vivaldi) allows 4 basic global keyboard shortcuts natively (`Ctrl+Shift+7`–`0`), **but** blocks extensions from binding global mouse buttons, `F1`–`F24`, Numpad, single keys, or multi-key chords.

## Do I Need to Install This Helper?

| Browser | Without Windows Helper | Need the Windows Helper? |
| :--- | :--- | :--- |
| **Chrome / Edge / Brave / Vivaldi** | Custom keyboard & mouse combos work inside YouTube/Spotify tabs, plus `Ctrl+Shift+7`–`0` work unfocused out of the box. | **Optional.** Install it if you want mouse buttons, keyboard+mouse chords (`Alt+Mouse4`, `MiddleClick`, `Mouse4+Mouse5`), `Alt+F5`–`F8`, Numpad, or single keys to work globally while gaming or minimized. |
| **Firefox** | Custom keyboard & mouse combos work while focused on your YouTube/Spotify tab (and standard shortcuts work while Firefox is focused). | **Yes**, if you want keyboard or mouse hotkeys to work while Firefox is minimized or in another app/game. |

## Easy 3-Step Setup (Takes 30 Seconds)
1. **Unzip** this folder anywhere (even in Downloads).
2. **Double-click `Install-Windows-Hotkeys.bat`** and follow the quick prompt. *(No Administrator password required.)* It automatically registers Chrome, Edge, Brave, and Firefox and copies itself cleanly into `%LOCALAPPDATA%\RawShuffle-Hotkeys`, so you can safely delete the unzipped Downloads folder afterward.
3. Open your browser, click the **RawShuffle** toolbar icon, and flip **Windows Background Hotkeys** **ON**.

### Optional Discord Rich Presence (YouTube & YouTube Music)
Turn on **Discord Rich Presence** inside the RawShuffle popup to display **Listening to YouTube** or **Listening to YouTube Music** on your Discord profile with live progress bar, a tucked-away `via RawShuffle` corner icon, a live-updating (25s) **Listen Along** button, strict **Music Only Mode** (hides podcasts, gaming clips, reactions & non-music videos even in playlists), and **Games Take Priority**. Runs 100% locally over Discord's official IPC pipe (`\\.\pipe\discord-ipc-*`) with zero Discord login—and works completely independently even if **Windows Background Hotkeys** is turned OFF.

> **Simultaneous Game + Music bonus (BetterDiscord or Vencord):** Want your mini status bar pinned on **VALORANT** (or any game) while your full profile shows both your game and live YouTube Rich Presence simultaneously? See [`vencord-plugin/README.md`](../vencord-plugin/README.md) (30-second BetterDiscord drag-and-drop OR Vencord source build) and turn **Games Take Priority** OFF.

### Customizing Your Keyboard & Mouse Hotkeys
Click **Edit Keybinds** inside the RawShuffle popup, click any action box, hold almost any combination of keyboard keys and/or mouse buttons, release, and click **Save**. Your shortcuts sync live to the Windows helper immediately with no restart required.

- **Supported globally on Windows:** `A`–`Z`, `0`–`9`, `F1`–`F24`, Numpad (`Numpad0`–`Numpad9`, `Numpad+`, `Numpad-`, `Numpad*`, `Numpad/`, `Numpad.`, `NumpadEnter`), arrows, `Space`, `Tab`, `Home`/`End`/`PageUp`/`PageDown`, `Pause`/`CapsLock`/`Insert`/`Delete`, punctuation, Media/Volume keys, `Mouse4`, `Mouse5`, `MiddleClick`, `RightClick`, `Ctrl/Alt/Shift/Win` + `LeftClick`, single keys (e.g. `F9`), and multi-key/mouse chords (e.g. `Alt+Mouse4`, `Mouse4+Mouse5`, `CapsLock+Right`).
- **In-tab only:** Mouse wheel combos (`Alt+WheelUp`, `Alt+WheelDown`) work inside YouTube, YouTube Music, and Spotify Web tabs.
- **Manual fallback:** Your bindings are stored in `%LOCALAPPDATA%\RawShuffle-Hotkeys\config.json` and stay synced automatically whenever you save in the popup.

---

## Security & How It Works (For Advanced & Privacy-Conscious Users)
You should never run a `.bat` or `.py` file without knowing exactly what it does. In full transparency, RawShuffle and this optional helper are **vibecoded, AI-assisted open-source software built with Google Gemini 4 Neon**, so every file in this folder is intentionally kept as clean, dependency-free plain text that is easy to inspect in Notepad:

- **What `Install-Windows-Hotkeys.bat` & `install_windows.ps1` do:**
  - Checks whether Python 3 is installed on your PC.
  - Writes local Native Messaging JSON manifests (`com.rawshuffle.companion.firefox.json` and `.chrome.json`) pointing to `run_companion.bat`.
  - Adds user-level registry keys under `HKCU:\Software\...\NativeMessagingHosts\com.rawshuffle.companion` for Chrome, Edge, Brave, and Firefox.
  - **No Administrator privileges** are ever requested or used, and no system files are modified.
- **Not a keylogger & zero game latency:**
  - `rawshuffle_companion.py` uses **zero low-level keyboard/mouse hooks** (`WH_KEYBOARD_LL` / `WH_MOUSE_LL`).
  - Standard keyboard combos use Windows' built-in `user32.RegisterHotKey()`. Mouse buttons, keyboard+mouse combos, single keys, and multi-key chords use targeted `GetAsyncKeyState()` checks **strictly for the exact configured keys in `config.json`** — it never logs typing, passwords, or unconfigured keys, and adds zero mouse input latency in games.
- **Zero internet access & zero third-party packages:**
  - Uses only Python's built-in standard library (`ctypes`, `json`, `os`, `re`, `struct`, `threading`, `time`, `urllib.parse`, `uuid`) and launches in Python isolated mode (`-I`).
  - Makes **zero** network requests and collects zero telemetry. It communicates exclusively with your browser over a local `stdio` pipe.
- **No always-on background service:**
  - Nothing is added to Windows Startup. Your browser starts the helper automatically only when **Windows Background Hotkeys** or **Discord Rich Presence** is ON, and Windows closes it immediately when you close your browser or turn both toggles OFF.
- **Clean 1-click uninstall:**
  - Double-click `Uninstall-Windows-Hotkeys.bat` (inside `%LOCALAPPDATA%\RawShuffle-Hotkeys`) to delete both the `HKCU` registry entries and the entire installed folder automatically.
