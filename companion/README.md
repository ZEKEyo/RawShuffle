# RawShuffle — Windows Background Hotkeys Helper

Want to press **`Alt+F5`** (Previous), **`Alt+F6`** (Play/Pause), or **`Alt+F7`** (Next) to control YouTube even when your browser is minimized or you're playing a full-screen game? This tiny optional helper makes that work on both **Chrome** and **Firefox**.

## Why Can't This Just Run Inside the Extension?
Browser extensions live inside a strict security sandbox and cannot listen to your keyboard outside the browser unless the browser explicitly allows it:
- **Firefox's limit:** Firefox blocks extensions from listening to *any* keyboard shortcuts when the browser is minimized or unfocused. Without this helper, Firefox shortcuts only work while you are clicked inside Firefox.
- **Chrome's limit:** Chrome (and Edge/Brave) *does* allow extensions to use background shortcuts natively, **but** Google blocks extensions from binding `F1`–`F12` keys (like `Alt+F5`, `Alt+F6`, `Alt+F7`).

## Do I Need to Install This Helper?

| Browser | Built-in Background Hotkeys (No Download) | Need the Windows Helper? |
| :--- | :--- | :--- |
| **Chrome / Edge / Brave** | **Yes** — `Alt+Shift+Left` (Prev), `Alt+Shift+Down` (Pause), `Alt+Shift+Right` (Next) work unfocused out of the box. | **Optional.** Only install it if you specifically want **`Alt+F5` / `Alt+F6` / `Alt+F7`** (or other `F1`–`F12` keys) to work in the background. |
| **Firefox** | **No** — `Alt+F5` / `Alt+F6` / `Alt+F7` only work while Firefox is the active window. | **Yes**, if you want shortcuts to work while minimized or in another app/game. |

## Easy 3-Step Setup (Takes 30 Seconds)
1. **Unzip** this folder anywhere (even in Downloads).
2. **Double-click `Install-Windows-Hotkeys.bat`** and follow the quick prompt. *(No Administrator password required.)* It copies itself cleanly into `%LOCALAPPDATA%\RawShuffle-Hotkeys`, so you can safely delete the unzipped Downloads folder afterward.
3. Open your browser, click the **RawShuffle** toolbar icon, and flip **Windows Background Hotkeys** **ON**.

That's it! Minimize your browser and test **`Alt+F5`**, **`Alt+F6`**, and **`Alt+F7`**.

### Changing Your Shortcuts
Open `config.json` in Notepad, change any shortcut (for example `"Alt+F7"` → `"Ctrl+Shift+Right"`), save the file, and flip **Windows Background Hotkeys** off and back on in the RawShuffle popup.

---

## Security & How It Works (For Advanced & Privacy-Conscious Users)
You should never run a `.bat` or `.py` file without knowing exactly what it does. Every file in this folder is plain text and easy to inspect in Notepad:

- **What `Install-Windows-Hotkeys.bat` & `install_windows.ps1` do:**
  - Checks whether Python 3 is installed on your PC.
  - Writes a small local JSON file (`com.rawshuffle.companion.firefox.json` / `.chrome.json`) pointing to `run_companion.bat`.
  - Adds **one user-level registry key** under `HKCU:\Software\Mozilla\NativeMessagingHosts\com.rawshuffle.companion` (and Chrome's `HKCU` equivalent if you enter your Chrome ID).
  - **No Administrator privileges** are ever requested or used, and no system files are modified.
- **Not a keylogger:**
  - `rawshuffle_companion.py` uses Windows' built-in `user32.RegisterHotKey()` API.
  - That API only notifies the script when you press one of the **4 exact key combinations** listed in `config.json`. Windows **never** sends your typing, passwords, or any other keys to this script.
- **Zero internet access & zero third-party packages:**
  - Uses only Python's built-in standard library (`ctypes`, `json`, `struct`, `threading`).
  - Makes **zero** network requests and collects zero telemetry. It communicates exclusively with your browser over a local `stdio` pipe.
- **No always-on background service:**
  - Nothing is added to Windows Startup. Your browser starts the helper automatically only when the **Windows Background Hotkeys** toggle is ON, and Windows closes it immediately when you close your browser or turn the toggle OFF.
- **Clean 1-click uninstall:**
  - Double-click `Uninstall-Windows-Hotkeys.bat` (inside `%LOCALAPPDATA%\RawShuffle-Hotkeys`) to delete both the `HKCU` registry entries and the entire installed folder automatically.
