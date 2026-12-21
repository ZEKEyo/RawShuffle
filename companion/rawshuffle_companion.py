#!/usr/bin/env python3
r"""
RawShuffle Windows Companion (Background Hotkeys + Discord Rich Presence)
- Zero third-party dependencies (Python 3 standard library + Windows user32/kernel32).
- Modular & independent:
  1) Background Hotkeys: Supports almost any keyboard + mouse combo globally using
     user32.RegisterHotKey() + targeted GetAsyncKeyState() ONLY for configured bindings
     (zero WH_KEYBOARD_LL / WH_MOUSE_LL hooks). Completely dormant when disabled!
  2) Discord Rich Presence: Connects locally to the installed Discord desktop client via
     Windows Named Pipe (\\.\pipe\discord-ipc-0..9) to display "Listening to YouTube" /
     "Listening to YouTube Music" (activity type 2) with live progress bar, corner
     "via RawShuffle" badge, and timestamped "Listen Along" button.
- Zero internet connections, zero Discord login/tokens, zero telemetry.
"""
import ctypes
from ctypes import wintypes
import importlib.util
import json
import os
import re
import struct
import sys
import threading
import time
import urllib.parse
import uuid
try:
    import winreg
except ImportError:
    winreg = None

MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
MOD_SHIFT = 0x0004
MOD_WIN = 0x0008
MOD_NOREPEAT = 0x4000
WM_HOTKEY = 0x0312
WM_QUIT = 0x0012
WM_RELOAD_HOTKEYS = 0x8001  # WM_APP + 1

# Optional default Discord Application IDs (paste your permanent Discord Developer Portal
# Application IDs named "YouTube" and "YouTube Music" here before public distribution,
# or enter them directly in the RawShuffle popup under Discord Rich Presence -> App IDs).
DEFAULT_YT_APP_ID = "1581646881447223368"
DEFAULT_YTM_APP_ID = "1581646950430675119"
RAWSHUFFLE_BADGE_URL = "https://raw.githubusercontent.com/ZEKEyo/RawShuffle/main/mobile/ios-app/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png"

CONFIG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")

MOUSE_VKS = {0x01, 0x02, 0x04, 0x05, 0x06}

MOD_VKS = {
    "CTRL": (0x11,),        # VK_CONTROL
    "ALT": (0x12,),         # VK_MENU
    "SHIFT": (0x10,),       # VK_SHIFT
    "WIN": (0x5B, 0x5C),    # VK_LWIN / VK_RWIN
}

VK_MAP = {
    # Mouse buttons
    "LEFTCLICK": 0x01, "MOUSE1": 0x01, "LBUTTON": 0x01, "LMB": 0x01,
    "RIGHTCLICK": 0x02, "MOUSE2": 0x02, "RBUTTON": 0x02, "RMB": 0x02,
    "MIDDLECLICK": 0x04, "MOUSE3": 0x04, "MBUTTON": 0x04, "MMB": 0x04,
    "MOUSE4": 0x05, "XBUTTON1": 0x05, "MOUSEBACK": 0x05,
    "MOUSE5": 0x06, "XBUTTON2": 0x06, "MOUSEFORWARD": 0x06,

    # Function keys F1-F24
    **{f"F{i}": 0x6F + i for i in range(1, 25)},

    # Letters A-Z & Digits 0-9
    **{chr(c): c for c in range(ord("A"), ord("Z") + 1)},
    **{str(d): 0x30 + d for d in range(10)},

    # Numpad
    **{f"NUMPAD{d}": 0x60 + d for d in range(10)},
    "NUMPAD*": 0x6A, "NUMPADMULTIPLY": 0x6A,
    "NUMPAD+": 0x6B, "NUMPADADD": 0x6B,
    "NUMPAD-": 0x6D, "NUMPADSUBTRACT": 0x6D,
    "NUMPAD.": 0x6E, "NUMPADDECIMAL": 0x6E,
    "NUMPAD/": 0x6F, "NUMPADDIVIDE": 0x6F,
    "NUMPADENTER": 0x0D,

    # Navigation & special keys
    "BACKSPACE": 0x08, "TAB": 0x09, "ENTER": 0x0D, "RETURN": 0x0D,
    "PAUSE": 0x13, "CAPSLOCK": 0x14, "ESCAPE": 0x1B, "ESC": 0x1B,
    "SPACE": 0x20, "SPACEBAR": 0x20,
    "PAGEUP": 0x21, "PGUP": 0x21, "PAGEDOWN": 0x22, "PGDN": 0x22,
    "END": 0x23, "HOME": 0x24,
    "LEFT": 0x25, "ARROWLEFT": 0x25,
    "UP": 0x26, "ARROWUP": 0x26,
    "RIGHT": 0x27, "ARROWRIGHT": 0x27,
    "DOWN": 0x28, "ARROWDOWN": 0x28,
    "PRINTSCREEN": 0x2C, "INSERT": 0x2D, "INS": 0x2D, "DELETE": 0x2E, "DEL": 0x2E,
    "NUMLOCK": 0x90, "SCROLLLOCK": 0x91,

    # US OEM punctuation
    ";": 0xBA, "SEMICOLON": 0xBA,
    "=": 0xBB, "EQUAL": 0xBB,
    ",": 0xBC, "COMMA": 0xBC,
    "-": 0xBD, "MINUS": 0xBD,
    ".": 0xBE, "PERIOD": 0xBE,
    "/": 0xBF, "SLASH": 0xBF,
    "`": 0xC0, "BACKQUOTE": 0xC0,
    "[": 0xDB, "BRACKETLEFT": 0xDB,
    "\\": 0xDC, "BACKSLASH": 0xDC,
    "]": 0xDD, "BRACKETRIGHT": 0xDD,
    "'": 0xDE, "QUOTE": 0xDE,

    # Media & Volume keys
    "VOLUMEMUTE": 0xAD, "VOLUME_MUTE": 0xAD,
    "VOLUMEDOWN": 0xAE, "VOLUME_DOWN": 0xAE,
    "VOLUMEUP": 0xAF, "VOLUME_UP": 0xAF,
    "MEDIANEXT": 0xB0, "MEDIA_NEXT": 0xB0, "MEDIATRACKNEXT": 0xB0,
    "MEDIAPREV": 0xB1, "MEDIA_PREV": 0xB1, "MEDIATRACKPREVIOUS": 0xB1,
    "MEDIASTOP": 0xB2, "MEDIA_STOP": 0xB2,
    "MEDIAPLAYPAUSE": 0xB3, "MEDIA_PLAY_PAUSE": 0xB3,
}

ACTION_IDS = {
    1: "prev-track",
    2: "toggle-pause",
    3: "next-track",
    4: "toggle-shuffle"
}

# Discord IPC opcodes
IPC_OP_HANDSHAKE = 0
IPC_OP_FRAME = 1
IPC_OP_CLOSE = 2
IPC_OP_PING = 3
IPC_OP_PONG = 4

write_lock = threading.Lock()
config_lock = threading.Lock()


def send_native_message(obj):
    encoded = json.dumps(obj).encode("utf-8")
    with write_lock:
        sys.stdout.buffer.write(struct.pack("<I", len(encoded)))
        sys.stdout.buffer.write(encoded)
        sys.stdout.buffer.flush()


MAX_NATIVE_MSG_BYTES = 1024 * 1024  # 1 MB cap prevents memory DoS on malformed frames
VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
ALLOWED_THUMBNAIL_HOSTS = {
    "i.ytimg.com",
    "i9.ytimg.com",
    "lh3.googleusercontent.com",
    "yt3.ggpht.com",
    "yt3.googleusercontent.com",
}


def _read_stdin_exact(n_bytes):
    chunks = []
    remaining = n_bytes
    while remaining > 0:
        chunk = sys.stdin.buffer.read(remaining)
        if not chunk:
            return None
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def read_native_message():
    raw_len = _read_stdin_exact(4)
    if not raw_len:
        return None
    msg_len = struct.unpack("<I", raw_len)[0]
    if msg_len == 0 or msg_len > MAX_NATIVE_MSG_BYTES:
        return None
    data = _read_stdin_exact(msg_len)
    if not data:
        return None
    return json.loads(data.decode("utf-8"))


def sanitize_thumbnail_url(raw_url, video_id):
    fallback = f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"
    s = str(raw_url or "").strip()
    if not s or len(s) > 256:
        return fallback
    try:
        parsed = urllib.parse.urlparse(s)
        if parsed.scheme == "https" and (parsed.hostname or "").lower() in ALLOWED_THUMBNAIL_HOSTS:
            return s
    except Exception:
        pass
    return fallback


def split_combo_tokens(hotkey_str):
    if not hotkey_str or not isinstance(hotkey_str, str):
        return []
    safe = hotkey_str.strip()
    if not safe:
        return []
    lowered_markers = safe
    for variant in ("Numpad+", "NUMPAD+", "numpad+"):
        lowered_markers = lowered_markers.replace(variant, "__RS_NUMPAD_ADD__")
    parts = [p.replace("__RS_NUMPAD_ADD__", "NUMPAD+").strip().upper() for p in lowered_markers.split("+")]
    return [p for p in parts if p]


def parse_hotkey(hotkey_str):
    tokens = split_combo_tokens(hotkey_str)
    if not tokens:
        return None

    mods = set()
    mod_flags = MOD_NOREPEAT
    vks = []
    has_mouse = False
    has_wheel = False

    for tok in tokens:
        if tok in ("CTRL", "CONTROL"):
            mods.add("CTRL")
            mod_flags |= MOD_CONTROL
        elif tok in ("ALT", "OPTION", "MENU"):
            mods.add("ALT")
            mod_flags |= MOD_ALT
        elif tok == "SHIFT":
            mods.add("SHIFT")
            mod_flags |= MOD_SHIFT
        elif tok in ("WIN", "META", "SUPER", "COMMAND", "CMD"):
            mods.add("WIN")
            mod_flags |= MOD_WIN
        elif tok in ("WHEELUP", "WHEELDOWN"):
            has_wheel = True
        elif tok in VK_MAP:
            vk = VK_MAP[tok]
            if vk not in vks:
                vks.append(vk)
            if vk in MOUSE_VKS:
                has_mouse = True

    if has_wheel or not vks:
        return None
    if len(vks) == 1 and vks[0] == 0x01 and not mods:
        return None

    can_register = (len(mods) >= 1 and len(vks) == 1 and not has_mouse)
    return {
        "mods": mods,
        "mod_flags": mod_flags,
        "vks": vks,
        "has_mouse": has_mouse,
        "has_wheel": has_wheel,
        "can_register_hotkey": can_register,
        "total_size": len(mods) + len(vks),
    }


def sanitize_discord_str(text, fallback="", max_len=128):
    s = str(text or "").replace("\r", " ").replace("\n", " ").strip()
    if not s:
        s = fallback
    if not s:
        return None
    if len(s) > max_len:
        s = s[: max_len - 1].rstrip() + "…"
    # Discord IPC rejects strings shorter than 2 characters in details/state/assets text
    if len(s) == 1:
        s = s + " "
    return s


def sanitize_app_id(raw_id):
    s = str(raw_id or "").strip()
    return s if s.isdigit() and 16 <= len(s) <= 22 else ""


def build_discord_activity_payload(track_data):
    """Builds a clean Discord Rich Presence 'Listening to...' (type 2) activity dict."""
    if not track_data or not isinstance(track_data, dict):
        return None

    video_id = str(track_data.get("videoId") or "").strip()
    if not VIDEO_ID_RE.match(video_id):
        return None

    platform = "ytmusic" if track_data.get("platform") == "ytmusic" else "youtube"
    platform_label = "YouTube Music" if platform == "ytmusic" else "YouTube"

    title = sanitize_discord_str(track_data.get("title"), fallback=platform_label, max_len=128)
    artist_confident = bool(track_data.get("artistConfident", False))
    raw_artist = str(track_data.get("artist") or "").strip()
    artist = sanitize_discord_str(raw_artist if artist_confident else platform_label, fallback=platform_label, max_len=128)

    raw_sdt = track_data.get("statusDisplayType")
    if isinstance(raw_sdt, int) and raw_sdt in (0, 1, 2):
        status_display_type = raw_sdt
    else:
        status_display_type = 1 if (artist_confident and raw_artist) else 0

    thumbnail = sanitize_thumbnail_url(track_data.get("thumbnail"), video_id)

    large_text_raw = track_data.get("album") or f"{platform_label} · via RawShuffle"
    if track_data.get("showPlaylistInfo"):
        pl_title = str(track_data.get("playlistTitle") or "").strip()
        try:
            pl_idx = max(0, int(track_data.get("playlistIndex") or 0))
        except Exception:
            pl_idx = 0
        try:
            pl_tot = max(0, int(track_data.get("playlistTotal") or 0))
        except Exception:
            pl_tot = 0

        if pl_title and pl_idx > 0 and pl_tot > 0:
            suffix = f" (#{pl_idx:,}/{pl_tot:,})"
            max_title = max(12, 128 - len("Playlist: ") - len(suffix))
            if len(pl_title) > max_title:
                pl_title = pl_title[: max_title - 1].rstrip() + "…"
            large_text_raw = f"Playlist: {pl_title}{suffix}"
        elif pl_title and pl_tot > 0:
            suffix = f" ({pl_tot:,} songs)"
            max_title = max(12, 128 - len("Playlist: ") - len(suffix))
            if len(pl_title) > max_title:
                pl_title = pl_title[: max_title - 1].rstrip() + "…"
            large_text_raw = f"Playlist: {pl_title}{suffix}"
        elif pl_title:
            large_text_raw = f"Playlist: {pl_title}"
        elif pl_idx > 0 and pl_tot > 0:
            large_text_raw = f"Playlist (#{pl_idx:,}/{pl_tot:,})"

    activity = {
        "type": 2,  # Listening
        "status_display_type": status_display_type,
        "details": title,
        "state": artist,
        "assets": {
            "large_image": thumbnail[:256],
            "large_text": sanitize_discord_str(
                large_text_raw,
                fallback=platform_label,
                max_len=128
            ),
            "small_image": RAWSHUFFLE_BADGE_URL,
            "small_text": "via RawShuffle",
        },
    }

    now_sec = int(time.time())
    cur_time = track_data.get("currentTime")
    duration = track_data.get("duration")
    is_live = bool(track_data.get("isLive"))

    try:
        cur_sec = max(0, int(float(cur_time or 0)))
    except Exception:
        cur_sec = 0

    try:
        dur_sec = max(0, int(float(duration or 0)))
    except Exception:
        dur_sec = 0

    anchored_start = track_data.get("anchoredStartEpoch")
    if isinstance(anchored_start, (int, float)) and anchored_start > 0:
        start_epoch = max(1, int(anchored_start))
    else:
        start_epoch = max(1, now_sec - cur_sec)

    if is_live or dur_sec <= 0:
        activity["timestamps"] = {"start": start_epoch}
    else:
        end_epoch = start_epoch + dur_sec
        if end_epoch > start_epoch:
            activity["timestamps"] = {"start": start_epoch, "end": end_epoch}

    if track_data.get("showListenAlong", True):
        if is_live:
            watch_url = (
                f"https://music.youtube.com/watch?v={video_id}"
                if platform == "ytmusic"
                else f"https://youtu.be/{video_id}"
            )
        else:
            start_at = max(1, cur_sec)
            if platform == "ytmusic":
                watch_url = f"https://music.youtube.com/watch?v={video_id}&t={start_at}"
            else:
                watch_url = f"https://youtu.be/{video_id}?t={start_at}"
        activity["buttons"] = [
            {"label": "Listen Along", "url": watch_url[:512]}
        ]

    return activity


def pack_ipc_frame(opcode, payload_obj):
    data = json.dumps(payload_obj, separators=(",", ":")).encode("utf-8")
    return struct.pack("<II", opcode, len(data)) + data


class DiscordIPCClient:
    """Pure-Python Win32 Named Pipe client for Discord Desktop Rich Presence."""

    INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value
    GENERIC_READ = 0x80000000
    GENERIC_WRITE = 0x40000000
    OPEN_EXISTING = 3

    def __init__(self):
        self.handle = None
        self.client_id = ""
        self.lock = threading.Lock()
        self.last_error = ""
        self.connected = False
        self._kernel32 = None
        if sys.platform == "win32":
            k32 = ctypes.windll.kernel32
            k32.CreateFileW.argtypes = [
                wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE
            ]
            k32.CreateFileW.restype = wintypes.HANDLE
            k32.WriteFile.argtypes = [
                wintypes.HANDLE, wintypes.LPCVOID, wintypes.DWORD,
                ctypes.POINTER(wintypes.DWORD), wintypes.LPVOID
            ]
            k32.WriteFile.restype = wintypes.BOOL
            k32.ReadFile.argtypes = [
                wintypes.HANDLE, wintypes.LPVOID, wintypes.DWORD,
                ctypes.POINTER(wintypes.DWORD), wintypes.LPVOID
            ]
            k32.ReadFile.restype = wintypes.BOOL
            k32.CloseHandle.argtypes = [wintypes.HANDLE]
            k32.CloseHandle.restype = wintypes.BOOL
            self._kernel32 = k32

    def _close_locked(self):
        if self.handle is not None and self._kernel32 is not None:
            try:
                self._kernel32.CloseHandle(self.handle)
            except Exception:
                pass
        self.handle = None
        self.client_id = ""
        self.connected = False

    def close(self):
        with self.lock:
            self._close_locked()

    def _write_exact_locked(self, raw_bytes):
        if self.handle is None:
            raise OSError("Pipe not open")
        written = wintypes.DWORD(0)
        ok = self._kernel32.WriteFile(
            self.handle, raw_bytes, len(raw_bytes), ctypes.byref(written), None
        )
        if not ok or written.value != len(raw_bytes):
            raise OSError("Discord IPC write failed")

    def _read_exact_locked(self, n_bytes):
        if self.handle is None:
            raise OSError("Pipe not open")
        chunks = []
        remaining = n_bytes
        while remaining > 0:
            buf = ctypes.create_string_buffer(remaining)
            read_n = wintypes.DWORD(0)
            ok = self._kernel32.ReadFile(
                self.handle, buf, remaining, ctypes.byref(read_n), None
            )
            if not ok or read_n.value == 0:
                raise OSError("Discord IPC read closed")
            chunks.append(buf.raw[: read_n.value])
            remaining -= read_n.value
        return b"".join(chunks)

    def _recv_frame_locked(self):
        header = self._read_exact_locked(8)
        op, length = struct.unpack("<II", header)
        if length > 2 * 1024 * 1024:
            raise OSError("Discord IPC frame too large")
        body = self._read_exact_locked(length) if length > 0 else b"{}"
        try:
            return op, json.loads(body.decode("utf-8"))
        except Exception:
            return op, {}

    def _connect_locked(self, client_id):
        if sys.platform != "win32" or self._kernel32 is None:
            self.last_error = "Windows only"
            return False

        if self.handle is not None and self.client_id == client_id and self.connected:
            return True

        self._close_locked()

        for idx in range(10):
            pipe_path = f"\\\\.\\pipe\\discord-ipc-{idx}"
            h = self._kernel32.CreateFileW(
                pipe_path,
                self.GENERIC_READ | self.GENERIC_WRITE,
                0,
                None,
                self.OPEN_EXISTING,
                0,
                None,
            )
            if h == self.INVALID_HANDLE_VALUE or not h:
                continue

            self.handle = h
            try:
                self._write_exact_locked(
                    pack_ipc_frame(IPC_OP_HANDSHAKE, {"v": 1, "client_id": client_id})
                )
                op, resp = self._recv_frame_locked()
                if op == IPC_OP_CLOSE:
                    msg = resp.get("message") or "Invalid Discord Application ID"
                    self.last_error = msg
                    self._close_locked()
                    return False
                if op == IPC_OP_FRAME and resp.get("evt") == "READY":
                    self.client_id = client_id
                    self.connected = True
                    self.last_error = ""
                    return True
                self.last_error = resp.get("data", {}).get("message") or "Discord handshake failed"
                self._close_locked()
            except Exception as exc:
                self.last_error = str(exc)
                self._close_locked()

        if not self.last_error:
            self.last_error = "Discord desktop app not running"
        return False

    def set_activity(self, client_id, activity_dict):
        with self.lock:
            if not client_id:
                self._close_locked()
                self.last_error = "Discord App ID not configured"
                return False, self.last_error

            for attempt in range(2):
                if not self._connect_locked(client_id):
                    return False, self.last_error
                try:
                    frame = pack_ipc_frame(
                        IPC_OP_FRAME,
                        {
                            "cmd": "SET_ACTIVITY",
                            "args": {
                                "pid": os.getpid(),
                                "activity": activity_dict,
                            },
                            "nonce": str(uuid.uuid4()),
                        },
                    )
                    self._write_exact_locked(frame)
                    op, resp = self._recv_frame_locked()
                    if op == IPC_OP_PING:
                        self._write_exact_locked(pack_ipc_frame(IPC_OP_PONG, resp))
                        op, resp = self._recv_frame_locked()
                    if op == IPC_OP_CLOSE:
                        self.last_error = resp.get("message") or "Discord closed connection"
                        self._close_locked()
                        continue
                    if resp.get("evt") == "ERROR":
                        err_msg = resp.get("data", {}).get("message") or "Discord rejected activity"
                        if "status_display_type" in activity_dict and attempt == 0:
                            activity_dict = {k: v for k, v in activity_dict.items() if k != "status_display_type"}
                            continue
                        self.last_error = err_msg
                        return False, self.last_error
                    self.last_error = ""
                    return True, ""
                except Exception as exc:
                    self.last_error = str(exc)
                    self._close_locked()
                    if attempt == 0:
                        continue
            return False, self.last_error or "Could not update Discord presence"

    def clear_activity(self):
        with self.lock:
            if self.handle is None or not self.connected:
                return True
            try:
                frame = pack_ipc_frame(
                    IPC_OP_FRAME,
                    {
                        "cmd": "SET_ACTIVITY",
                        "args": {
                            "pid": os.getpid(),
                            "activity": None,
                        },
                        "nonce": str(uuid.uuid4()),
                    },
                )
                self._write_exact_locked(frame)
                self._recv_frame_locked()
            except Exception:
                self._close_locked()
            return True



# ---------------------------------------------------------------------------
# Zero-OpenProcess Game Priority Detector (100% Read-Only Windows APIs)
# - NEVER calls OpenProcess, ReadProcessMemory, or installs any OS hooks.
# - Uses CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS) + EnumWindows +
#   HKCU\System\GameConfigStore\Children + SHQueryUserNotificationState().
# - Ensures running games (e.g. Valorant, CS2, Minecraft, CoD, Steam/Epic/Riot)
#   ALWAYS take priority over YouTube / YouTube Music Discord Rich Presence.
# ---------------------------------------------------------------------------
NON_GAME_EXES = {
    # Browsers
    "chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "vivaldi.exe",
    "opera.exe", "opera_gx.exe", "waterfox.exe", "librewolf.exe", "arc.exe",
    "zen.exe", "tor.exe", "iexplore.exe", "zephium-desktop.exe",
    # Chat, Media, Streaming, Recording
    "discord.exe", "discordptb.exe", "discordcanary.exe", "spotify.exe",
    "vlc.exe", "mpv.exe", "mpc-hc64.exe", "mpc-be64.exe", "wmplayer.exe",
    "obs64.exe", "obs32.exe", "streamlabs obs.exe", "medal.exe", "medalencoder.exe",
    "overwolf.exe", "overwolfbrowser.exe", "overwolfhelper.exe",
    "geforceexperience.exe", "nvidia app.exe", "nvidiaapp.exe", "nvidia share.exe",
    "nvidia overlay.exe", "nvidia broadcast.exe", "nvcontainer.exe",
    # Game Launchers (not games themselves)
    "steam.exe", "steamwebhelper.exe", "epicgameslauncher.exe", "epicwebhelper.exe",
    "riotclientservices.exe", "riotclientux.exe", "riotclientuxrender.exe",
    "battle.net.exe", "eadesktop.exe", "eabackgroundservice.exe", "origin.exe",
    "ubisoftconnect.exe", "upc.exe", "goggalaxy.exe", "galaxyclient.exe",
    "playnite.desktopapp.exe", "xboxpcapp.exe", "xboxapp.exe", "gamingservices.exe",
    "minecraft.exe", "prismlauncher.exe", "multimc.exe", "curseforge.exe",
    "modrinth app.exe", "atlauncher.exe", "gdlauncher.exe", "lunar client.exe",
    "badlion client.exe", "feather launcher.exe",
    # Desktop, Dev Tools, System & Peripherals
    "explorer.exe", "code.exe", "devenv.exe", "idea64.exe", "pycharm64.exe",
    "webstorm64.exe", "rider64.exe", "cursor.exe", "antigravity.exe",
    "windowsterminal.exe", "cmd.exe", "powershell.exe", "pwsh.exe",
    "python.exe", "pythonw.exe", "wallpaper32.exe", "wallpaper64.exe",
    "lively.exe", "blender.exe", "photoshop.exe", "premiere pro.exe",
    "afterfx.exe", "resolve.exe", "audacity.exe", "notepad.exe", "notepad++.exe",
    "taskmgr.exe", "applicationframehost.exe", "systemsettings.exe",
    "searchhost.exe", "textinputhost.exe", "shellexperiencehost.exe",
    "startmenuexperiencehost.exe", "lockapp.exe", "gamebar.exe",
    "gamebarftserver.exe", "radeonsoftware.exe", "amdrsserv.exe",
    "lghub.exe", "lghub_agent.exe", "razercentral.exe", "razersynapse3.exe",
    "synapse3.exe", "icue.exe", "wootility.exe", "scrcpy.exe", "adb.exe",
    "msiafterburner.exe", "rtss.exe", "vgc.exe", "vgtray.exe",
    "easyanticheat.exe", "easyanticheat_eos.exe", "beservice.exe",
    "faceitclient.exe", "faceit.exe", "slack.exe", "teams.exe", "zoom.exe",
    "telegram.exe", "whatsapp.exe", "notion.exe", "obsidian.exe",
}

NON_GAME_EXE_PREFIXES = (
    "powertoys.", "nvidia", "razer", "lghub", "steelseries", "voicemeeter",
    "autohotkey", "discord", "steamweb", "epicweb", "riotclient", "overwolf",
    "microsoftedge", "webview", "msedge", "windows", "runtimebroker",
)

GAME_WINDOW_CLASSES = {
    "unrealwindow",          # Valorant, Fortnite, Rocket League, Marvel Rivals, PUBG, Palworld, etc.
    "unitywndclass",         # Tarkov, Rust, Genshin, Lethal Company, Hollow Knight, etc.
    "valve001",              # CS2, TF2, Dota 2, Half-Life, Portal
    "respawn001",            # Apex Legends, Titanfall 2
    "riotwindowclass",       # League of Legends
    "tankwindowclass",       # Overwatch 2
    "gxwindowclass",         # World of Warcraft
    "gxwindowclassd3d",      # Blizzard D3D titles
    "cryengine",             # Hunt: Showdown, Kingdom Come, Crysis
    "frostbite",             # Battlefield, Star Wars Battlefront, Need for Speed
    "grcwindow",             # GTA V, Red Dead Redemption 2
    "codblackops",           # Call of Duty: Black Ops series
    "iw8",                   # Call of Duty MW/Warzone
    "direct3dwindowclass",   # DirectX game titles
    "reengine",              # Resident Evil, Monster Hunter
}

KNOWN_GAME_EXES = {
    "valorant-win64-shipping.exe", "valorant.exe",
    "cs2.exe", "csgo.exe", "dota2.exe", "tf_win64.exe", "hl2.exe", "deadlock.exe",
    "r5apex.exe", "r5apex_dx12.exe", "left4dead2.exe", "gmod.exe",
    "blackops3.exe", "cod.exe", "modernwarfare.exe", "blackops4.exe", "bo6.exe",
    "league of legends.exe", "overwatch.exe", "wow.exe", "wowclassic.exe",
    "diablo iv.exe", "hearthstone.exe", "sc2_x64.exe",
    "fortniteclient-win64-shipping.exe", "rocketleague.exe",
    "minecraft.windows.exe", "rainbowsix.exe", "rainbowsix_vulkan.exe", "rainbowsix_dx11.exe",
    "gtav.exe", "gta5.exe", "gta5_enhanced.exe", "rdr2.exe",
    "eldenring.exe", "sekiro.exe", "darksoulsiii.exe", "armoredcore6.exe",
    "cyberpunk2077.exe", "witcher3.exe", "bg3.exe", "bg3_dx11.exe",
    "helldivers2.exe", "destiny2.exe", "warframe.x64.exe",
    "pathofexile.exe", "pathofexile_x64.exe", "pathofexilesteam.exe", "pathofexile2.exe",
    "escapefromtarkov.exe", "rustclient.exe", "dayz_x64.exe", "tslgame.exe",
    "genshinimpact.exe", "starrail.exe", "zenlesszonezero.exe", "wuthering waves.exe",
    "robloxplayerbeta.exe", "terraria.exe", "stardew valley.exe", "factorio.exe",
    "rimworldwin64.exe", "hollow_knight.exe", "celeste.exe", "hades.exe", "hades2.exe",
    "balatro.exe", "discovery.exe", "runelite.exe", "osclient.exe",
    "ffxiv_dx11.exe", "lostark.exe", "newworld.exe", "enshrouded.exe", "valheim.exe",
    "subnautica.exe", "skyrimse.exe", "fallout4.exe", "starfield.exe",
    "monsterhunterworld.exe", "monsterhunterwilds.exe", "streetfighter6.exe",
    "fc24.exe", "fc25.exe", "nba2k25.exe", "forzahorizon5.exe", "acs.exe",
    "bf2042.exe", "bf1.exe", "bfv.exe", "starwarsbattlefrontii.exe",
    "haloinfinite.exe", "doometernalx64vk.exe", "doomx64vk.exe",
    "deadbydaylight-win64-shipping.exe", "marvel-win64-shipping.exe",
    "palworld-win64-shipping.exe", "liesofp-win64-shipping.exe",
    "b1-win64-shipping.exe", "mcc-win64-shipping.exe",
}

NON_GAME_PATH_FRAGMENTS = (
    "\\windows\\", "\\google\\chrome\\", "\\mozilla firefox\\", "\\microsoft\\edge\\",
    "\\bravesoftware\\", "\\vivaldi\\", "\\opera\\", "\\discord\\", "\\spotify\\",
    "\\obs-studio\\", "\\streamlabs\\", "\\microsoft vs code\\", "\\jetbrains\\",
    "\\python", "\\nodejs\\", "\\nvidia corporation\\", "\\amd\\", "\\razer\\",
    "\\lghub\\", "\\corsair\\", "\\overwolf\\", "\\wallpaper_engine\\",
)

FRIENDLY_GAME_NAMES = {
    "valorant-win64-shipping.exe": "VALORANT",
    "valorant.exe": "VALORANT",
    "cs2.exe": "Counter-Strike 2",
    "blackops3.exe": "Call of Duty: Black Ops III",
    "javaw.exe": "Minecraft",
    "java.exe": "Minecraft",
    "minecraft.windows.exe": "Minecraft",
    "r5apex.exe": "Apex Legends",
    "r5apex_dx12.exe": "Apex Legends",
    "league of legends.exe": "League of Legends",
    "fortniteclient-win64-shipping.exe": "Fortnite",
    "rocketleague.exe": "Rocket League",
    "overwatch.exe": "Overwatch 2",
    "marvel-win64-shipping.exe": "Marvel Rivals",
    "warframe.x64.exe": "Warframe",
}


def is_excluded_non_game_exe(exe_lower):
    if not exe_lower:
        return True
    if exe_lower in NON_GAME_EXES:
        return True
    for pref in NON_GAME_EXE_PREFIXES:
        if exe_lower.startswith(pref):
            return True
    return False


def format_game_label(exe_lower, window_title=""):
    if exe_lower in FRIENDLY_GAME_NAMES:
        return FRIENDLY_GAME_NAMES[exe_lower]
    clean_title = str(window_title or "").strip()
    if clean_title and len(clean_title) <= 42:
        return clean_title
    stem = exe_lower[:-4] if exe_lower.endswith(".exe") else exe_lower
    stem = stem.replace("-win64-shipping", "").replace("-wingdk-shipping", "").replace("_x64", "")
    return stem.replace("_", " ").replace("-", " ").strip().title() or "Game"


def is_game_window_match(exe_lower, class_lower, window_title="", dynamic_game_exes=None):
    """Pure classification helper (unit-testable cross-platform)."""
    if is_excluded_non_game_exe(exe_lower):
        return False
    if exe_lower in ("javaw.exe", "java.exe"):
        return class_lower in ("glfw30", "lwjgl")
    if class_lower in GAME_WINDOW_CLASSES:
        return True
    if exe_lower in KNOWN_GAME_EXES:
        return True
    if exe_lower.endswith("-win64-shipping.exe") or exe_lower.endswith("-wingdk-shipping.exe"):
        return True
    if dynamic_game_exes and exe_lower in dynamic_game_exes:
        return True
    return False


class _PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("cntUsage", wintypes.DWORD),
        ("th32ProcessID", wintypes.DWORD),
        ("th32DefaultHeapID", ctypes.POINTER(ctypes.c_ulong)),
        ("th32ModuleID", wintypes.DWORD),
        ("cntThreads", wintypes.DWORD),
        ("th32ParentProcessID", wintypes.DWORD),
        ("pcPriClassBase", ctypes.c_long),
        ("dwFlags", wintypes.DWORD),
        ("szExeFile", wintypes.WCHAR * 260),
    ]


class GamePriorityDetector:
    """Detects if a video game is running on Windows using strictly read-only APIs."""

    TH32CS_SNAPPROCESS = 0x00000002
    QUNS_RUNNING_D3D_FULL_SCREEN = 3

    def __init__(self):
        self._dynamic_exes = set()
        self._last_reg_scan = 0.0
        self._user32 = None
        self._kernel32 = None
        self._shell32 = None
        if sys.platform == "win32":
            self._user32 = ctypes.windll.user32
            self._kernel32 = ctypes.windll.kernel32
            try:
                self._shell32 = ctypes.windll.shell32
            except Exception:
                self._shell32 = None

    def _refresh_game_config_store(self):
        now = time.monotonic()
        if winreg is None or now - self._last_reg_scan < 300.0:
            return
        self._last_reg_scan = now
        found = set()
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"System\GameConfigStore\Children") as root_key:
                sub_count = winreg.QueryInfoKey(root_key)[0]
                for i in range(min(sub_count, 600)):
                    try:
                        sub_name = winreg.EnumKey(root_key, i)
                        with winreg.OpenKey(root_key, sub_name) as sub_key:
                            full_path, _ = winreg.QueryValueEx(sub_key, "MatchedExeFullPath")
                            if not isinstance(full_path, str) or not full_path:
                                continue
                            low_path = full_path.lower()
                            if any(frag in low_path for frag in NON_GAME_PATH_FRAGMENTS):
                                continue
                            exe_name = os.path.basename(low_path)
                            if exe_name.endswith(".exe") and not is_excluded_non_game_exe(exe_name):
                                found.add(exe_name)
                    except OSError:
                        continue
        except OSError:
            pass
        self._dynamic_exes = found

    def _snapshot_pid_to_exe(self):
        mapping = {}
        if self._kernel32 is None:
            return mapping
        snap = self._kernel32.CreateToolhelp32Snapshot(self.TH32CS_SNAPPROCESS, 0)
        invalid = ctypes.c_void_p(-1).value
        if not snap or snap == invalid:
            return mapping
        try:
            entry = _PROCESSENTRY32W()
            entry.dwSize = ctypes.sizeof(_PROCESSENTRY32W)
            ok = self._kernel32.Process32FirstW(snap, ctypes.byref(entry))
            while ok:
                exe = str(entry.szExeFile or "").lower()
                if exe:
                    mapping[int(entry.th32ProcessID)] = exe
                ok = self._kernel32.Process32NextW(snap, ctypes.byref(entry))
        finally:
            self._kernel32.CloseHandle(snap)
        return mapping

    def detect_running_game(self):
        """Returns friendly game name string if a game is running, else None."""
        if sys.platform != "win32" or self._user32 is None:
            return None

        self._refresh_game_config_store()
        pid_to_exe = self._snapshot_pid_to_exe()
        if not pid_to_exe:
            return None

        # 1. Check exclusive Direct3D fullscreen state (catches brand-new fullscreen games immediately)
        if self._shell32 is not None:
            try:
                quns = ctypes.c_int(0)
                hr = self._shell32.SHQueryUserNotificationState(ctypes.byref(quns))
                if hr == 0 and quns.value == self.QUNS_RUNNING_D3D_FULL_SCREEN:
                    fg = self._user32.GetForegroundWindow()
                    if fg:
                        fg_pid = wintypes.DWORD(0)
                        self._user32.GetWindowThreadProcessId(fg, ctypes.byref(fg_pid))
                        fg_exe = pid_to_exe.get(int(fg_pid.value), "")
                        if fg_exe and not is_excluded_non_game_exe(fg_exe):
                            tbuf = ctypes.create_unicode_buffer(128)
                            self._user32.GetWindowTextW(fg, tbuf, 128)
                            return format_game_label(fg_exe, tbuf.value)
            except Exception:
                pass

        # 2. Scan visible top-level windows (covers Borderless Windowed, Windowed, AND Minimized games!)
        detected = [None]
        WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

        def enum_cb(hwnd, _lparam):
            if not self._user32.IsWindowVisible(hwnd):
                return True
            pid = wintypes.DWORD(0)
            self._user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            exe_lower = pid_to_exe.get(int(pid.value), "")
            if not exe_lower or is_excluded_non_game_exe(exe_lower):
                return True

            is_min = bool(self._user32.IsIconic(hwnd))
            if not is_min:
                rect = wintypes.RECT()
                if self._user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                    w = rect.right - rect.left
                    h = rect.bottom - rect.top
                    if w < 200 or h < 200:
                        return True

            cbuf = ctypes.create_unicode_buffer(128)
            self._user32.GetClassNameW(hwnd, cbuf, 128)
            cls_lower = str(cbuf.value or "").lower()

            tbuf = ctypes.create_unicode_buffer(128)
            self._user32.GetWindowTextW(hwnd, tbuf, 128)
            title_str = str(tbuf.value or "")

            if is_game_window_match(exe_lower, cls_lower, title_str, self._dynamic_exes):
                detected[0] = format_game_label(exe_lower, title_str)
                return False
            return True

        try:
            self._user32.EnumWindows(WNDENUMPROC(enum_cb), 0)
        except Exception:
            pass
        return detected[0]


def load_config():
    defaults = {
        "prev-track": "Alt+F5",
        "toggle-pause": "Alt+F6",
        "next-track": "Alt+F7",
        "toggle-shuffle": "Alt+F8",
        "discord_yt_app_id": DEFAULT_YT_APP_ID,
        "discord_ytm_app_id": DEFAULT_YTM_APP_ID,
    }
    try:
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
            if isinstance(data, dict):
                defaults.update(data)
    except Exception:
        pass
    return defaults


def save_config(cfg):
    tmp_path = CONFIG_PATH + ".tmp"
    try:
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, CONFIG_PATH)
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except Exception:
            pass


def load_taskbar_module():
    """Loads companion/taskbar_widget.py safely even under Python isolated mode (-I)."""
    try:
        mod_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "taskbar_widget.py")
        if not os.path.isfile(mod_path):
            return None
        spec = importlib.util.spec_from_file_location("rawshuffle_taskbar_widget", mod_path)
        if not spec or not spec.loader:
            return None
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod
    except Exception:
        return None


def run_standalone_taskbar():
    """Standalone mode for Spotify Desktop (Spicetify) users when no browser is open."""
    if sys.platform != "win32":
        return
    tb_mod = load_taskbar_module()
    if not tb_mod:
        return
    cfg = load_config()
    stop_event = threading.Event()

    def on_save_prefs(prefs):
        with config_lock:
            cfg["taskbar_hide_on_playing_tab"] = bool(prefs.get("hide_on_playing_tab", True))
            cfg["taskbar_hide_in_fullscreen"] = bool(prefs.get("hide_in_fullscreen", True))
            cfg["taskbar_show_elapsed_time"] = bool(prefs.get("show_elapsed_time", True))
            cfg["taskbar_compact_mode"] = bool(prefs.get("compact_mode", False))
            cfg["taskbar_hide_on_pip"] = bool(prefs.get("hide_on_pip", False))
            if prefs.get("x_offset_from_right") is None:
                cfg.pop("taskbar_x_offset", None)
            else:
                cfg["taskbar_x_offset"] = int(prefs["x_offset_from_right"])
            save_config(cfg)

    hub_state = tb_mod.TaskbarHubState(on_local_command=None, on_prefs_changed=on_save_prefs)
    hub_state.configure(
        enabled=True,
        standalone_mode=True,
        hide_on_playing_tab=bool(cfg.get("taskbar_hide_on_playing_tab", True)),
        hide_in_fullscreen=bool(cfg.get("taskbar_hide_in_fullscreen", True)),
        show_elapsed_time=bool(cfg.get("taskbar_show_elapsed_time", True)),
        compact_mode=bool(cfg.get("taskbar_compact_mode", False)),
        hide_on_pip=bool(cfg.get("taskbar_hide_on_pip", False)),
        x_offset_from_right=cfg.get("taskbar_x_offset"),
    )
    server = tb_mod.try_start_hub_server(hub_state)
    if server is None:
        # Another RawShuffle Companion hub is already running -- ensure its widget is enabled and exit cleanly.
        tb_mod.hub_http_post("/api/configure", {"enabled": True})
        return

    widget = tb_mod.TaskbarWidgetUI(hub_state, stop_event, on_save_prefs=on_save_prefs)
    widget.start()
    try:
        while not stop_event.is_set():
            time.sleep(0.5)
    except KeyboardInterrupt:
        pass
    finally:
        stop_event.set()
        try:
            server.shutdown()
            server.server_close()
        except Exception:
            pass


def main():
    if "--standalone" in sys.argv:
        run_standalone_taskbar()
        return

    if sys.platform != "win32":
        send_native_message({"type": "error", "message": "Windows only"})
        return

    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    main_thread_id = kernel32.GetCurrentThreadId()

    cfg = load_config()
    hotkeys_enabled = False
    hotkeys_suspended = False
    discord_enabled = False
    discord_game_priority = True
    discord_yt_app_id = sanitize_app_id(cfg.get("discord_yt_app_id") or DEFAULT_YT_APP_ID)
    discord_ytm_app_id = sanitize_app_id(cfg.get("discord_ytm_app_id") or DEFAULT_YTM_APP_ID)
    taskbar_enabled = False
    taskbar_hide_on_tab = bool(cfg.get("taskbar_hide_on_playing_tab", True))
    taskbar_hide_fullscreen = bool(cfg.get("taskbar_hide_in_fullscreen", True))
    taskbar_show_elapsed = bool(cfg.get("taskbar_show_elapsed_time", True))
    taskbar_compact_mode = bool(cfg.get("taskbar_compact_mode", False))
    taskbar_hide_on_pip = bool(cfg.get("taskbar_hide_on_pip", False))

    tb_mod = load_taskbar_module()
    browser_source_id = f"browser-{uuid.uuid4().hex[:10]}"
    tb_lock = threading.Lock()
    tb_runtime = {
        "hub_state": None,
        "hub_server": None,
        "widget": None,
        "is_primary": False,
        "peer_active": False,
    }
    tb_peer_wake = threading.Event()

    polled_bindings = []  # [{"action": str, "parsed": dict}]
    poll_lock = threading.Lock()
    poll_wake_event = threading.Event()
    stop_event = threading.Event()

    discord_client = DiscordIPCClient()
    discord_lock = threading.Lock()
    game_detector = GamePriorityDetector()
    discord_state = {
        "desired_track": None,
        "desired_at": 0.0,
        "track_key": "",
        "track_started_at": 0.0,
        "track_base_pos": 0.0,
        "track_start_wall_sec": 0,
        "paused_for_game": "",
        "showing": False,
        "last_sent_sig": "",
        "last_sent_mono": 0.0,
    }
    game_watch_wake = threading.Event()
    listen_along_wake = threading.Event()

    def is_vk_down(vk):
        return bool(user32.GetAsyncKeyState(vk) & 0x8000)

    def current_mods():
        active = set()
        for name, vks in MOD_VKS.items():
            if any(is_vk_down(v) for v in vks):
                active.add(name)
        return active

    def register_all(cur_cfg, enabled_flag):
        for hid in ACTION_IDS:
            user32.UnregisterHotKey(None, hid)

        if not enabled_flag:
            with poll_lock:
                polled_bindings[:] = []
            poll_wake_event.clear()
            return {action: "disabled" for action in ACTION_IDS.values()}

        new_polled = []
        modes = {}

        for hid, action in ACTION_IDS.items():
            combo = cur_cfg.get(action, "")
            parsed = parse_hotkey(combo)
            if not parsed:
                modes[action] = "in-browser" if combo and "WHEEL" in combo.upper() else "unset"
                continue

            # Always use non-exclusive targeted GetAsyncKeyState polling instead of
            # user32.RegisterHotKey() so multiple open browsers (e.g. Firefox + Chrome
            # simultaneously) NEVER hijack each other's hotkeys or block popup keybind
            # recording. Zero WH_KEYBOARD_LL / WH_MOUSE_LL hooks.
            new_polled.append({"action": action, "parsed": parsed})
            modes[action] = "polled"

        new_polled.sort(key=lambda item: item["parsed"]["total_size"], reverse=True)

        with poll_lock:
            polled_bindings[:] = new_polled
        if new_polled:
            poll_wake_event.set()
        else:
            poll_wake_event.clear()

        return modes

    def resolve_app_id_for_platform(platform):
        if platform == "ytmusic":
            return discord_ytm_app_id or discord_yt_app_id
        return discord_yt_app_id or discord_ytm_app_id

    def _apply_discord_state_locked(force_send=False):
        track_data = discord_state["desired_track"]
        if not discord_enabled or not track_data:
            discord_state["paused_for_game"] = ""
            discord_state["showing"] = False
            discord_state["last_sent_sig"] = ""
            discord_client.clear_activity()
            send_native_message({
                "type": "discord-status",
                "connected": discord_client.connected,
                "showing": False,
                "pausedForGame": "",
                "error": ""
            })
            return

        if discord_game_priority:
            running_game = game_detector.detect_running_game()
            if running_game:
                was_showing = discord_state["showing"]
                prev_game = discord_state["paused_for_game"]
                discord_state["paused_for_game"] = running_game
                discord_state["showing"] = False
                discord_state["last_sent_sig"] = ""
                if was_showing or discord_client.connected:
                    discord_client.clear_activity()
                if was_showing or prev_game != running_game or force_send:
                    send_native_message({
                        "type": "discord-status",
                        "connected": discord_client.connected,
                        "showing": False,
                        "pausedForGame": running_game,
                        "error": ""
                    })
                return

        discord_state["paused_for_game"] = ""

        # Always advance currentTime from when this track started playing so Listen Along
        # jumps to the true live timestamp even if SET_ACTIVITY wasn't re-sent during a game!
        effective_track = dict(track_data)
        if not effective_track.get("isLive") and discord_state["track_started_at"] > 0:
            elapsed = max(0.0, time.monotonic() - discord_state["track_started_at"])
            base_pos = float(discord_state["track_base_pos"] or 0.0)
            dur = float(effective_track.get("duration") or 0.0)
            adj_pos = base_pos + elapsed
            if dur > 0:
                adj_pos = min(adj_pos, max(0.0, dur - 1.0))
            effective_track["currentTime"] = adj_pos
            if discord_state["track_start_wall_sec"] > 0:
                effective_track["anchoredStartEpoch"] = discord_state["track_start_wall_sec"]

        platform = "ytmusic" if effective_track.get("platform") == "ytmusic" else "youtube"
        app_id = resolve_app_id_for_platform(platform)
        if not app_id:
            discord_state["showing"] = False
            discord_state["last_sent_sig"] = ""
            discord_client.clear_activity()
            send_native_message({
                "type": "discord-status",
                "connected": False,
                "showing": False,
                "pausedForGame": "",
                "needsAppId": True,
                "error": "Add a Discord App ID in popup settings"
            })
            return

        activity = build_discord_activity_payload(effective_track)
        if not activity:
            discord_state["showing"] = False
            discord_state["last_sent_sig"] = ""
            discord_client.clear_activity()
            send_native_message({
                "type": "discord-status",
                "connected": discord_client.connected,
                "showing": False,
                "pausedForGame": "",
                "error": ""
            })
            return

        # Skip redundant SET_ACTIVITY frames so Discord never re-promotes RPC unnecessarily
        ts_start = activity.get("timestamps", {}).get("start", 0)
        send_sig = json.dumps([
            app_id,
            activity.get("details"),
            activity.get("state"),
            activity.get("status_display_type"),
            activity.get("assets", {}).get("large_text"),
            activity.get("buttons"),
            ts_start // 4,  # 4-second bucket absorbs minor clock jitter
        ], separators=(",", ":"))
        now_send_mono = time.monotonic()
        if not force_send and discord_state["showing"]:
            if send_sig == discord_state["last_sent_sig"]:
                return
            # Avoid spamming Discord's 15s IPC / 20s Gateway PRESENCE_UPDATE rate limit on rapid hydration ticks
            if now_send_mono - discord_state["last_sent_mono"] < 3.0:
                return

        ok, err = discord_client.set_activity(app_id, activity)
        discord_state["showing"] = ok
        discord_state["last_sent_sig"] = send_sig if ok else ""
        if ok:
            discord_state["last_sent_mono"] = now_send_mono
        send_native_message({
            "type": "discord-status",
            "connected": ok or discord_client.connected,
            "showing": ok,
            "pausedForGame": "",
            "platform": platform,
            "title": activity.get("details", ""),
            "artist": activity.get("state", ""),
            "error": "" if ok else err
        })

    def handle_discord_update(track_data):
        with discord_lock:
            now_mono = time.monotonic()
            force_next = False
            if track_data and isinstance(track_data, dict):
                t_copy = dict(track_data)
                new_key = f"{t_copy.get('platform', '')}|{t_copy.get('videoId', '')}|{t_copy.get('title', '')}"
                new_pos = max(0.0, float(t_copy.get("currentTime") or 0.0))
                prev_started = discord_state["track_started_at"]
                prev_base = discord_state["track_base_pos"]

                if discord_state["track_key"] != new_key or prev_started <= 0:
                    discord_state["track_key"] = new_key
                    discord_state["track_started_at"] = now_mono
                    discord_state["track_base_pos"] = new_pos
                    discord_state["track_start_wall_sec"] = max(1, int(time.time() - new_pos))
                    force_next = True
                else:
                    expected_pos = prev_base + max(0.0, now_mono - prev_started)
                    if abs(new_pos - expected_pos) > 4.0:
                        discord_state["track_started_at"] = now_mono
                        discord_state["track_base_pos"] = new_pos
                        discord_state["track_start_wall_sec"] = max(1, int(time.time() - new_pos))
                        force_next = True

                prev_track = discord_state["desired_track"] or {}
                if (
                    bool(t_copy.get("showPlaylistInfo")) != bool(prev_track.get("showPlaylistInfo"))
                    or bool(t_copy.get("showListenAlong", True)) != bool(prev_track.get("showListenAlong", True))
                    or str(t_copy.get("playlistTitle") or "") != str(prev_track.get("playlistTitle") or "")
                ):
                    force_next = True

                discord_state["desired_track"] = t_copy
                discord_state["desired_at"] = now_mono
            else:
                discord_state["desired_track"] = None
                discord_state["desired_at"] = 0.0
                discord_state["track_key"] = ""
                discord_state["track_started_at"] = 0.0
                discord_state["track_base_pos"] = 0.0
                discord_state["track_start_wall_sec"] = 0
            _apply_discord_state_locked(force_send=force_next)
            has_track = bool(discord_enabled and discord_state["desired_track"])
            if has_track and discord_game_priority:
                game_watch_wake.set()
            else:
                game_watch_wake.clear()
            if has_track and not discord_state["desired_track"].get("isLive") and discord_state["desired_track"].get("showListenAlong", True):
                listen_along_wake.set()
            else:
                listen_along_wake.clear()

    def game_priority_watch_loop():
        while not stop_event.is_set():
            if not game_watch_wake.wait(timeout=1.0):
                continue
            if stop_event.is_set():
                break
            time.sleep(2.5)
            if stop_event.is_set():
                break
            with discord_lock:
                if not discord_enabled or not discord_game_priority or not discord_state["desired_track"]:
                    game_watch_wake.clear()
                    continue
                running_game = game_detector.detect_running_game()
                if running_game and (discord_state["showing"] or discord_state["paused_for_game"] != running_game):
                    _apply_discord_state_locked(force_send=True)
                elif not running_game and discord_state["paused_for_game"]:
                    # Game just closed — smoothly restore YouTube/YT Music presence!
                    _apply_discord_state_locked(force_send=True)

    def poll_loop():
        latched = set()
        last_fired = {}
        while not stop_event.is_set():
            if not poll_wake_event.wait(timeout=0.5):
                continue
            if stop_event.is_set():
                break

            with poll_lock:
                snapshot = list(polled_bindings)

            if not snapshot:
                poll_wake_event.clear()
                latched.clear()
                continue

            now = time.monotonic()
            active_mods = current_mods()
            triggered_this_tick = False

            for item in snapshot:
                action = item["action"]
                parsed = item["parsed"]

                all_vks_down = all(is_vk_down(vk) for vk in parsed["vks"])
                mods_exact = (active_mods == parsed["mods"])
                is_match = all_vks_down and mods_exact

                if is_match:
                    if action not in latched and not triggered_this_tick:
                        prev_ts = last_fired.get(action, 0.0)
                        if now - prev_ts >= 0.18:
                            latched.add(action)
                            last_fired[action] = now
                            triggered_this_tick = True
                            send_native_message({"action": action})
                    else:
                        latched.add(action)
                else:
                    if action in latched and not all_vks_down:
                        latched.discard(action)

            time.sleep(0.02)

    def listen_along_refresh_loop():
        """Refreshes the Listen Along button URL every 25s (safely outside Discord's 15-20s presence rate limit)."""
        while not stop_event.is_set():
            if not listen_along_wake.wait(timeout=1.0):
                continue
            if stop_event.is_set():
                break
            for _ in range(50):
                if stop_event.is_set() or not listen_along_wake.is_set():
                    break
                time.sleep(0.5)
            if stop_event.is_set() or not listen_along_wake.is_set():
                continue
            with discord_lock:
                td = discord_state["desired_track"]
                if (
                    not discord_enabled
                    or not td
                    or td.get("isLive")
                    or not td.get("showListenAlong", True)
                ):
                    listen_along_wake.clear()
                    continue
                if discord_state["paused_for_game"]:
                    continue
                if discord_state["showing"]:
                    _apply_discord_state_locked(force_send=False)

    def on_taskbar_local_command(cmd_obj):
        if not isinstance(cmd_obj, dict):
            return
        msg_out = {
            "type": "taskbar-command",
            "command": cmd_obj.get("command", ""),
        }
        for extra_k in (
            "index", "trackId",
            "hideOnPlayingTab", "hideInFullscreen", "hideOnPip", "showElapsedTime", "compactMode",
        ):
            if extra_k in cmd_obj:
                msg_out[extra_k] = cmd_obj[extra_k]
        send_native_message(msg_out)

    def on_taskbar_save_prefs(prefs):
        with config_lock:
            cfg["taskbar_hide_on_playing_tab"] = bool(prefs.get("hide_on_playing_tab", True))
            cfg["taskbar_hide_in_fullscreen"] = bool(prefs.get("hide_in_fullscreen", True))
            cfg["taskbar_show_elapsed_time"] = bool(prefs.get("show_elapsed_time", True))
            cfg["taskbar_compact_mode"] = bool(prefs.get("compact_mode", False))
            cfg["taskbar_hide_on_pip"] = bool(prefs.get("hide_on_pip", False))
            if prefs.get("x_offset_from_right") is None:
                cfg.pop("taskbar_x_offset", None)
            else:
                cfg["taskbar_x_offset"] = int(prefs["x_offset_from_right"])
            save_config(cfg)

    def ensure_taskbar_hub_started():
        if not tb_mod:
            return
        with tb_lock:
            if tb_runtime["is_primary"] and tb_runtime["hub_state"] is not None:
                tb_runtime["hub_state"].configure(
                    enabled=taskbar_enabled,
                    hide_on_playing_tab=taskbar_hide_on_tab,
                    hide_in_fullscreen=taskbar_hide_fullscreen,
                    show_elapsed_time=taskbar_show_elapsed,
                    compact_mode=taskbar_compact_mode,
                    hide_on_pip=taskbar_hide_on_pip,
                )
                return
            hub_state = tb_mod.TaskbarHubState(
                on_local_command=on_taskbar_local_command,
                on_prefs_changed=on_taskbar_save_prefs,
            )
            hub_state.configure(
                enabled=taskbar_enabled,
                hide_on_playing_tab=taskbar_hide_on_tab,
                hide_in_fullscreen=taskbar_hide_fullscreen,
                hide_on_pip=taskbar_hide_on_pip,
                show_elapsed_time=taskbar_show_elapsed,
                compact_mode=taskbar_compact_mode,
                x_offset_from_right=cfg.get("taskbar_x_offset"),
            )
            srv = tb_mod.try_start_hub_server(hub_state)
            if srv is not None:
                widget = tb_mod.TaskbarWidgetUI(hub_state, stop_event, on_save_prefs=on_taskbar_save_prefs)
                widget.start()
                tb_runtime["hub_state"] = hub_state
                tb_runtime["hub_server"] = srv
                tb_runtime["widget"] = widget
                tb_runtime["is_primary"] = True
                tb_runtime["peer_active"] = False
            else:
                tb_runtime["is_primary"] = False
                tb_runtime["peer_active"] = True
                tb_peer_wake.set()
        if tb_runtime["peer_active"]:
            tb_mod.hub_http_post("/api/configure", {
                "enabled": taskbar_enabled,
                "hide_on_playing_tab": taskbar_hide_on_tab,
                "hide_in_fullscreen": taskbar_hide_fullscreen,
                "show_elapsed_time": taskbar_show_elapsed,
                "compact_mode": taskbar_compact_mode,
                "hide_on_pip": taskbar_hide_on_pip,
            })

    def handle_taskbar_state(state_obj):
        if not tb_mod or not taskbar_enabled:
            return
        ensure_taskbar_hub_started()
        if not isinstance(state_obj, dict) or not state_obj.get("title"):
            handle_taskbar_clear()
            return
        with tb_lock:
            is_prim = tb_runtime["is_primary"]
            hub = tb_runtime["hub_state"]
        if is_prim and hub is not None:
            hub.update_source(browser_source_id, state_obj, is_local=True)
        else:
            payload = dict(state_obj)
            payload["sourceId"] = browser_source_id
            resp = tb_mod.hub_http_post("/api/state", payload)
            if resp and isinstance(resp.get("commands"), list):
                for cmd in resp["commands"]:
                    on_taskbar_local_command(cmd)
            elif resp is None:
                # Primary hub may have exited -- promote ourselves on next tick!
                with tb_lock:
                    tb_runtime["peer_active"] = False
                ensure_taskbar_hub_started()

    def handle_taskbar_clear():
        if not tb_mod:
            return
        with tb_lock:
            is_prim = tb_runtime["is_primary"]
            hub = tb_runtime["hub_state"]
            peer = tb_runtime["peer_active"]
        if is_prim and hub is not None:
            hub.clear_source(browser_source_id)
        elif peer:
            tb_mod.hub_http_post("/api/clear", {"sourceId": browser_source_id})

    def handle_taskbar_tracks(tracks):
        if not tb_mod or not isinstance(tracks, list):
            return
        with tb_lock:
            is_prim = tb_runtime["is_primary"]
            hub = tb_runtime["hub_state"]
            peer = tb_runtime["peer_active"]
        if is_prim and hub is not None:
            hub.set_tracks(browser_source_id, tracks)
        elif peer:
            tb_mod.hub_http_post("/api/tracks", {"sourceId": browser_source_id, "tracks": tracks})

    def taskbar_peer_poll_loop():
        """When another RawShuffle companion owns the taskbar hub, poll commands for this browser."""
        while not stop_event.is_set():
            if not tb_peer_wake.wait(timeout=1.0):
                continue
            if stop_event.is_set():
                break
            with tb_lock:
                peer = tb_runtime["peer_active"]
            if not peer or not taskbar_enabled or not tb_mod:
                tb_peer_wake.clear()
                continue
            resp = tb_mod.hub_http_get(f"/api/commands?sourceId={urllib.parse.quote(browser_source_id)}")
            if resp and isinstance(resp.get("commands"), list):
                for cmd in resp["commands"]:
                    on_taskbar_local_command(cmd)
            time.sleep(0.25)

    threading.Thread(target=poll_loop, daemon=True).start()
    threading.Thread(target=game_priority_watch_loop, daemon=True).start()
    threading.Thread(target=listen_along_refresh_loop, daemon=True).start()
    threading.Thread(target=taskbar_peer_poll_loop, daemon=True).start()
    send_native_message({
        "type": "status",
        "connected": True,
        "hotkeysEnabled": hotkeys_enabled,
        "discordEnabled": discord_enabled,
        "taskbarEnabled": taskbar_enabled,
        "hotkeys": {a: cfg.get(a, "") for a in ACTION_IDS.values()}
    })

    def post_reload_hotkeys():
        for _ in range(5):
            if user32.PostThreadMessageW(main_thread_id, WM_RELOAD_HOTKEYS, 0, 0):
                return True
            time.sleep(0.02)
        return False

    def stdin_loop():
        nonlocal hotkeys_enabled, hotkeys_suspended, discord_enabled, discord_game_priority, discord_yt_app_id, discord_ytm_app_id
        nonlocal taskbar_enabled, taskbar_hide_on_tab, taskbar_hide_fullscreen, taskbar_show_elapsed, taskbar_compact_mode, taskbar_hide_on_pip
        while True:
            try:
                msg = read_native_message()
                if msg is None:
                    break
                mtype = msg.get("type")

                if mtype == "configure":
                    with config_lock:
                        if "hotkeysEnabled" in msg:
                            hotkeys_enabled = bool(msg["hotkeysEnabled"])
                        if isinstance(msg.get("hotkeys"), dict):
                            for action in ACTION_IDS.values():
                                if action in msg["hotkeys"]:
                                    cfg[action] = msg["hotkeys"][action] or ""
                        if "hotkeysSuspended" in msg:
                            hotkeys_suspended = bool(msg["hotkeysSuspended"])
                        if isinstance(msg.get("discordRpc"), dict):
                            drpc = msg["discordRpc"]
                            discord_enabled = bool(drpc.get("enabled", False))
                            if "gamePriority" in drpc:
                                discord_game_priority = bool(drpc.get("gamePriority", True))
                            if "ytAppId" in drpc:
                                discord_yt_app_id = sanitize_app_id(drpc.get("ytAppId")) or sanitize_app_id(DEFAULT_YT_APP_ID)
                                cfg["discord_yt_app_id"] = discord_yt_app_id
                            if "ytmAppId" in drpc:
                                discord_ytm_app_id = sanitize_app_id(drpc.get("ytmAppId")) or sanitize_app_id(DEFAULT_YTM_APP_ID)
                                cfg["discord_ytm_app_id"] = discord_ytm_app_id
                        if isinstance(msg.get("taskbarWidget"), dict):
                            tbw = msg["taskbarWidget"]
                            taskbar_enabled = bool(tbw.get("enabled", False))
                            if "hideOnPlayingTab" in tbw:
                                taskbar_hide_on_tab = bool(tbw.get("hideOnPlayingTab", True))
                                cfg["taskbar_hide_on_playing_tab"] = taskbar_hide_on_tab
                            if "hideInFullscreen" in tbw:
                                taskbar_hide_fullscreen = bool(tbw.get("hideInFullscreen", True))
                                cfg["taskbar_hide_in_fullscreen"] = taskbar_hide_fullscreen
                            if "showElapsedTime" in tbw:
                                taskbar_show_elapsed = bool(tbw.get("showElapsedTime", True))
                                cfg["taskbar_show_elapsed_time"] = taskbar_show_elapsed
                            if "compactMode" in tbw:
                                taskbar_compact_mode = bool(tbw.get("compactMode", False))
                                cfg["taskbar_compact_mode"] = taskbar_compact_mode
                            if "hideOnPip" in tbw:
                                taskbar_hide_on_pip = bool(tbw.get("hideOnPip", False))
                                cfg["taskbar_hide_on_pip"] = taskbar_hide_on_pip
                        save_config(cfg)

                    if taskbar_enabled:
                        ensure_taskbar_hub_started()
                    else:
                        handle_taskbar_clear()
                        with tb_lock:
                            if tb_runtime["is_primary"] and tb_runtime["hub_state"] is not None:
                                tb_runtime["hub_state"].configure(enabled=False)

                    with discord_lock:
                        if not discord_enabled:
                            discord_state["desired_track"] = None
                            discord_state["track_key"] = ""
                            discord_state["track_started_at"] = 0.0
                            discord_state["track_base_pos"] = 0.0
                            discord_state["showing"] = False
                            discord_state["paused_for_game"] = ""
                            discord_state["last_sent_sig"] = ""
                            discord_state["track_start_wall_sec"] = 0
                            game_watch_wake.clear()
                            listen_along_wake.clear()
                            discord_client.clear_activity()
                            discord_client.close()
                        else:
                            if discord_state["desired_track"]:
                                _apply_discord_state_locked(force_send=True)
                                if discord_game_priority:
                                    game_watch_wake.set()
                                else:
                                    game_watch_wake.clear()
                                if not discord_state["desired_track"].get("isLive") and discord_state["desired_track"].get("showListenAlong", True):
                                    listen_along_wake.set()
                                else:
                                    listen_along_wake.clear()
                    post_reload_hotkeys()

                elif mtype == "suspend-hotkeys":
                    with config_lock:
                        hotkeys_suspended = bool(msg.get("suspended", False))
                    post_reload_hotkeys()

                elif mtype == "update-hotkeys" and isinstance(msg.get("hotkeys"), dict):
                    with config_lock:
                        hotkeys_enabled = True
                        hotkeys_suspended = False
                        for action in ACTION_IDS.values():
                            if action in msg["hotkeys"]:
                                cfg[action] = msg["hotkeys"][action] or ""
                        save_config(cfg)
                    post_reload_hotkeys()

                elif mtype == "discord-update":
                    handle_discord_update(msg.get("track"))

                elif mtype == "discord-clear":
                    handle_discord_update(None)

                elif mtype == "taskbar-update":
                    handle_taskbar_state(msg.get("state"))

                elif mtype == "taskbar-clear":
                    handle_taskbar_clear()

                elif mtype == "taskbar-tracks":
                    handle_taskbar_tracks(msg.get("tracks"))

            except Exception:
                break
        handle_taskbar_clear()
        stop_event.set()
        poll_wake_event.set()
        game_watch_wake.set()
        listen_along_wake.set()
        tb_peer_wake.set()
        with tb_lock:
            widget = tb_runtime.get("widget")
            srv = tb_runtime.get("hub_server")
        if widget is not None:
            try:
                widget.stop(timeout=1.2)
            except Exception:
                pass
        if srv is not None:
            try:
                srv.shutdown()
                srv.server_close()
            except Exception:
                pass
        with discord_lock:
            discord_client.clear_activity()
            discord_client.close()
        user32.PostThreadMessageW(main_thread_id, WM_QUIT, 0, 0)

    # Force-create this thread's Win32 message queue BEFORE starting stdin_loop
    # so the initial configure -> PostThreadMessageW(WM_RELOAD_HOTKEYS) is NEVER dropped!
    msg = wintypes.MSG()
    user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 0)

    threading.Thread(target=stdin_loop, daemon=True).start()

    while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) != 0:
        if msg.message == WM_HOTKEY:
            action = ACTION_IDS.get(msg.wParam)
            if action:
                send_native_message({"action": action})
        elif msg.message == WM_RELOAD_HOTKEYS:
            with config_lock:
                snapshot = dict(cfg)
                hk_on = hotkeys_enabled and not hotkeys_suspended
                drpc_on = discord_enabled
                tb_on = taskbar_enabled
            modes = register_all(snapshot, hk_on)
            send_native_message({
                "type": "status",
                "connected": True,
                "saved": True,
                "hotkeysEnabled": hk_on,
                "discordEnabled": drpc_on,
                "taskbarEnabled": tb_on,
                "hotkeys": {a: snapshot.get(a, "") for a in ACTION_IDS.values()},
                "modes": modes
            })
        user32.TranslateMessage(ctypes.byref(msg))
        user32.DispatchMessageW(ctypes.byref(msg))

    stop_event.set()
    poll_wake_event.set()
    game_watch_wake.set()
    listen_along_wake.set()
    discord_client.clear_activity()
    discord_client.close()
    for hid in ACTION_IDS:
        user32.UnregisterHotKey(None, hid)


if __name__ == "__main__":
    main()
