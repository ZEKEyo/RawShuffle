# RawShuffle — Windows Background Hotkeys Helper

Want to press **almost any combination of keyboard keys and mouse buttons** (like **`Alt+F5`–`F8`**, **`Alt+Mouse4`**, **`Ctrl+Mouse5`**, **`MiddleClick`**, **`Mouse4+Mouse5`**, **`Numpad+`**, or **`F9`**) to control YouTube, YouTube Music, or Spotify Web even when your browser is minimized or you're playing a full-screen game? This tiny optional helper makes that work on **Chrome, Edge, Brave, and Firefox**.

## Why Can't This Just Run Inside the Extension?
Browser extensions live inside a strict security sandbox and cannot listen to your keyboard outside the browser unless the browser explicitly allows it:
- **Firefox's limit:** Firefox blocks extensions from listening to *any* keyboard shortcuts when the browser is minimized or unfocused. Without this helper, Firefox shortcuts only work while Firefox is the active window.
- **Chrome's limit:** Chrome (and Edge/Brave) *does* allow extensions to use global shortcuts natively (`Ctrl+Shift+7`–`0`), **but** Google blocks extensions from binding `F1`–`F12` keys (like `Alt+F5`, `Alt+F6`, `Alt+F7`).

## Do I Need to Install This Helper?

| Browser | Built-in Background Hotkeys (No Download) | Need the Windows Helper? |
| :--- | :--- | :--- |
| **Chrome / Edge / Brave** | **Yes** — `Ctrl+Shift+7` (Prev), `Ctrl+Shift+8` (Pause), `Ctrl+Shift+9` (Next), `Ctrl+Shift+0` (Toggle) work unfocused out of the box (customizable at `chrome://extensions/shortcuts`). | **Optional.** Only install it if you specifically want **`Alt+F5` / `Alt+F6` / `Alt+F7` / `Alt+F8`** (or other `F1`–`F12` keys) in the background. |
| **Firefox** | **No** — `Alt+F5` / `Alt+F6` / `Alt+F7` / `Alt+F8` only work while Firefox is the active window. | **Yes**, if you want shortcuts to work while minimized or in another app/game. |

## Easy 3-Step Setup (Takes 30 Seconds)
1. **Unzip** this folder anywhere (even in Downloads).
2. **Double-click `Install-Windows-Hotkeys.bat`** and follow the quick prompt. *(No Administrator password required.)* It automatically registers Chrome, Edge, Brave, and Firefox and copies itself cleanly into `%LOCALAPPDATA%\RawShuffle-Hotkeys`, so you can safely delete the unzipped Downloads folder afterward.
3. Open your browser, click the **RawShuffle** toolbar icon, and flip **Windows Background Hotkeys** **ON**.

That's it! Minimize your browser and test **`Alt+F5`**, **`Alt+F6`**, **`Alt+F7`**, and **`Alt+F8`**.

### Changing Your Shortcuts
Click **Edit Keybinds** inside the RawShuffle popup, or open `%LOCALAPPDATA%\RawShuffle-Hotkeys\config.json` in Notepad, edit any shortcut (for example `"Alt+F7"` → `"Ctrl+Shift+Right"`), save, and toggle **Windows Background Hotkeys** off and back on.

---

## Security & How It Works (For Advanced & Privacy-Conscious Users)
You should never run a `.bat` or `.py` file without knowing exactly what it does. Every file in this folder is plain text and easy to inspect in Notepad:

- **What `Install-Windows-Hotkeys.bat` & `install_windows.ps1` do:**
  - Checks whether Python 3 is installed on your PC.
  - Writes local Native Messaging JSON manifests (`com.rawshuffle.companion.firefox.json` and `.chrome.json`) pointing to `run_companion.bat`.
  - Adds user-level registry keys under `HKCU:\Software\...\NativeMessagingHosts\com.rawshuffle.companion` for Chrome, Edge, Brave, and Firefox.
  - **No Administrator privileges** are ever requested or used, and no system files are modified.
- **Not a keylogger:**
  - `rawshuffle_companion.py` uses **zero low-level keyboard/mouse hooks** (`WH_KEYBOARD_LL` / `WH_MOUSE_LL`).
  - Standard keyboard combos use Windows' built-in `user32.RegisterHotKey()`. Mouse buttons, keyboard+mouse combos, single keys, and multi-key chords use targeted `GetAsyncKeyState()` checks **strictly for the exact configured keys in `config.json`** — it never logs typing, passwords, or unconfigured keys, and adds zero mouse input latency in games.
- **Zero internet access & zero third-party packages:**
  - Uses only Python's built-in standard library (`ctypes`, `json`, `struct`, `threading`).
  - Makes **zero** network requests and collects zero telemetry. It communicates exclusively with your browser over a local `stdio` pipe.
- **No always-on background service:**
  - Nothing is added to Windows Startup. Your browser starts the helper automatically only when the **Windows Background Hotkeys** toggle is ON, and Windows closes it immediately when you close your browser or turn the toggle OFF.
- **Clean 1-click uninstall:**
  - Double-click `Uninstall-Windows-Hotkeys.bat` (inside `%LOCALAPPDATA%\RawShuffle-Hotkeys`) to delete both the `HKCU` registry entries and the entire installed folder automatically.
