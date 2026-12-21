#!/usr/bin/env python3
"""
RawShuffle Windows Taskbar Now-Playing Widget & Local Multi-Source Hub
- Pure Python 3 standard library (tkinter + ctypes + http.server) -- zero external dependencies.
- Renders a clean, non-distracting Windows 11-styled taskbar pill matching Windows Dark/Light mode.
- Shows track name, elapsed/total time, razor-thin progress bar, and compact controls:
  Search, Previous, Play/Pause, Next, Refresh, and Settings.
- Automatically hides when viewing the exact playing browser tab or Spotify Desktop window,
  and auto-hides during fullscreen apps/games.
- Supports all browsers (Chrome, Edge, Brave, Vivaldi, Opera, Firefox) for YouTube, YT Music,
  and Spotify Web, plus Spotify Desktop (RawShuffle-Spicetify) via localhost-only 127.0.0.1:41937.
"""
import ctypes
from ctypes import wintypes
import http.server
import json
import os
import queue
import socket
import socketserver
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

try:
    import winreg
except ImportError:
    winreg = None

try:
    import tkinter as tk
except ImportError:
    tk = None

HUB_HOST = "127.0.0.1"
HUB_PORT = 41937
MAX_HTTP_BODY_BYTES = 4 * 1024 * 1024  # 4 MB cap (handles 5,000+ track playlists safely)

BROWSER_EXES = {
    "chrome.exe",
    "msedge.exe",
    "firefox.exe",
    "brave.exe",
    "vivaldi.exe",
    "opera.exe",
    "opera_gx.exe",
    "zen.exe",
    "floorp.exe",
    "librewolf.exe",
    "waterfox.exe",
    "chromium.exe",
    "zephium-desktop.exe",
}

ALLOWED_COMMANDS = {
    "prev-track",
    "toggle-pause",
    "next-track",
    "refresh-playlist",
    "toggle-shuffle",
    "focus-source",
    "open-settings",
    "request-tracks",
    "play-track",
    "disable-taskbar-widget",
    "sync-widget-prefs",
}

ALLOWED_ORIGIN_PREFIXES = (
    "https://xpui.app.spotify.com",
    "app://xpui.app.spotify.com",
    "https://open.spotify.com",
    "chrome-extension://",
    "moz-extension://",
    "http://127.0.0.1",
)

# Win32 constants
GWL_EXSTYLE = -20
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_NOACTIVATE = 0x08000000
WS_EX_APPWINDOW = 0x00040000
HWND_TOPMOST = -1
HWND_NOTOPMOST = -2
GW_HWNDPREV = 3
SWP_NOSIZE = 0x0001
SWP_NOMOVE = 0x0002
SWP_NOACTIVATE = 0x0010
SWP_SHOWWINDOW = 0x0040
SW_RESTORE = 9
DWMWA_WINDOW_CORNER_PREFERENCE = 33
DWMWCP_ROUND = 2
DWMWA_USE_IMMERSIVE_DARK_MODE = 20
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
MONITOR_DEFAULTTOPRIMARY = 1
MONITOR_DEFAULTTONEAREST = 2


class RECT(ctypes.Structure):
    _fields_ = [
        ("left", ctypes.c_long),
        ("top", ctypes.c_long),
        ("right", ctypes.c_long),
        ("bottom", ctypes.c_long),
    ]


class MONITORINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("rcMonitor", RECT),
        ("rcWork", RECT),
        ("dwFlags", wintypes.DWORD),
    ]


user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
try:
    dwmapi = ctypes.windll.dwmapi
except Exception:
    dwmapi = None

# Explicitly declare 64-bit HWND argtypes/restypes so ctypes never truncates HWND(-1) or handles!
user32.SetWindowPos.argtypes = [
    wintypes.HWND, wintypes.HWND,
    ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
    wintypes.UINT,
]
user32.SetWindowPos.restype = wintypes.BOOL
user32.GetWindow.argtypes = [wintypes.HWND, wintypes.UINT]
user32.GetWindow.restype = wintypes.HWND
user32.GetParent.argtypes = [wintypes.HWND]
user32.GetParent.restype = wintypes.HWND
user32.GetAncestor.argtypes = [wintypes.HWND, wintypes.UINT]
user32.GetAncestor.restype = wintypes.HWND
user32.GetForegroundWindow.argtypes = []
user32.GetForegroundWindow.restype = wintypes.HWND
user32.FindWindowW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
user32.FindWindowW.restype = wintypes.HWND
user32.FindWindowExW.argtypes = [wintypes.HWND, wintypes.HWND, wintypes.LPCWSTR, wintypes.LPCWSTR]
user32.FindWindowExW.restype = wintypes.HWND
user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
user32.MonitorFromWindow.restype = wintypes.HMONITOR
user32.SetForegroundWindow.argtypes = [wintypes.HWND]
user32.SetForegroundWindow.restype = wintypes.BOOL
user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
user32.ShowWindow.restype = wintypes.BOOL
user32.IsIconic.argtypes = [wintypes.HWND]
user32.IsIconic.restype = wintypes.BOOL
user32.IsWindowVisible.argtypes = [wintypes.HWND]
user32.IsWindowVisible.restype = wintypes.BOOL
user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
user32.GetWindowTextW.restype = ctypes.c_int
if dwmapi is not None:
    try:
        dwmapi.DwmSetWindowAttribute.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]
        dwmapi.DwmSetWindowAttribute.restype = ctypes.c_long
    except Exception:
        pass

try:
    user32.GetWindowLongPtrW.restype = ctypes.c_ssize_t
    user32.GetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.SetWindowLongPtrW.restype = ctypes.c_ssize_t
    user32.SetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
    _get_window_long = user32.GetWindowLongPtrW
    _set_window_long = user32.SetWindowLongPtrW
except Exception:
    _get_window_long = user32.GetWindowLongW
    _set_window_long = user32.SetWindowLongW


def enable_dpi_awareness():
    try:
        # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
        user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
        return
    except Exception:
        pass
    try:
        user32.SetProcessDPIAware()
    except Exception:
        pass


def is_windows_light_taskbar():
    if not winreg:
        return False
    try:
        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
        ) as key:
            val, _ = winreg.QueryValueEx(key, "SystemUsesLightTheme")
            return bool(val == 1)
    except Exception:
        return False


def get_hwnd_exe_name(hwnd):
    if not hwnd:
        return ""
    pid = wintypes.DWORD(0)
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    if not pid.value:
        return ""
    hproc = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid.value)
    if not hproc:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(512)
        size = wintypes.DWORD(512)
        if kernel32.QueryFullProcessImageNameW(hproc, 0, buf, ctypes.byref(size)):
            return os.path.basename(buf.value).lower()
    except Exception:
        pass
    finally:
        kernel32.CloseHandle(hproc)
    return ""


def get_hwnd_class_name(hwnd):
    if not hwnd:
        return ""
    buf = ctypes.create_unicode_buffer(128)
    try:
        if user32.GetClassNameW(hwnd, buf, 128):
            return buf.value
    except Exception:
        pass
    return ""


def get_hwnd_title(hwnd):
    if not hwnd:
        return ""
    buf = ctypes.create_unicode_buffer(256)
    try:
        if user32.GetWindowTextW(hwnd, buf, 256):
            return buf.value
    except Exception:
        pass
    return ""


def is_browser_pip_window(hwnd):
    if not hwnd or not user32.IsWindowVisible(hwnd):
        return False
    exe = get_hwnd_exe_name(hwnd)
    if exe not in BROWSER_EXES:
        return False
    title = get_hwnd_title(hwnd).strip().lower()
    return ("picture-in-picture" in title) or ("picture in picture" in title)


def focus_process_window(target_exe_lower):
    """Bring the first visible top-level window matching target_exe_lower to the foreground."""
    found = [None]

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def enum_cb(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd):
            return True
        if get_hwnd_exe_name(hwnd) == target_exe_lower:
            rect = RECT()
            if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                if (rect.right - rect.left) > 200 and (rect.bottom - rect.top) > 150:
                    found[0] = hwnd
                    return False
        return True

    try:
        user32.EnumWindows(enum_cb, 0)
        hwnd = found[0]
        if hwnd:
            if user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, SW_RESTORE)
            user32.SetForegroundWindow(hwnd)
            return True
    except Exception:
        pass
    return False


def get_taskbar_geometry():
    """Returns (taskbar_rect, tray_rect, screen_w, screen_h) in physical screen pixels."""
    screen_w = int(user32.GetSystemMetrics(0) or 1920)
    screen_h = int(user32.GetSystemMetrics(1) or 1080)
    tb_rect = RECT(0, screen_h - 48, screen_w, screen_h)
    tray_rect = RECT(screen_w - 220, screen_h - 48, screen_w, screen_h)

    tb_hwnd = user32.FindWindowW("Shell_TrayWnd", None)
    if tb_hwnd:
        r = RECT()
        if user32.GetWindowRect(tb_hwnd, ctypes.byref(r)) and (r.right - r.left) > 100:
            tb_rect = r
        tray_hwnd = user32.FindWindowExW(tb_hwnd, None, "TrayNotifyWnd", None)
        if tray_hwnd:
            tr = RECT()
            if user32.GetWindowRect(tray_hwnd, ctypes.byref(tr)) and (tr.right - tr.left) > 20:
                tray_rect = tr
    return tb_rect, tray_rect, screen_w, screen_h


def is_taskbar_above_window(target_hwnd):
    """Returns True if Windows Shell_TrayWnd currently sits in front of target_hwnd in z-order."""
    if not target_hwnd:
        return False
    tb_hwnd = user32.FindWindowW("Shell_TrayWnd", None)
    if not tb_hwnd:
        return False
    cur = target_hwnd
    for _ in range(150):
        prev = user32.GetWindow(cur, GW_HWNDPREV)
        if not prev:
            return False
        if prev == tb_hwnd:
            return True
        cur = prev
    return False


def has_visible_browser_pip_window():
    """Returns True if any visible browser Picture-in-Picture window is open."""
    found = [False]

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def enum_cb(hwnd, _lparam):
        if is_browser_pip_window(hwnd):
            found[0] = True
            return False
        return True

    try:
        user32.EnumWindows(enum_cb, 0)
    except Exception:
        pass
    return found[0]


def is_foreground_fullscreen(own_hwnds):
    fg = user32.GetForegroundWindow()
    if not fg or fg in own_hwnds:
        return False
    cls = get_hwnd_class_name(fg)
    if cls in (
        "Shell_TrayWnd",
        "Shell_SecondaryTrayWnd",
        "Progman",
        "WorkerW",
        "CabinetWClass",
        "TaskListThumbnailWnd",
        "NotifyIconOverflowWindow",
        "TopLevelWindowForOverflowXamlIsland",
        "XamlExplorerHostIslandWindow",
        "Windows.UI.Core.CoreWindow",
    ):
        return False
    rect = RECT()
    if not user32.GetWindowRect(fg, ctypes.byref(rect)):
        return False
    hmon = user32.MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST)
    if not hmon:
        return False
    mi = MONITORINFO()
    mi.cbSize = ctypes.sizeof(MONITORINFO)
    if not user32.GetMonitorInfoW(hmon, ctypes.byref(mi)):
        return False
    m = mi.rcMonitor
    w = mi.rcWork
    # Normal maximized desktop windows (e.g. File Explorer, editors, browsers) stop at rcWork.bottom
    if w.bottom < m.bottom - 4 and rect.bottom <= w.bottom + 4:
        return False
    covers_w = (rect.right - rect.left) >= (m.right - m.left) - 2
    covers_h = (rect.bottom - rect.top) >= (m.bottom - m.top) - 2
    aligned = rect.left <= m.left + 2 and rect.top <= m.top + 2
    return bool(covers_w and covers_h and aligned)


def apply_win11_style(hwnd, no_activate=True, dark_mode=True, rounded=True):
    if not hwnd:
        return
    try:
        ex = _get_window_long(hwnd, GWL_EXSTYLE)
        ex = (ex | WS_EX_TOOLWINDOW) & (~WS_EX_APPWINDOW)
        if no_activate:
            ex |= WS_EX_NOACTIVATE
        else:
            ex &= ~WS_EX_NOACTIVATE
        _set_window_long(hwnd, GWL_EXSTYLE, ex)
    except Exception:
        pass
    if dwmapi:
        if rounded:
            try:
                pref = ctypes.c_int(DWMWCP_ROUND)
                dwmapi.DwmSetWindowAttribute(
                    hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ctypes.byref(pref), ctypes.sizeof(pref)
                )
            except Exception:
                pass
        try:
            dm = ctypes.c_int(1 if dark_mode else 0)
            dwmapi.DwmSetWindowAttribute(
                hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ctypes.byref(dm), ctypes.sizeof(dm)
            )
        except Exception:
            pass


def format_mmss(seconds):
    try:
        sec = max(0, int(seconds))
    except Exception:
        return "0:00"
    h = sec // 3600
    m = (sec % 3600) // 60
    s = sec % 60
    if h > 0:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m}:{s:02d}"


def sanitize_text(val, max_len=140):
    s = str(val or "").replace("\r", " ").replace("\n", " ").strip()
    if len(s) > max_len:
        s = s[: max_len - 1] + "\u2026"
    return s


def is_origin_allowed(origin):
    if not origin:
        return True
    low = origin.strip().lower()
    return any(low.startswith(p) for p in ALLOWED_ORIGIN_PREFIXES)


# ============================================================================
# Shared Multi-Source State & Command Store
# ============================================================================
class TaskbarHubState:
    def __init__(self, on_local_command=None, on_prefs_changed=None):
        self.lock = threading.Lock()
        self.sources = {}          # source_id -> state dict
        self.tracks_by_source = {} # source_id -> list of track dicts
        self.cmd_queues = {}       # source_id -> list of command dicts
        self.local_source_ids = set()
        self.on_local_command = on_local_command
        self.on_prefs_changed = on_prefs_changed

        self.enabled = False
        self.standalone_mode = False
        self.hide_on_playing_tab = True
        self.hide_in_fullscreen = True
        self.hide_on_pip = False
        self.show_elapsed_time = True
        self.compact_mode = False
        self.pinned_source_id = ""
        self.x_offset_from_right = None  # None = auto beside system tray

    def configure(self, **kwargs):
        with self.lock:
            if "enabled" in kwargs:
                self.enabled = bool(kwargs["enabled"])
            if "standalone_mode" in kwargs:
                self.standalone_mode = bool(kwargs["standalone_mode"])
            if "hide_on_playing_tab" in kwargs:
                self.hide_on_playing_tab = bool(kwargs["hide_on_playing_tab"])
            if "hide_in_fullscreen" in kwargs:
                self.hide_in_fullscreen = bool(kwargs["hide_in_fullscreen"])
            if "hide_on_pip" in kwargs:
                self.hide_on_pip = bool(kwargs["hide_on_pip"])
            if "show_elapsed_time" in kwargs:
                self.show_elapsed_time = bool(kwargs["show_elapsed_time"])
            if "compact_mode" in kwargs:
                self.compact_mode = bool(kwargs["compact_mode"])
            if "pinned_source_id" in kwargs:
                self.pinned_source_id = str(kwargs["pinned_source_id"] or "")
            if "x_offset_from_right" in kwargs:
                val = kwargs["x_offset_from_right"]
                self.x_offset_from_right = int(val) if val is not None else None

    def get_prefs_snapshot(self):
        with self.lock:
            return {
                "enabled": self.enabled,
                "standalone_mode": self.standalone_mode,
                "hide_on_playing_tab": self.hide_on_playing_tab,
                "hide_in_fullscreen": self.hide_in_fullscreen,
                "hide_on_pip": self.hide_on_pip,
                "show_elapsed_time": self.show_elapsed_time,
                "compact_mode": self.compact_mode,
                "pinned_source_id": self.pinned_source_id,
                "x_offset_from_right": self.x_offset_from_right,
            }

    def update_source(self, source_id, data, is_local=False):
        if not source_id or not isinstance(data, dict):
            return
        now = time.monotonic()
        with self.lock:
            if is_local:
                self.local_source_ids.add(source_id)
            prev = self.sources.get(source_id)
            title = sanitize_text(data.get("title"), 160)
            artist = sanitize_text(data.get("artist"), 120)
            platform = sanitize_text(data.get("platform") or "youtube", 32).lower()
            browser = sanitize_text(data.get("browser") or "", 40)
            track_id = sanitize_text(data.get("trackId") or data.get("videoId") or "", 128)
            cur_time = max(0.0, float(data.get("currentTime") or 0.0))
            duration = max(0.0, float(data.get("duration") or 0.0))
            paused = bool(data.get("paused", False))
            is_live = bool(data.get("isLive", False))
            rs_enabled = bool(data.get("enabled", False))
            pl_count = max(0, int(data.get("playlistCount") or 0))
            viewing_tab = bool(data.get("isViewingPlayingTab", False))
            is_pip = bool(data.get("isPip", False))
            tab_id = data.get("tabId")

            # Track last active playback timestamp for smart multi-source priority
            last_playing_at = now if not paused else (prev.get("lastPlayingAt", 0.0) if prev else 0.0)
            self.sources[source_id] = {
                "sourceId": source_id,
                "platform": platform,
                "browser": browser,
                "title": title,
                "artist": artist,
                "trackId": track_id,
                "currentTime": cur_time,
                "duration": duration,
                "paused": paused,
                "isLive": is_live,
                "enabled": rs_enabled,
                "playlistCount": pl_count,
                "isViewingPlayingTab": viewing_tab,
                "isPip": is_pip,
                "tabId": tab_id,
                "updatedAt": now,
                "lastPlayingAt": last_playing_at,
                "isLocal": is_local,
            }

    def clear_source(self, source_id):
        if not source_id:
            return
        with self.lock:
            self.sources.pop(source_id, None)
            self.tracks_by_source.pop(source_id, None)
            if self.pinned_source_id == source_id:
                self.pinned_source_id = ""

    def set_tracks(self, source_id, tracks):
        if not source_id or not isinstance(tracks, list):
            return
        cleaned = []
        for i, item in enumerate(tracks[:8000]):
            if not isinstance(item, dict):
                continue
            cleaned.append({
                "index": int(item.get("index", i)),
                "id": sanitize_text(item.get("id") or item.get("videoId") or item.get("uri") or "", 128),
                "title": sanitize_text(item.get("title") or "Untitled", 140),
                "artist": sanitize_text(item.get("artist") or item.get("channel") or "", 100),
                "duration": sanitize_text(item.get("duration") or "", 20),
            })
        with self.lock:
            self.tracks_by_source[source_id] = cleaned

    def get_tracks(self, source_id):
        with self.lock:
            return list(self.tracks_by_source.get(source_id, []))

    def get_active_source_and_list(self):
        now = time.monotonic()
        with self.lock:
            # Never prematurely prune local browser sources (browsers throttle background intervals;
            # local sources explicitly clear on tab close or playback stop). Only prune remote HTTP sources after 90s.
            stale = [
                sid for sid, s in self.sources.items()
                if (not s.get("isLocal")) and (now - s["updatedAt"]) > 90.0
            ]
            for sid in stale:
                self.sources.pop(sid, None)
                self.tracks_by_source.pop(sid, None)
                if self.pinned_source_id == sid:
                    self.pinned_source_id = ""

            valid = [s for s in self.sources.values() if s.get("title")]
            if not valid:
                return None, []

            if self.pinned_source_id and self.pinned_source_id in self.sources:
                chosen = dict(self.sources[self.pinned_source_id])
            else:
                # Prefer actively playing sources first, then most recently playing, then most recently updated
                valid.sort(
                    key=lambda s: (
                        0 if not s["paused"] else 1,
                        -s.get("lastPlayingAt", 0.0),
                        -s.get("updatedAt", 0.0),
                    )
                )
                chosen = dict(valid[0])

            # Extrapolate live elapsed time smoothly
            if not chosen["paused"] and not chosen["isLive"]:
                dt = max(0.0, now - chosen["updatedAt"])
                pos = chosen["currentTime"] + dt
                if chosen["duration"] > 0:
                    pos = min(pos, chosen["duration"])
                chosen["liveTime"] = pos
            else:
                chosen["liveTime"] = chosen["currentTime"]

            all_list = [
                {
                    "sourceId": s["sourceId"],
                    "platform": s["platform"],
                    "browser": s["browser"],
                    "title": s["title"],
                    "paused": s["paused"],
                }
                for s in valid
            ]
            return chosen, all_list

    def enqueue_command(self, source_id, command, payload=None):
        if not source_id or command not in ALLOWED_COMMANDS:
            return
        cmd_obj = {"command": command, "sourceId": source_id}
        if isinstance(payload, dict):
            cmd_obj.update(payload)

        is_local = False
        with self.lock:
            is_local = source_id in self.local_source_ids
            if not is_local:
                q = self.cmd_queues.setdefault(source_id, [])
                if len(q) < 40:
                    q.append(cmd_obj)

        if is_local and self.on_local_command:
            try:
                self.on_local_command(cmd_obj)
            except Exception:
                pass

    def broadcast_command(self, command, payload=None):
        """Send a control/sync command to all known local and remote sources."""
        if command not in ALLOWED_COMMANDS:
            return
        with self.lock:
            targets = list(set(self.sources.keys()) | set(self.local_source_ids))
        for sid in targets:
            self.enqueue_command(sid, command, payload)

    def drain_commands(self, source_id):
        with self.lock:
            q = self.cmd_queues.get(source_id)
            if not q:
                return []
            out = list(q)
            q.clear()
            return out


# ============================================================================
# Localhost-Only HTTP Bridge (127.0.0.1:41937)
# ============================================================================
class _ThreadingTCPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = False


def make_hub_handler(hub_state):
    class HubRequestHandler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format, *args):
            return  # Silent (never pollute stdio native messaging pipe!)

        def _send_json(self, code, obj, origin=""):
            body = json.dumps(obj).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            if origin and is_origin_allowed(origin):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self):
            origin = self.headers.get("Origin", "")
            if not is_origin_allowed(origin):
                self.send_response(403)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", origin or "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self):
            origin = self.headers.get("Origin", "")
            if not is_origin_allowed(origin):
                self._send_json(403, {"ok": False, "error": "forbidden origin"})
                return
            parsed = urllib.parse.urlparse(self.path)
            qs = urllib.parse.parse_qs(parsed.query)
            if parsed.path == "/api/ping":
                prefs = hub_state.get_prefs_snapshot()
                self._send_json(200, {"ok": True, "widgetEnabled": prefs["enabled"] or prefs["standalone_mode"]}, origin)
                return
            if parsed.path == "/api/commands":
                sid = (qs.get("sourceId") or [""])[0].strip()
                cmds = hub_state.drain_commands(sid) if sid else []
                self._send_json(200, {"ok": True, "commands": cmds}, origin)
                return
            self._send_json(404, {"ok": False, "error": "not found"}, origin)

        def do_POST(self):
            origin = self.headers.get("Origin", "")
            if not is_origin_allowed(origin):
                self._send_json(403, {"ok": False, "error": "forbidden origin"})
                return
            try:
                length = int(self.headers.get("Content-Length") or "0")
            except ValueError:
                length = -1
            if length < 0 or length > MAX_HTTP_BODY_BYTES:
                self._send_json(413, {"ok": False, "error": "payload too large"}, origin)
                return
            raw = self.rfile.read(length) if length > 0 else b"{}"
            try:
                data = json.loads(raw.decode("utf-8"))
                if not isinstance(data, dict):
                    raise ValueError("not a dict")
            except Exception:
                self._send_json(400, {"ok": False, "error": "invalid json"}, origin)
                return

            parsed = urllib.parse.urlparse(self.path)
            sid = sanitize_text(data.get("sourceId"), 80)

            if parsed.path == "/api/state":
                if not sid:
                    self._send_json(400, {"ok": False, "error": "missing sourceId"}, origin)
                    return
                # Auto-enable taskbar widget when Spotify Desktop connects in standalone or companion mode
                if data.get("autoEnableWidget"):
                    hub_state.configure(enabled=True)
                hub_state.update_source(sid, data, is_local=False)
                cmds = hub_state.drain_commands(sid)
                self._send_json(200, {"ok": True, "commands": cmds}, origin)
                return

            if parsed.path == "/api/clear":
                if sid:
                    hub_state.clear_source(sid)
                self._send_json(200, {"ok": True}, origin)
                return

            if parsed.path == "/api/tracks":
                tracks = data.get("tracks")
                if sid and isinstance(tracks, list):
                    hub_state.set_tracks(sid, tracks)
                self._send_json(200, {"ok": True, "count": len(tracks) if isinstance(tracks, list) else 0}, origin)
                return

            if parsed.path == "/api/configure":
                # Allow peer browser companions to sync widget enabled/prefs to the primary hub
                updates = {}
                for k in ("enabled", "hide_on_playing_tab", "hide_in_fullscreen", "hide_on_pip", "show_elapsed_time", "compact_mode"):
                    if k in data:
                        updates[k] = bool(data[k])
                if updates:
                    hub_state.configure(**updates)
                self._send_json(200, {"ok": True}, origin)
                return

            self._send_json(404, {"ok": False, "error": "not found"}, origin)

    return HubRequestHandler


def try_start_hub_server(hub_state):
    """Attempts to bind 127.0.0.1:41937. Returns server instance if primary owner, or None if another instance owns it."""
    try:
        server = _ThreadingTCPServer((HUB_HOST, HUB_PORT), make_hub_handler(hub_state))
        t = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.4}, daemon=True)
        t.start()
        return server
    except OSError:
        return None


def hub_http_post(path, payload, timeout=0.6):
    url = f"http://{HUB_HOST}:{HUB_PORT}{path}"
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            return json.loads(raw.decode("utf-8")) if raw else {"ok": True}
    except Exception:
        return None


def hub_http_get(path, timeout=0.6):
    url = f"http://{HUB_HOST}:{HUB_PORT}{path}"
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            return json.loads(raw.decode("utf-8")) if raw else None
    except Exception:
        return None


# ============================================================================
# Windows 11 Native-Styled Taskbar Widget (Tkinter + Win32 DWM)
# ============================================================================
class TaskbarWidgetUI:
    def __init__(self, hub_state, stop_event, on_save_prefs=None):
        self.hub = hub_state
        self.stop_event = stop_event
        self.on_save_prefs = on_save_prefs

        self.root = None
        self.pill_hwnd = 0
        self.search_win = None
        self.settings_win = None
        self.tooltip_win = None

        self.dark_mode = True
        self.visible = False
        self.current_source = None
        self.all_sources = []

        self.drag_active = False
        self.drag_start_x = 0
        self.drag_win_x = 0
        self.drag_moved = False

        self.pill_w = 396
        self.pill_h = 38
        self.last_compact_applied = None
        self.last_fg_hwnd = 0
        self.last_topmost_assert = 0.0
        self.last_theme_check = 0.0

        # Search popup state
        self.search_query_var = None
        self.search_filtered = []
        self.search_listbox = None
        self.search_count_lbl = None
        self.search_source_id = ""
        self.search_last_tracks_len = -1

        self._thread = None

    def start(self):
        if tk is None:
            return False
        if self._thread and self._thread.is_alive():
            return True
        self._thread = threading.Thread(target=self._run_tk, daemon=True)
        self._thread.start()
        return True

    def stop(self, timeout=1.5):
        self.stop_event.set()
        t = self._thread
        if t and t.is_alive() and t is not threading.current_thread():
            t.join(timeout=timeout)

    def _palette(self):
        if self.dark_mode:
            return {
                "bg": "#1e2026",
                "panel": "#171920",
                "border": "#303642",
                "hover": "#2d3340",
                "active_bg": "#14352a",
                "fg": "#f1f5f9",
                "muted": "#94a3b8",
                "accent": "#10b981",
                "accent_soft": "#34d399",
                "dot_off": "#64748b",
                "prog_bg": "#2b303b",
                "input_bg": "#232732",
            }
        return {
            "bg": "#f4f6f9",
            "panel": "#ffffff",
            "border": "#cfd6e0",
            "hover": "#e2e8f0",
            "active_bg": "#d1fae5",
            "fg": "#0f172a",
            "muted": "#475569",
            "accent": "#059669",
            "accent_soft": "#047857",
            "dot_off": "#94a3b8",
            "prog_bg": "#dde3ec",
            "input_bg": "#f1f5f9",
        }

    def _own_hwnds(self):
        hwnds = set()
        if self.pill_hwnd:
            hwnds.add(self.pill_hwnd)
        for win in (self.search_win, self.settings_win, self.tooltip_win):
            if win is not None:
                try:
                    hwnds.add(int(win.winfo_id()))
                    hwnds.add(int(user32.GetParent(int(win.winfo_id())) or 0))
                except Exception:
                    pass
        return hwnds

    def _run_tk(self):
        enable_dpi_awareness()
        self.dark_mode = not is_windows_light_taskbar()

        root = tk.Tk()
        self.root = root
        root.title("RawShuffle Taskbar")
        root.overrideredirect(True)
        root.attributes("-topmost", True)
        root.withdraw()

        self._build_pill_widgets()
        root.update_idletasks()
        try:
            self.pill_hwnd = int(user32.GetParent(int(root.winfo_id())) or int(root.winfo_id()))
        except Exception:
            self.pill_hwnd = 0
        apply_win11_style(self.pill_hwnd, no_activate=True, dark_mode=self.dark_mode, rounded=True)

        root.after(120, self._tick)
        try:
            root.mainloop()
        except Exception:
            pass
        finally:
            self._close_popups()
            for attr in (
                "inner", "row", "dot_lbl", "info_frame", "title_lbl", "sub_lbl",
                "ctrl_frame", "prog_canvas", "prog_fill",
                "search_query_var", "search_listbox", "search_count_lbl",
            ):
                if hasattr(self, attr):
                    setattr(self, attr, None)
            self.buttons.clear()
            try:
                root.destroy()
            except Exception:
                pass
            self.root = None
            del root
            import gc
            gc.collect()

    def _build_pill_widgets(self):
        c = self._palette()
        root = self.root
        root.configure(bg=c["border"])

        self.inner = tk.Frame(root, bg=c["bg"], highlightthickness=0, bd=0)
        self.inner.pack(fill="both", expand=True, padx=1, pady=1)

        # Top row (content + buttons)
        self.row = tk.Frame(self.inner, bg=c["bg"])
        self.row.pack(fill="both", expand=True, padx=(8, 4), pady=(1, 0))

        # Status dot
        self.dot_lbl = tk.Label(
            self.row, text="\u25CF", bg=c["bg"], fg=c["dot_off"],
            font=("Segoe UI", 8), cursor="hand2"
        )
        self.dot_lbl.pack(side="left", padx=(0, 5))

        # Track text area (title + elapsed)
        self.info_frame = tk.Frame(self.row, bg=c["bg"], cursor="hand2")
        self.info_frame.pack(side="left", fill="both", expand=True)

        self.title_lbl = tk.Label(
            self.info_frame, text="RawShuffle", bg=c["bg"], fg=c["fg"],
            font=("Segoe UI Semibold", 9), anchor="w", justify="left", cursor="hand2"
        )
        self.title_lbl.pack(side="top", fill="x", anchor="w", pady=(2, 0))

        self.sub_lbl = tk.Label(
            self.info_frame, text="0:00 / 0:00", bg=c["bg"], fg=c["muted"],
            font=("Segoe UI", 7), anchor="w", justify="left", cursor="hand2"
        )
        self.sub_lbl.pack(side="top", fill="x", anchor="w", pady=(0, 1))

        # Drag + click-to-focus bindings on left info area
        for w in (self.dot_lbl, self.info_frame, self.title_lbl, self.sub_lbl):
            w.bind("<ButtonPress-1>", self._on_drag_start)
            w.bind("<B1-Motion>", self._on_drag_motion)
            w.bind("<ButtonRelease-1>", self._on_drag_end)
            w.bind("<Enter>", self._on_info_enter)
            w.bind("<Leave>", self._hide_tooltip)

        # Compact right controls: Search, Prev, Play/Pause, Next, Refresh, Settings
        self.ctrl_frame = tk.Frame(self.row, bg=c["bg"])
        self.ctrl_frame.pack(side="right", fill="y", padx=(4, 0))

        self.buttons = {}
        btn_specs = [
            ("search", "\u2315", "Search Playlist", self._toggle_search_popup, 11),
            ("prev", "\u23EE", "Previous Track", lambda: self._send_cmd("prev-track"), 9),
            ("play", "\u23F8", "Play / Pause", lambda: self._send_cmd("toggle-pause"), 9),
            ("next", "\u23ED", "Next Track", lambda: self._send_cmd("next-track"), 9),
            ("refresh", "\u21BB", "Refresh Playlist", lambda: self._send_cmd("refresh-playlist"), 10),
            ("settings", "\u2699", "Widget Settings", self._toggle_settings_popup, 10),
        ]
        for key, glyph, tip, handler, fsize in btn_specs:
            lbl = tk.Label(
                self.ctrl_frame,
                text=glyph,
                bg=c["bg"],
                fg=c["fg"],
                font=("Segoe UI Symbol", fsize),
                width=2,
                cursor="hand2",
                padx=2,
                pady=2,
            )
            lbl.pack(side="left", padx=1, pady=3)
            lbl.bind("<Button-1>", lambda _e, fn=handler: fn())
            lbl.bind("<Enter>", lambda e, w=lbl, t=tip: self._on_btn_enter(w, t))
            lbl.bind("<Leave>", lambda e, w=lbl: self._on_btn_leave(w))
            self.buttons[key] = lbl

        # Bottom razor-thin progress bar
        self.prog_canvas = tk.Canvas(
            self.inner, height=2, bg=c["prog_bg"], highlightthickness=0, bd=0
        )
        self.prog_canvas.pack(side="bottom", fill="x")
        self.prog_fill = self.prog_canvas.create_rectangle(0, 0, 0, 2, fill=c["accent"], outline="")

    def _reapply_theme(self):
        c = self._palette()
        self.root.configure(bg=c["border"])
        for w in (self.inner, self.row, self.info_frame, self.ctrl_frame):
            w.configure(bg=c["bg"])
        self.dot_lbl.configure(bg=c["bg"])
        self.title_lbl.configure(bg=c["bg"], fg=c["fg"])
        self.sub_lbl.configure(bg=c["bg"], fg=c["muted"])
        for lbl in self.buttons.values():
            lbl.configure(bg=c["bg"], fg=c["fg"])
        self.prog_canvas.configure(bg=c["prog_bg"])
        self.prog_canvas.itemconfigure(self.prog_fill, fill=c["accent"])
        apply_win11_style(self.pill_hwnd, no_activate=True, dark_mode=self.dark_mode, rounded=True)

    def _on_btn_enter(self, widget, tooltip_text):
        c = self._palette()
        widget.configure(bg=c["hover"])
        self._show_tooltip(widget, tooltip_text)

    def _on_btn_leave(self, widget):
        c = self._palette()
        widget.configure(bg=c["bg"])
        self._hide_tooltip()

    def _on_info_enter(self, _event=None):
        src = self.current_source
        if not src:
            return
        title = src.get("title") or ""
        artist = src.get("artist") or ""
        plat = self._platform_label(src)
        pl_cnt = src.get("playlistCount") or 0
        line1 = f"{title} - {artist}" if artist else title
        extra = f"{plat} ({pl_cnt} tracks)" if pl_cnt > 0 else plat
        self._show_tooltip(self.info_frame, f"{line1}\n{extra}  |  Click to focus, drag to move")

    def _show_tooltip(self, anchor_widget, text):
        self._hide_tooltip()
        if not self.root or not text:
            return
        try:
            c = self._palette()
            tw = tk.Toplevel(self.root)
            tw.overrideredirect(True)
            tw.attributes("-topmost", True)
            tw.configure(bg=c["border"])
            lbl = tk.Label(
                tw, text=text, bg=c["panel"], fg=c["fg"],
                font=("Segoe UI", 8), padx=8, pady=4, justify="left"
            )
            lbl.pack(padx=1, pady=1)
            tw.update_idletasks()
            tw_w = tw.winfo_reqwidth()
            tw_h = tw.winfo_reqheight()
            ax = anchor_widget.winfo_rootx()
            ay = self.root.winfo_rooty()
            _, _, screen_w, _ = get_taskbar_geometry()
            x = max(6, min(ax, screen_w - tw_w - 6))
            y = max(6, ay - tw_h - 6)
            tw.geometry(f"+{x}+{y}")
            hwnd = int(user32.GetParent(int(tw.winfo_id())) or int(tw.winfo_id()))
            apply_win11_style(hwnd, no_activate=True, dark_mode=self.dark_mode, rounded=True)
            self.tooltip_win = tw
        except Exception:
            self.tooltip_win = None

    def _hide_tooltip(self, _event=None):
        if self.tooltip_win is not None:
            try:
                self.tooltip_win.destroy()
            except Exception:
                pass
            self.tooltip_win = None

    def _platform_label(self, src):
        p = (src.get("platform") or "").lower()
        if p == "ytmusic":
            return "YouTube Music"
        if p == "spotify-desktop":
            return "Spotify Desktop"
        if p == "spotify":
            return "Spotify Web"
        return "YouTube"

    def _on_drag_start(self, event):
        self._hide_tooltip()
        self.drag_active = True
        self.drag_moved = False
        self.drag_start_x = event.x_root
        self.drag_win_x = self.root.winfo_x()

    def _on_drag_motion(self, event):
        if not self.drag_active:
            return
        dx = event.x_root - self.drag_start_x
        if abs(dx) > 5:
            self.drag_moved = True
        if self.drag_moved:
            tb_rect, _, screen_w, _ = get_taskbar_geometry()
            new_x = max(tb_rect.left + 6, min(self.drag_win_x + dx, screen_w - self.pill_w - 6))
            cur_y = self.root.winfo_y()
            self.root.geometry(f"{self.pill_w}x{self.pill_h}+{int(new_x)}+{int(cur_y)}")

    def _on_drag_end(self, _event):
        if not self.drag_active:
            return
        moved = self.drag_moved
        self.drag_active = False
        self.drag_moved = False
        if moved:
            _, _, screen_w, _ = get_taskbar_geometry()
            offset_right = max(6, int(screen_w - (self.root.winfo_x() + self.pill_w)))
            self.hub.configure(x_offset_from_right=offset_right)
            self._persist_prefs()
        else:
            # Clean click -> focus playing tab or Spotify Desktop window!
            self._focus_active_source()

    def _persist_prefs(self):
        if self.on_save_prefs:
            try:
                self.on_save_prefs(self.hub.get_prefs_snapshot())
            except Exception:
                pass

    def _focus_active_source(self):
        src = self.current_source
        if not src:
            return
        if src.get("platform") == "spotify-desktop":
            focus_process_window("spotify.exe")
        else:
            self._send_cmd("focus-source")

    def _send_cmd(self, command, payload=None):
        src = self.current_source
        if not src:
            return
        self.hub.enqueue_command(src["sourceId"], command, payload)

    def _apply_compact_layout(self, compact):
        if self.last_compact_applied == compact:
            return
        self.last_compact_applied = compact
        if compact:
            self.row.pack_configure(padx=(6, 3))
            self.dot_lbl.pack_configure(padx=(0, 3))
            self.ctrl_frame.pack_configure(padx=(2, 0))
            self.title_lbl.configure(font=("Segoe UI Semibold", 8))
            self.sub_lbl.configure(font=("Segoe UI", 7))
            for key, lbl in self.buttons.items():
                fsize = 10 if key in ("search", "refresh", "settings") else 8
                lbl.configure(font=("Segoe UI Symbol", fsize), width=1, padx=2, pady=2)
                lbl.pack_configure(padx=0)
        else:
            self.row.pack_configure(padx=(8, 4))
            self.dot_lbl.pack_configure(padx=(0, 5))
            self.ctrl_frame.pack_configure(padx=(4, 0))
            self.title_lbl.configure(font=("Segoe UI Semibold", 9))
            self.sub_lbl.configure(font=("Segoe UI", 7))
            for key, lbl in self.buttons.items():
                fsize = 11 if key == "search" else (10 if key in ("refresh", "settings") else 9)
                lbl.configure(font=("Segoe UI Symbol", fsize), width=2, padx=2, pady=2)
                lbl.pack_configure(padx=1)

    def _compute_position(self):
        tb_rect, tray_rect, screen_w, _ = get_taskbar_geometry()
        tb_h = max(36, tb_rect.bottom - tb_rect.top)
        # Fit snugly centered inside the taskbar height
        self.pill_h = max(32, min(42, tb_h - 8))
        # Scale width gracefully with taskbar height (handles 125% / 150% DPI)
        scale = max(1.0, tb_h / 48.0)
        prefs = self.hub.get_prefs_snapshot()
        base_w = 248 if prefs["compact_mode"] else 396
        min_w = 232 if prefs["compact_mode"] else 360
        self.pill_w = int(min(max(min_w, base_w * scale), max(min_w, (tb_rect.right - tb_rect.left) * 0.36)))

        if prefs["x_offset_from_right"] is not None:
            x = screen_w - self.pill_w - prefs["x_offset_from_right"]
        else:
            # Sit cleanly just left of the Windows system tray
            tray_left = tray_rect.left if tray_rect.left > tb_rect.left + self.pill_w + 20 else (screen_w - 220)
            x = tray_left - self.pill_w - 10

        x = max(tb_rect.left + 8, min(int(x), screen_w - self.pill_w - 8))
        y = int(tb_rect.top + (tb_h - self.pill_h) // 2)
        return x, y

    def _should_be_visible(self, src, prefs):
        if not (prefs["enabled"] or prefs["standalone_mode"]):
            return False
        if not src or not src.get("title"):
            return False
        # Keep visible while Search or Settings popover is open
        if self.search_win is not None or self.settings_win is not None:
            return True
        if prefs["hide_in_fullscreen"] and is_foreground_fullscreen(self._own_hwnds()):
            return False
        if prefs.get("hide_on_pip"):
            if src.get("isPip") or has_visible_browser_pip_window():
                return False
        if prefs["hide_on_playing_tab"]:
            fg = user32.GetForegroundWindow()
            fg_exe = get_hwnd_exe_name(fg)
            plat = src.get("platform")
            if plat == "spotify-desktop":
                if fg_exe == "spotify.exe":
                    return False
            else:
                if src.get("isViewingPlayingTab") and fg_exe in BROWSER_EXES:
                    # Only treat a normal browser window (not floating PiP) as viewing the playing tab
                    if not is_browser_pip_window(fg):
                        return False
        return True

    def _raise_above_taskbar(self, force_reassert=False):
        if not self.pill_hwnd:
            return
        try:
            if force_reassert or is_taskbar_above_window(self.pill_hwnd):
                user32.SetWindowPos(
                    self.pill_hwnd,
                    wintypes.HWND(HWND_TOPMOST),
                    0, 0, 0, 0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                )
                if is_taskbar_above_window(self.pill_hwnd):
                    user32.SetWindowPos(
                        self.pill_hwnd,
                        wintypes.HWND(HWND_NOTOPMOST),
                        0, 0, 0, 0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    )
                    user32.SetWindowPos(
                        self.pill_hwnd,
                        wintypes.HWND(HWND_TOPMOST),
                        0, 0, 0, 0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    )
        except Exception:
            pass

    def _tick(self):
        if self.stop_event.is_set():
            self._close_popups()
            try:
                self.root.quit()
            except Exception:
                pass
            return

        now = time.monotonic()
        if now - self.last_theme_check > 5.0:
            self.last_theme_check = now
            new_dark = not is_windows_light_taskbar()
            if new_dark != self.dark_mode:
                self.dark_mode = new_dark
                self._reapply_theme()

        prefs = self.hub.get_prefs_snapshot()
        src, all_list = self.hub.get_active_source_and_list()
        self.current_source = src
        self.all_sources = all_list

        fg_now = user32.GetForegroundWindow()
        fg_changed = (fg_now != self.last_fg_hwnd)
        self.last_fg_hwnd = fg_now

        want_visible = self._should_be_visible(src, prefs)
        if want_visible:
            self._apply_compact_layout(prefs["compact_mode"])
            if not self.drag_active:
                x, y = self._compute_position()
                self.root.geometry(f"{self.pill_w}x{self.pill_h}+{x}+{y}")
            self._update_pill_contents(src, prefs)
            if not self.visible:
                self.root.deiconify()
                apply_win11_style(self.pill_hwnd, no_activate=True, dark_mode=self.dark_mode, rounded=True)
                self._raise_above_taskbar(force_reassert=True)
                self.visible = True
            elif fg_changed or (now - self.last_topmost_assert > 0.55):
                self.last_topmost_assert = now
                self._raise_above_taskbar(force_reassert=False)
            if self.search_win is not None:
                self._refresh_search_results_if_needed()
        else:
            if self.visible:
                self._hide_tooltip()
                self.root.withdraw()
                self.visible = False

        self.root.after(200, self._tick)

    def _update_pill_contents(self, src, prefs):
        c = self._palette()
        compact = bool(prefs["compact_mode"])
        self.dot_lbl.configure(fg=c["accent"] if src.get("enabled") else c["dot_off"])

        title = src.get("title") or "RawShuffle"
        artist = src.get("artist") or ""
        reserved_w = 148 if compact else 196
        max_chars = max(10 if compact else 18, int((self.pill_w - reserved_w) / (6.2 if compact else 6.8)))
        disp_title = title if len(title) <= max_chars else (title[: max_chars - 1] + "\u2026")
        self.title_lbl.configure(text=disp_title)

        dur = float(src.get("duration") or 0.0)
        cur = float(src.get("liveTime") or 0.0)
        is_live = bool(src.get("isLive"))
        if compact:
            time_str = "LIVE" if is_live else format_mmss(cur)
        else:
            time_str = "LIVE" if is_live else (f"{format_mmss(cur)} / {format_mmss(dur)}" if dur > 0 else format_mmss(cur))

        sub_parts = []
        if prefs["show_elapsed_time"]:
            sub_parts.append(time_str)
        if not compact:
            if artist:
                sub_parts.append(artist)
            else:
                sub_parts.append(self._platform_label(src))
        elif not sub_parts:
            sub_parts.append(self._platform_label(src))

        sub_text = " \u00B7 ".join(sub_parts)
        max_sub = max(12 if compact else 20, int((self.pill_w - reserved_w) / 5.5))
        if len(sub_text) > max_sub:
            sub_text = sub_text[: max_sub - 1] + "\u2026"
        self.sub_lbl.configure(text=sub_text)

        play_btn = self.buttons.get("play")
        if play_btn:
            play_btn.configure(text="\u25B6" if src.get("paused") else "\u23F8")

        # Update progress bar
        cw = max(1, self.prog_canvas.winfo_width() or (self.pill_w - 2))
        frac = 1.0 if is_live else (min(1.0, max(0.0, cur / dur)) if dur > 0 else 0.0)
        self.prog_canvas.coords(self.prog_fill, 0, 0, int(cw * frac), 2)

    # ------------------------------------------------------------------
    # Floating Playlist Search Popup
    # ------------------------------------------------------------------
    def _close_popups(self):
        self._hide_tooltip()
        if self.search_win is not None:
            try:
                self.search_win.destroy()
            except Exception:
                pass
            self.search_win = None
        if self.settings_win is not None:
            try:
                self.settings_win.destroy()
            except Exception:
                pass
            self.settings_win = None

    def _toggle_search_popup(self):
        if self.search_win is not None:
            self._close_popups()
            return
        self._close_popups()
        src = self.current_source
        if not src:
            return
        self.search_source_id = src["sourceId"]
        self.search_last_tracks_len = -1
        # Ask active source for an up-to-date track list
        self.hub.enqueue_command(self.search_source_id, "request-tracks")

        c = self._palette()
        win = tk.Toplevel(self.root)
        win.overrideredirect(True)
        win.attributes("-topmost", True)
        win.configure(bg=c["border"])
        self.search_win = win

        pop_w = max(360, self.pill_w + 20)
        pop_h = 340
        _, _, screen_w, _ = get_taskbar_geometry()
        px = max(8, min(self.root.winfo_rootx(), screen_w - pop_w - 8))
        py = max(8, self.root.winfo_rooty() - pop_h - 8)
        win.geometry(f"{pop_w}x{pop_h}+{px}+{py}")

        panel = tk.Frame(win, bg=c["panel"])
        panel.pack(fill="both", expand=True, padx=1, pady=1)

        # Header
        hdr = tk.Frame(panel, bg=c["panel"])
        hdr.pack(fill="x", padx=10, pady=(8, 4))
        tk.Label(
            hdr, text=f"Search {self._platform_label(src)} Playlist",
            bg=c["panel"], fg=c["accent_soft"], font=("Segoe UI Semibold", 9)
        ).pack(side="left")
        close_btn = tk.Label(
            hdr, text="\u2715", bg=c["panel"], fg=c["muted"],
            font=("Segoe UI", 9), cursor="hand2", padx=4
        )
        close_btn.pack(side="right")
        close_btn.bind("<Button-1>", lambda _e: self._close_popups())

        # Search Entry
        self.search_query_var = tk.StringVar(value="")
        entry = tk.Entry(
            panel,
            textvariable=self.search_query_var,
            bg=c["input_bg"],
            fg=c["fg"],
            insertbackground=c["accent"],
            relief="flat",
            font=("Segoe UI", 9),
            highlightthickness=1,
            highlightbackground=c["border"],
            highlightcolor=c["accent"],
        )
        entry.pack(fill="x", padx=10, pady=(2, 4), ipady=5)

        self.search_count_lbl = tk.Label(
            panel, text="Loading playlist...", bg=c["panel"], fg=c["muted"],
            font=("Segoe UI", 8), anchor="w"
        )
        self.search_count_lbl.pack(fill="x", padx=10, pady=(0, 4))

        # Results Listbox + Scrollbar
        list_wrap = tk.Frame(panel, bg=c["panel"])
        list_wrap.pack(fill="both", expand=True, padx=10, pady=(0, 10))

        sb = tk.Scrollbar(list_wrap, orient="vertical")
        sb.pack(side="right", fill="y")

        lb = tk.Listbox(
            list_wrap,
            bg=c["bg"],
            fg=c["fg"],
            selectbackground=c["active_bg"],
            selectforeground=c["accent_soft"],
            activestyle="none",
            borderwidth=0,
            highlightthickness=1,
            highlightbackground=c["border"],
            font=("Segoe UI", 9),
            yscrollcommand=sb.set,
        )
        lb.pack(side="left", fill="both", expand=True)
        sb.config(command=lb.yview)
        self.search_listbox = lb

        self.search_query_var.trace_add("write", lambda *_: self._apply_search_filter())
        entry.bind("<Escape>", lambda _e: self._close_popups())
        entry.bind("<Down>", self._search_move_down)
        entry.bind("<Up>", self._search_move_up)
        entry.bind("<Return>", self._search_activate_selected)
        lb.bind("<Double-Button-1>", self._search_activate_selected)
        lb.bind("<ButtonRelease-1>", self._search_activate_selected)
        lb.bind("<Return>", self._search_activate_selected)
        lb.bind("<Escape>", lambda _e: self._close_popups())
        win.bind("<FocusOut>", self._on_popup_focus_out)

        win.update_idletasks()
        hwnd = int(user32.GetParent(int(win.winfo_id())) or int(win.winfo_id()))
        apply_win11_style(hwnd, no_activate=False, dark_mode=self.dark_mode, rounded=True)
        win.focus_force()
        entry.focus_set()
        self._apply_search_filter()

    def _on_popup_focus_out(self, _event=None):
        def check():
            win = self.search_win or self.settings_win
            if win is None:
                return
            try:
                focused = win.focus_get()
                if focused is None:
                    self._close_popups()
            except Exception:
                self._close_popups()
        if self.root:
            self.root.after(140, check)

    def _refresh_search_results_if_needed(self):
        if self.search_win is None or not self.search_source_id:
            return
        tracks = self.hub.get_tracks(self.search_source_id)
        if len(tracks) != self.search_last_tracks_len:
            self._apply_search_filter()

    def _apply_search_filter(self):
        if self.search_listbox is None:
            return
        tracks = self.hub.get_tracks(self.search_source_id)
        self.search_last_tracks_len = len(tracks)
        raw_q = (self.search_query_var.get() if self.search_query_var else "").strip().lower()

        if not raw_q:
            matches = tracks[:200]
            total_matches = len(tracks)
        else:
            num_mode = raw_q.startswith("#")
            num_prefix = raw_q[1:] if num_mode else ""
            terms = [t for t in raw_q.split() if t]
            matches = []
            for tr in tracks:
                pos_str = str(tr["index"] + 1)
                if num_mode and num_prefix:
                    if pos_str.startswith(num_prefix):
                        matches.append(tr)
                    continue
                hay = f"#{pos_str} {tr['title'].lower()} {tr['artist'].lower()}"
                if all(t in hay for t in terms):
                    matches.append(tr)
            total_matches = len(matches)
            matches = matches[:200]

        self.search_filtered = matches
        lb = self.search_listbox
        lb.delete(0, tk.END)
        cur_id = (self.current_source or {}).get("trackId", "")
        for tr in matches:
            prefix = "\u25B6 " if (cur_id and tr["id"] == cur_id) else ""
            artist = f" - {tr['artist']}" if tr["artist"] else ""
            dur = f" ({tr['duration']})" if tr["duration"] else ""
            lb.insert(tk.END, f" {prefix}#{tr['index'] + 1}  {tr['title']}{artist}{dur}")
        if matches:
            lb.selection_set(0)

        if len(tracks) == 0:
            self.search_count_lbl.configure(text="No playlist loaded yet (open a playlist or press Refresh \u21BB)")
        elif total_matches == 0:
            self.search_count_lbl.configure(text=f"0 of {len(tracks)} songs match")
        elif total_matches > len(matches):
            self.search_count_lbl.configure(text=f"Showing first {len(matches)} of {total_matches} matches ({len(tracks)} total)")
        else:
            self.search_count_lbl.configure(text=f"{total_matches} of {len(tracks)} songs  |  Click or Enter to play")

    def _search_move_down(self, _event=None):
        lb = self.search_listbox
        if not lb or lb.size() == 0:
            return "break"
        sel = lb.curselection()
        idx = min(lb.size() - 1, (sel[0] + 1) if sel else 0)
        lb.selection_clear(0, tk.END)
        lb.selection_set(idx)
        lb.see(idx)
        return "break"

    def _search_move_up(self, _event=None):
        lb = self.search_listbox
        if not lb or lb.size() == 0:
            return "break"
        sel = lb.curselection()
        idx = max(0, (sel[0] - 1) if sel else 0)
        lb.selection_clear(0, tk.END)
        lb.selection_set(idx)
        lb.see(idx)
        return "break"

    def _search_activate_selected(self, _event=None):
        lb = self.search_listbox
        if not lb:
            return
        sel = lb.curselection()
        if not sel:
            return
        idx = sel[0]
        if 0 <= idx < len(self.search_filtered):
            tr = self.search_filtered[idx]
            sid = self.search_source_id
            self._close_popups()
            self.hub.enqueue_command(sid, "play-track", {"index": tr["index"], "trackId": tr["id"]})

    # ------------------------------------------------------------------
    # Floating Settings Popover
    # ------------------------------------------------------------------
    def _toggle_settings_popup(self):
        if self.settings_win is not None:
            self._close_popups()
            return
        self._close_popups()

        c = self._palette()
        prefs = self.hub.get_prefs_snapshot()
        src = self.current_source

        win = tk.Toplevel(self.root)
        win.overrideredirect(True)
        win.attributes("-topmost", True)
        win.configure(bg=c["border"])
        self.settings_win = win

        panel = tk.Frame(win, bg=c["panel"], padx=10, pady=8)
        panel.pack(fill="both", expand=True, padx=1, pady=1)

        hdr = tk.Frame(panel, bg=c["panel"])
        hdr.pack(fill="x", pady=(0, 6))
        tk.Label(
            hdr, text="RawShuffle Taskbar Widget",
            bg=c["panel"], fg=c["accent_soft"], font=("Segoe UI Semibold", 9)
        ).pack(side="left")
        close_btn = tk.Label(
            hdr, text="\u2715", bg=c["panel"], fg=c["muted"],
            font=("Segoe UI", 9), cursor="hand2", padx=4
        )
        close_btn.pack(side="right")
        close_btn.bind("<Button-1>", lambda _e: self._close_popups())

        # Quick Toggle RawShuffle ON/OFF for current source
        if src:
            rs_on = bool(src.get("enabled"))
            shuf_btn = tk.Button(
                panel,
                text=("RawShuffle: ON (Click to Turn Off)" if rs_on else "RawShuffle: OFF (Click to Turn On)"),
                bg=c["active_bg"] if rs_on else c["hover"],
                fg=c["accent_soft"] if rs_on else c["fg"],
                activebackground=c["hover"],
                activeforeground=c["fg"],
                relief="flat",
                font=("Segoe UI Semibold", 8),
                cursor="hand2",
                pady=4,
                command=lambda: (self._send_cmd("toggle-shuffle"), self._close_popups()),
            )
            shuf_btn.pack(fill="x", pady=(0, 6))

        var_hide_tab = tk.BooleanVar(value=prefs["hide_on_playing_tab"])
        var_hide_fs = tk.BooleanVar(value=prefs["hide_in_fullscreen"])
        var_hide_pip = tk.BooleanVar(value=prefs.get("hide_on_pip", False))
        var_show_time = tk.BooleanVar(value=prefs["show_elapsed_time"])
        var_compact = tk.BooleanVar(value=prefs["compact_mode"])

        def save_toggles():
            self.hub.configure(
                hide_on_playing_tab=var_hide_tab.get(),
                hide_in_fullscreen=var_hide_fs.get(),
                hide_on_pip=var_hide_pip.get(),
                show_elapsed_time=var_show_time.get(),
                compact_mode=var_compact.get(),
            )
            self._persist_prefs()
            self.hub.broadcast_command("sync-widget-prefs", {
                "hideOnPlayingTab": var_hide_tab.get(),
                "hideInFullscreen": var_hide_fs.get(),
                "hideOnPip": var_hide_pip.get(),
                "showElapsedTime": var_show_time.get(),
                "compactMode": var_compact.get(),
            })

        for text, var in (
            ("Compact mode (narrower for smaller taskbars)", var_compact),
            ("Hide when on playing tab / Spotify window", var_hide_tab),
            ("Auto-hide during fullscreen games / videos", var_hide_fs),
            ("Hide when Picture-in-Picture is open", var_hide_pip),
            ("Show elapsed & total track time", var_show_time),
        ):
            cb = tk.Checkbutton(
                panel,
                text=text,
                variable=var,
                command=save_toggles,
                bg=c["panel"],
                fg=c["fg"],
                selectcolor=c["input_bg"],
                activebackground=c["panel"],
                activeforeground=c["fg"],
                font=("Segoe UI", 8),
                anchor="w",
                cursor="hand2",
            )
            cb.pack(fill="x", pady=1)

        # Multi-source switcher when more than 1 player is active
        if len(self.all_sources) > 1:
            tk.Label(
                panel, text="Active Source:", bg=c["panel"], fg=c["muted"],
                font=("Segoe UI", 8), anchor="w"
            ).pack(fill="x", pady=(6, 2))
            src_row = tk.Frame(panel, bg=c["panel"])
            src_row.pack(fill="x", pady=(0, 4))
            for s_item in self.all_sources[:4]:
                sid = s_item["sourceId"]
                is_cur = src and src["sourceId"] == sid
                lbl_txt = self._platform_label(s_item)
                b = tk.Button(
                    src_row,
                    text=lbl_txt,
                    bg=c["active_bg"] if is_cur else c["hover"],
                    fg=c["accent_soft"] if is_cur else c["fg"],
                    relief="flat",
                    font=("Segoe UI", 8),
                    cursor="hand2",
                    padx=6,
                    pady=2,
                    command=lambda target_sid=sid: (
                        self.hub.configure(pinned_source_id=target_sid),
                        self._close_popups(),
                    ),
                )
                b.pack(side="left", padx=(0, 4))

        # Action footer
        foot = tk.Frame(panel, bg=c["panel"])
        foot.pack(fill="x", pady=(6, 0))

        def reset_pos():
            self.hub.configure(x_offset_from_right=None)
            self._persist_prefs()
            self._close_popups()

        tk.Button(
            foot, text="Reset Position", bg=c["hover"], fg=c["fg"],
            relief="flat", font=("Segoe UI", 8), cursor="hand2", padx=8, pady=3,
            command=reset_pos
        ).pack(side="left")

        if src:
            tk.Button(
                foot, text="Focus Player", bg=c["hover"], fg=c["fg"],
                relief="flat", font=("Segoe UI", 8), cursor="hand2", padx=8, pady=3,
                command=lambda: (self._close_popups(), self._focus_active_source())
            ).pack(side="left", padx=(6, 0))

            tk.Button(
                foot, text="Open Settings", bg=c["hover"], fg=c["accent_soft"],
                relief="flat", font=("Segoe UI", 8), cursor="hand2", padx=8, pady=3,
                command=lambda: (self._send_cmd("open-settings"), self._close_popups())
            ).pack(side="right")

        # Turn Off Widget button (turns off the setting in RawShuffle extension too!)
        def turn_off_widget():
            self._close_popups()
            self.hub.configure(enabled=False, standalone_mode=False)
            self.hub.broadcast_command("disable-taskbar-widget")

        tk.Button(
            panel,
            text="Turn Off Taskbar Widget",
            bg="#3b1d26" if self.dark_mode else "#fee2e2",
            fg="#fca5a5" if self.dark_mode else "#b91c1c",
            activebackground="#4c1d2b" if self.dark_mode else "#fecaca",
            activeforeground="#fecaca" if self.dark_mode else "#991b1b",
            relief="flat",
            font=("Segoe UI Semibold", 8),
            cursor="hand2",
            pady=4,
            command=turn_off_widget,
        ).pack(fill="x", pady=(8, 0))

        win.update_idletasks()
        pop_w = max(295, win.winfo_reqwidth())
        pop_h = win.winfo_reqheight()
        _, _, screen_w, _ = get_taskbar_geometry()
        px = max(8, min(self.root.winfo_rootx() + self.pill_w - pop_w, screen_w - pop_w - 8))
        py = max(8, self.root.winfo_rooty() - pop_h - 8)
        win.geometry(f"{pop_w}x{pop_h}+{px}+{py}")

        hwnd = int(user32.GetParent(int(win.winfo_id())) or int(win.winfo_id()))
        apply_win11_style(hwnd, no_activate=False, dark_mode=self.dark_mode, rounded=True)
        win.focus_force()
        win.bind("<Escape>", lambda _e: self._close_popups())
        win.bind("<FocusOut>", self._on_popup_focus_out)
