#!/usr/bin/env python3
"""
RawShuffle Windows Background Hotkeys Helper (Native Messaging Host)
- Supports almost ANY combination of keyboard keys and mouse buttons globally
  (e.g. Alt+F5..F8, Alt+Mouse4, Ctrl+Mouse5, MiddleClick, Mouse4+Mouse5,
  Shift+RightClick, Numpad+, F1..F24, single keys, and multi-key chords).
- Zero third-party dependencies (Python 3 standard library + Windows user32.dll).
- NOT a keylogger & ZERO low-level input hooks (no WH_KEYBOARD_LL / WH_MOUSE_LL):
  uses user32.RegisterHotKey() for standard keyboard combos and targeted
  GetAsyncKeyState() polling ONLY for the exact configured mouse/chord VKs.
  Adds zero mouse input latency in games and never reads unconfigured keys.
- Supports live hotkey updates from the RawShuffle popup without restarting.
- Zero internet connections, zero telemetry, runs only while browser has toggle ON.
"""
import ctypes
from ctypes import wintypes
import json
import os
import struct
import sys
import threading
import time

MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
MOD_SHIFT = 0x0004
MOD_WIN = 0x0008
MOD_NOREPEAT = 0x4000
WM_HOTKEY = 0x0312
WM_QUIT = 0x0012
WM_RELOAD_HOTKEYS = 0x8001  # WM_APP + 1

CONFIG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")

MOUSE_VKS = {0x01, 0x02, 0x04, 0x05, 0x06}

MOD_VKS = {
    "CTRL": (0x11,),        # VK_CONTROL
    "ALT": (0x12,),         # VK_MENU
    "SHIFT": (0x10,),       # VK_SHIFT
    "WIN": (0x5B, 0x5C),    # VK_LWIN / VK_RWIN
}

MOD_FLAG_MAP = {
    "CTRL": MOD_CONTROL,
    "ALT": MOD_ALT,
    "SHIFT": MOD_SHIFT,
    "WIN": MOD_WIN,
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


def split_combo_tokens(hotkey_str):
    if not hotkey_str or not isinstance(hotkey_str, str):
        return []
    safe = hotkey_str.strip()
    if not safe:
        return []
    # Preserve Numpad+ safely before splitting on "+"
    lowered_markers = safe
    for variant in ("Numpad+", "NUMPAD+", "numpad+"):
        lowered_markers = lowered_markers.replace(variant, "__RS_NUMPAD_ADD__")
    parts = [p.replace("__RS_NUMPAD_ADD__", "NUMPAD+").strip().upper() for p in lowered_markers.split("+")]
    return [p for p in parts if p]


def parse_hotkey(hotkey_str):
    """
    Parses any keyboard/mouse combo into:
      {
        "mods": set of canonical modifier names ("CTRL", "ALT", "SHIFT", "WIN"),
        "mod_flags": Windows MOD_* bitmask for RegisterHotKey,
        "vks": list of unique non-modifier Virtual Key codes,
        "has_mouse": bool,
        "has_wheel": bool,
        "can_register_hotkey": bool,
        "total_size": int
      }
    Returns None if empty or invalid (e.g., plain LeftClick alone or modifiers only).
    """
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
    # Never bind plain LeftClick alone globally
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
            if isinstance(data, dict):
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
    polled_bindings = []  # [{"action": str, "parsed": dict}]
    poll_lock = threading.Lock()
    poll_wake_event = threading.Event()
    stop_event = threading.Event()

    def is_vk_down(vk):
        return bool(user32.GetAsyncKeyState(vk) & 0x8000)

    def current_mods():
        active = set()
        for name, vks in MOD_VKS.items():
            if any(is_vk_down(v) for v in vks):
                active.add(name)
        return active

    def register_all(cfg):
        for hid in ACTION_IDS:
            user32.UnregisterHotKey(None, hid)

        new_polled = []
        modes = {}

        for hid, action in ACTION_IDS.items():
            combo = cfg.get(action, "")
            parsed = parse_hotkey(combo)
            if not parsed:
                modes[action] = "in-browser" if combo and "WHEEL" in combo.upper() else "unset"
                continue

            if parsed["can_register_hotkey"]:
                ok = user32.RegisterHotKey(None, hid, parsed["mod_flags"], parsed["vks"][0])
                if ok:
                    modes[action] = "hotkey"
                    continue
            # Mouse buttons, single keys, multi-key chords, or RegisterHotKey collisions
            new_polled.append({"action": action, "parsed": parsed})
            modes[action] = "polled"

        # Longest chords first so Mouse4+Mouse5 takes priority over Mouse4
        new_polled.sort(key=lambda item: item["parsed"]["total_size"], reverse=True)

        with poll_lock:
            polled_bindings[:] = new_polled
        if new_polled:
            poll_wake_event.set()
        else:
            poll_wake_event.clear()

        return modes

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
                    # Release latch once the chord is no longer matched
                    if action in latched and not all_vks_down:
                        latched.discard(action)

            time.sleep(0.02)

    modes = register_all(hotkeys)
    threading.Thread(target=poll_loop, daemon=True).start()
    send_native_message({"type": "status", "connected": True, "hotkeys": hotkeys, "modes": modes})

    def stdin_loop():
        while True:
            try:
                msg = read_native_message()
                if msg is None:
                    break
                if msg.get("type") == "update-hotkeys" and isinstance(msg.get("hotkeys"), dict):
                    with config_lock:
                        for action in ACTION_IDS.values():
                            if action in msg["hotkeys"]:
                                hotkeys[action] = msg["hotkeys"][action] or ""
                        save_config(hotkeys)
                    user32.PostThreadMessageW(main_thread_id, WM_RELOAD_HOTKEYS, 0, 0)
            except Exception:
                break
        stop_event.set()
        poll_wake_event.set()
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
            modes = register_all(snapshot)
            send_native_message({
                "type": "status",
                "connected": True,
                "saved": True,
                "hotkeys": snapshot,
                "modes": modes
            })
        user32.TranslateMessage(ctypes.byref(msg))
        user32.DispatchMessageW(ctypes.byref(msg))

    stop_event.set()
    poll_wake_event.set()
    for hid in ACTION_IDS:
        user32.UnregisterHotKey(None, hid)


if __name__ == "__main__":
    main()
