#!/usr/bin/env python3
"""
RawShuffle Windows Background Hotkeys Helper (Native Messaging Host)
- Zero third-party dependencies (uses only Python 3 standard library + Windows user32.dll).
- NOT a keylogger: calls Windows RegisterHotKey for ONLY the 4 configured shortcuts.
- Supports live hotkey updates from the RawShuffle popup without restarting.
- Zero internet connections, zero telemetry, runs only while browser has the toggle ON.
"""
import ctypes
from ctypes import wintypes
import json
import os
import struct
import sys
import threading

MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
MOD_SHIFT = 0x0004
MOD_WIN = 0x0008
MOD_NOREPEAT = 0x4000
WM_HOTKEY = 0x0312
WM_QUIT = 0x0012
WM_RELOAD_HOTKEYS = 0x8001  # WM_APP + 1

CONFIG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")

VK_MAP = {
    **{f"F{i}": 0x6F + i for i in range(1, 25)},
    **{chr(c): c for c in range(ord("A"), ord("Z") + 1)},
    **{str(d): 0x30 + d for d in range(10)},
    "LEFT": 0x25, "UP": 0x26, "RIGHT": 0x27, "DOWN": 0x28,
    "SPACE": 0x20, "ENTER": 0x0D, "TAB": 0x09, "HOME": 0x24, "END": 0x23,
    "PAGEUP": 0x21, "PAGEDOWN": 0x22, "MEDIA_NEXT": 0xB0, "MEDIA_PREV": 0xB1,
    "MEDIA_PLAY_PAUSE": 0xB3
}

ACTION_IDS = {
    1: "prev-track",
    2: "toggle-pause",
    3: "next-track",
    4: "toggle-shuffle"
}

write_lock = threading.Lock()
config_lock = threading.Lock()

def send_native_message(obj):
    encoded = json.dumps(obj).encode("utf-8")
    with write_lock:
        sys.stdout.buffer.write(struct.pack("<I", len(encoded)))
        sys.stdout.buffer.write(encoded)
        sys.stdout.buffer.flush()

def read_native_message():
    raw_len = sys.stdin.buffer.read(4)
    if not raw_len or len(raw_len) < 4:
        return None
    msg_len = struct.unpack("<I", raw_len)[0]
    data = sys.stdin.buffer.read(msg_len)
    if not data:
        return None
    return json.loads(data.decode("utf-8"))

def parse_hotkey(hotkey_str):
    parts = [p.strip().upper() for p in hotkey_str.split("+") if p.strip()]
    mods = MOD_NOREPEAT
    vk = None
    for p in parts:
        if p == "ALT":
            mods |= MOD_ALT
        elif p in ("CTRL", "CONTROL"):
            mods |= MOD_CONTROL
        elif p == "SHIFT":
            mods |= MOD_SHIFT
        elif p in ("WIN", "META", "SUPER"):
            mods |= MOD_WIN
        elif p in VK_MAP:
            vk = VK_MAP[p]
    return mods, vk

def load_config():
    defaults = {
        "prev-track": "Alt+F5",
        "toggle-pause": "Alt+F6",
        "next-track": "Alt+F7",
        "toggle-shuffle": "Alt+F8"
    }
    try:
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
            defaults.update(data)
    except Exception:
        pass
    return defaults

def save_config(cfg):
    try:
        with open(CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2)
    except Exception:
        pass

def main():
    if sys.platform != "win32":
        send_native_message({"type": "error", "message": "Windows only"})
        return

    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    main_thread_id = kernel32.GetCurrentThreadId()

    hotkeys = load_config()

    def register_all(cfg):
        for hid in ACTION_IDS:
            user32.UnregisterHotKey(None, hid)
        for hid, action in ACTION_IDS.items():
            combo = cfg.get(action)
            if not combo:
                continue
            mods, vk = parse_hotkey(combo)
            if vk is not None:
                user32.RegisterHotKey(None, hid, mods, vk)

    register_all(hotkeys)
    send_native_message({"type": "status", "connected": True, "hotkeys": hotkeys})

    def stdin_loop():
        while True:
            try:
                msg = read_native_message()
                if msg is None:
                    break
                if msg.get("type") == "update-hotkeys" and isinstance(msg.get("hotkeys"), dict):
                    with config_lock:
                        hotkeys.update(msg["hotkeys"])
                        save_config(hotkeys)
                    # Signal main message-loop thread to re-register hotkeys immediately
                    user32.PostThreadMessageW(main_thread_id, WM_RELOAD_HOTKEYS, 0, 0)
            except Exception:
                break
        user32.PostThreadMessageW(main_thread_id, WM_QUIT, 0, 0)

    threading.Thread(target=stdin_loop, daemon=True).start()

    msg = wintypes.MSG()
    while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) != 0:
        if msg.message == WM_HOTKEY:
            action = ACTION_IDS.get(msg.wParam)
            if action:
                send_native_message({"action": action})
        elif msg.message == WM_RELOAD_HOTKEYS:
            with config_lock:
                snapshot = dict(hotkeys)
            register_all(snapshot)
            send_native_message({"type": "status", "connected": True, "saved": True, "hotkeys": snapshot})
        user32.TranslateMessage(ctypes.byref(msg))
        user32.DispatchMessageW(ctypes.byref(msg))

    for hid in ACTION_IDS:
        user32.UnregisterHotKey(None, hid)

if __name__ == "__main__":
    main()
