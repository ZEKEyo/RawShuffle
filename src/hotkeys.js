/**
 * RawShuffle Universal Keyboard & Mouse Hotkeys Engine
 * - Parses and formats almost ANY combination of keyboard keys and mouse buttons
 *   (e.g. Alt+F7, Alt+Mouse4, Ctrl+Mouse5, MiddleClick, Mouse4+Mouse5, Shift+RightClick,
 *   Ctrl+Numpad6, Numpad+, F9, Alt+WheelUp, CapsLock+Right).
 * - Powers both the popup live chord recorder and the in-page tab listener on YouTube,
 *   YouTube Music, and Spotify Web.
 * - Zero innerHTML usage, zero telemetry.
 */
(() => {
  if (window.RawShuffleHotkeys) return;

  const MOD_ORDER = ["Ctrl", "Alt", "Shift", "Win"];
  const MOD_SET = new Set(MOD_ORDER);
  const MOUSE_BUTTON_TOKENS = new Set([
    "LeftClick",
    "RightClick",
    "MiddleClick",
    "Mouse4",
    "Mouse5"
  ]);
  const WHEEL_TOKENS = new Set(["WheelUp", "WheelDown"]);

  const CODE_TO_TOKEN = {
    Space: "Space",
    Tab: "Tab",
    Enter: "Enter",
    Backspace: "Backspace",
    Delete: "Delete",
    Insert: "Insert",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    ArrowUp: "Up",
    ArrowDown: "Down",
    Pause: "Pause",
    ScrollLock: "ScrollLock",
    CapsLock: "CapsLock",
    NumLock: "NumLock",
    PrintScreen: "PrintScreen",
    Backquote: "`",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
    Semicolon: ";",
    Quote: "'",
    Comma: ",",
    Period: ".",
    Slash: "/",
    NumpadAdd: "Numpad+",
    NumpadSubtract: "Numpad-",
    NumpadMultiply: "Numpad*",
    NumpadDivide: "Numpad/",
    NumpadDecimal: "Numpad.",
    NumpadEnter: "NumpadEnter",
    MediaTrackNext: "MediaNext",
    MediaTrackPrevious: "MediaPrev",
    MediaPlayPause: "MediaPlayPause",
    MediaStop: "MediaStop",
    AudioVolumeUp: "VolumeUp",
    AudioVolumeDown: "VolumeDown",
    AudioVolumeMute: "VolumeMute"
  };

  const TOKEN_ALIASES = {
    ctrl: "Ctrl",
    control: "Ctrl",
    alt: "Alt",
    option: "Alt",
    shift: "Shift",
    win: "Win",
    meta: "Win",
    super: "Win",
    command: "Win",
    cmd: "Win",
    mouse1: "LeftClick",
    lmb: "LeftClick",
    leftclick: "LeftClick",
    mouse2: "RightClick",
    rmb: "RightClick",
    rightclick: "RightClick",
    mouse3: "MiddleClick",
    mmb: "MiddleClick",
    middleclick: "MiddleClick",
    mouse4: "Mouse4",
    xbutton1: "Mouse4",
    mouseback: "Mouse4",
    mouse5: "Mouse5",
    xbutton2: "Mouse5",
    mouseforward: "Mouse5",
    wheelup: "WheelUp",
    wheeldown: "WheelDown",
    arrowleft: "Left",
    left: "Left",
    arrowright: "Right",
    right: "Right",
    arrowup: "Up",
    up: "Up",
    arrowdown: "Down",
    down: "Down",
    space: "Space",
    spacebar: "Space",
    tab: "Tab",
    enter: "Enter",
    return: "Enter",
    backspace: "Backspace",
    delete: "Delete",
    del: "Delete",
    insert: "Insert",
    ins: "Insert",
    home: "Home",
    end: "End",
    pageup: "PageUp",
    pgup: "PageUp",
    pagedown: "PageDown",
    pgdn: "PageDown",
    pause: "Pause",
    scrolllock: "ScrollLock",
    capslock: "CapsLock",
    numlock: "NumLock",
    printscreen: "PrintScreen",
    backquote: "`",
    minus: "-",
    equal: "=",
    bracketleft: "[",
    bracketright: "]",
    backslash: "\\",
    semicolon: ";",
    quote: "'",
    comma: ",",
    period: ".",
    slash: "/",
    "numpad+": "Numpad+",
    numpadadd: "Numpad+",
    "numpad-": "Numpad-",
    numpadsubtract: "Numpad-",
    "numpad*": "Numpad*",
    numpadmultiply: "Numpad*",
    "numpad/": "Numpad/",
    numpaddivide: "Numpad/",
    "numpad.": "Numpad.",
    numpaddecimal: "Numpad.",
    numpadenter: "NumpadEnter",
    medianext: "MediaNext",
    media_next: "MediaNext",
    mediatracknext: "MediaNext",
    mediaprev: "MediaPrev",
    media_prev: "MediaPrev",
    mediatrackprevious: "MediaPrev",
    mediaplaypause: "MediaPlayPause",
    media_play_pause: "MediaPlayPause",
    mediastop: "MediaStop",
    media_stop: "MediaStop",
    volumeup: "VolumeUp",
    volume_up: "VolumeUp",
    volumedown: "VolumeDown",
    volume_down: "VolumeDown",
    volumemute: "VolumeMute",
    volume_mute: "VolumeMute"
  };

  function normalizeToken(raw) {
    if (!raw) return null;
    const s = String(raw).trim();
    if (!s) return null;
    const low = s.toLowerCase();
    if (TOKEN_ALIASES[low]) return TOKEN_ALIASES[low];
    if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(s)) return s.toUpperCase();
    if (/^[a-z0-9]$/i.test(s)) return s.toUpperCase();
    if (/^numpad[0-9]$/i.test(s)) return `Numpad${s.slice(6)}`;
    if (/^[`\-=\[\]\\;',./]$/.test(s)) return s;
    return null;
  }

  // Safely splits combos like "Ctrl+Numpad+" or "Alt+Mouse4" without breaking Numpad+
  function splitComboTokens(comboStr) {
    if (!comboStr || typeof comboStr !== "string") return [];
    const safe = comboStr.trim().replace(/Numpad\+/gi, "__RS_NUMPAD_ADD__");
    if (!safe) return [];
    return safe
      .split("+")
      .map((part) => part.replace(/__RS_NUMPAD_ADD__/g, "Numpad+").trim())
      .map(normalizeToken)
      .filter(Boolean);
  }

  function formatCombo(tokensInput) {
    const arr = Array.isArray(tokensInput) ? tokensInput : Array.from(tokensInput || []);
    const unique = [];
    const seen = new Set();
    for (const raw of arr) {
      const tok = normalizeToken(raw);
      if (tok && !seen.has(tok)) {
        seen.add(tok);
        unique.push(tok);
      }
    }
    const mods = MOD_ORDER.filter((m) => seen.has(m));
    const nonMods = unique.filter((t) => !MOD_SET.has(t));
    // Keep non-modifiers deterministic: keyboard keys before mouse buttons before wheel
    const rank = (t) => (WHEEL_TOKENS.has(t) ? 2 : MOUSE_BUTTON_TOKENS.has(t) ? 1 : 0);
    nonMods.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    return [...mods, ...nonMods].join("+");
  }

  function parseCombo(comboStr) {
    const tokens = splitComboTokens(comboStr);
    if (!tokens.length) return null;
    const mods = new Set();
    const keys = [];
    let hasMouse = false;
    let hasWheel = false;
    for (const tok of tokens) {
      if (MOD_SET.has(tok)) {
        mods.add(tok);
      } else {
        if (!keys.includes(tok)) keys.push(tok);
        if (MOUSE_BUTTON_TOKENS.has(tok)) hasMouse = true;
        if (WHEEL_TOKENS.has(tok)) hasWheel = true;
      }
    }
    if (keys.length === 0) return null;
    // Never allow plain LeftClick with nothing else
    if (keys.length === 1 && keys[0] === "LeftClick" && mods.size === 0) return null;
    return {
      raw: formatCombo([...mods, ...keys]),
      mods,
      keys,
      allTokens: new Set([...mods, ...keys]),
      totalSize: mods.size + keys.length,
      hasMouse,
      hasWheel
    };
  }

  const SHIFTED_DIGIT_MAP = {
    "!": "1",
    "@": "2",
    "#": "3",
    "$": "4",
    "%": "5",
    "^": "6",
    "&": "7",
    "*": "8",
    "(": "9",
    ")": "0"
  };

  function keyEventToToken(e) {
    if (!e) return null;
    const code = e.code || "";
    if (code === "ControlLeft" || code === "ControlRight" || e.key === "Control") return "Ctrl";
    if (code === "AltLeft" || code === "AltRight" || e.key === "Alt") return "Alt";
    if (code === "ShiftLeft" || code === "ShiftRight" || e.key === "Shift") return "Shift";
    if (code === "MetaLeft" || code === "MetaRight" || e.key === "Meta") return "Win";

    if (CODE_TO_TOKEN[code]) return CODE_TO_TOKEN[code];
    if (/^Key([A-Z])$/.test(code)) return code.slice(3);
    if (/^Digit([0-9])$/.test(code)) return code.slice(5);
    if (/^Numpad([0-9])$/.test(code)) return code;
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;

    if (typeof e.key === "string") {
      if (SHIFTED_DIGIT_MAP[e.key]) return SHIFTED_DIGIT_MAP[e.key];
      if (CODE_TO_TOKEN[e.key]) return CODE_TO_TOKEN[e.key];
      return normalizeToken(e.key);
    }
    return null;
  }

  function mouseButtonToToken(button) {
    switch (button) {
      case 0:
        return "LeftClick";
      case 1:
        return "MiddleClick";
      case 2:
        return "RightClick";
      case 3:
        return "Mouse4";
      case 4:
        return "Mouse5";
      default:
        return null;
    }
  }

  function isFirefoxCommandCompatible(comboStr) {
    const parsed = parseCombo(comboStr);
    if (!parsed) return false;
    if (parsed.hasMouse || parsed.hasWheel) return false;
    if (parsed.mods.size === 0 || parsed.mods.size > 2) return false;
    if (parsed.mods.has("Win")) return false;
    if (parsed.keys.length !== 1) return false;
    const k = parsed.keys[0];
    return (
      /^[A-Z0-9]$/.test(k) ||
      /^F([1-9]|1[0-2])$/.test(k) ||
      ["Left", "Right", "Up", "Down", "Space", "Home", "End", "PageUp", "PageDown", "Insert", "Delete", "Comma", "Period"].includes(k)
    );
  }

  function comboNeedsGlobalHelper(comboStr) {
    const parsed = parseCombo(comboStr);
    if (!parsed) return false;
    return !parsed.hasWheel;
  }

  function isEditableTarget(target) {
    if (!target || !(target instanceof Element)) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return true;
    return Boolean(target.closest('[contenteditable="true"], input, textarea, select'));
  }

  function comboAllowedWhileTyping(parsed) {
    if (!parsed) return false;
    if (parsed.mods.has("Ctrl") || parsed.mods.has("Alt") || parsed.mods.has("Win")) return true;
    if (parsed.hasMouse || parsed.hasWheel) return true;
    return parsed.keys.some((k) => /^F([1-9]|1[0-9]|2[0-4])$/.test(k) || k.startsWith("Media") || k.startsWith("Volume"));
  }

  /**
   * Attaches a universal in-page keyboard + mouse chord listener for YouTube / YT Music / Spotify tabs.
   * Returns { update(hotkeysMap, opts), destroy() }.
   */
  function attachPageListener({ onTrigger }) {
    let parsedBindings = []; // [{ action, parsed }]
    let companionHandlesGlobal = false;
    let enabled = true;
    const heldTokens = new Set();
    const latchedActions = new Set();
    const lastFiredAt = new Map();
    let suppressContextMenuUntil = 0;
    let suppressAuxClickUntil = 0;

    function update(hotkeysMap, opts = {}) {
      if (typeof opts.companionConnected === "boolean") {
        companionHandlesGlobal = opts.companionConnected;
      }
      if (typeof opts.enabled === "boolean") {
        enabled = opts.enabled;
      }
      const next = [];
      if (hotkeysMap && typeof hotkeysMap === "object") {
        for (const [action, comboStr] of Object.entries(hotkeysMap)) {
          const parsed = parseCombo(comboStr);
          if (parsed) next.push({ action, parsed });
        }
      }
      // Longest chords first so Mouse4+Mouse5 beats Mouse4
      next.sort((a, b) => b.parsed.totalSize - a.parsed.totalSize);
      parsedBindings = next;
    }

    function syncEventMods(e) {
      if ("ctrlKey" in e) {
        if (e.ctrlKey) heldTokens.add("Ctrl");
        else heldTokens.delete("Ctrl");
      }
      if ("altKey" in e) {
        if (e.altKey) heldTokens.add("Alt");
        else heldTokens.delete("Alt");
      }
      if ("shiftKey" in e) {
        if (e.shiftKey) heldTokens.add("Shift");
        else heldTokens.delete("Shift");
      }
      if ("metaKey" in e) {
        if (e.metaKey) heldTokens.add("Win");
        else heldTokens.delete("Win");
      }
    }

    function currentModsMatchExact(requiredMods) {
      for (const m of MOD_ORDER) {
        const isHeld = heldTokens.has(m);
        const isReq = requiredMods.has(m);
        if (isHeld !== isReq) return false;
      }
      return true;
    }

    function evaluateAndFire(e, extraWheelToken = null) {
      if (!enabled || !parsedBindings.length) return false;
      if (window.RawShuffleSearch?.isOpen?.()) return false;
      const typing = isEditableTarget(e.target);

      for (const { action, parsed } of parsedBindings) {
        if (extraWheelToken) {
          if (!parsed.hasWheel || !parsed.allTokens.has(extraWheelToken)) continue;
        } else {
          if (parsed.hasWheel) continue;
        }

        if (typing && !comboAllowedWhileTyping(parsed)) continue;
        if (!currentModsMatchExact(parsed.mods)) continue;

        let allKeysDown = true;
        for (const k of parsed.keys) {
          if (k === extraWheelToken) continue;
          if (!heldTokens.has(k)) {
            allKeysDown = false;
            break;
          }
        }
        if (!allKeysDown) continue;

        if (!extraWheelToken && latchedActions.has(action)) {
          // Still held from same press — keep suppressing browser default on mouse combos
          if (parsed.hasMouse) {
            e.preventDefault();
            e.stopPropagation();
          }
          return true;
        }

        const now = Date.now();
        const prevAt = lastFiredAt.get(action) || 0;
        if (now - prevAt < 260) {
          return true;
        }

        // Suppress browser default actions (Back/Forward on Mouse4/5, contextmenu on RightClick, scroll on Wheel)
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        if (parsed.allTokens.has("RightClick")) {
          suppressContextMenuUntil = now + 450;
        }
        if (parsed.hasMouse) {
          suppressAuxClickUntil = now + 450;
        }

        if (!extraWheelToken) {
          latchedActions.add(action);
        }
        lastFiredAt.set(action, now);

        // When the Windows Background Helper is connected, it already dispatches all non-wheel combos globally.
        // We still suppressed browser Back/Forward/contextmenu above, and skip duplicate dispatch here!
        if (!companionHandlesGlobal || extraWheelToken) {
          if (typeof onTrigger === "function") {
            onTrigger(action, parsed.raw);
          }
        }
        return true;
      }
      return false;
    }

    function releaseUnlatched() {
      for (const { action, parsed } of parsedBindings) {
        if (!latchedActions.has(action)) continue;
        let stillHeld = true;
        for (const tok of parsed.allTokens) {
          if (!heldTokens.has(tok)) {
            stillHeld = false;
            break;
          }
        }
        if (!stillHeld) {
          latchedActions.delete(action);
        }
      }
    }

    const onKeyDown = (e) => {
      syncEventMods(e);
      const tok = keyEventToToken(e);
      if (tok) heldTokens.add(tok);
      evaluateAndFire(e, null);
    };

    const onKeyUp = (e) => {
      const tok = keyEventToToken(e);
      if (tok) heldTokens.delete(tok);
      syncEventMods(e);
      releaseUnlatched();
    };

    const onMouseDown = (e) => {
      syncEventMods(e);
      const tok = mouseButtonToToken(e.button);
      if (tok) heldTokens.add(tok);
      evaluateAndFire(e, null);
    };

    const onMouseUp = (e) => {
      const tok = mouseButtonToToken(e.button);
      if (tok) heldTokens.delete(tok);
      syncEventMods(e);
      releaseUnlatched();
      if (Date.now() < suppressAuxClickUntil && e.button >= 1) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onAuxClick = (e) => {
      if (Date.now() < suppressAuxClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    };

    const onContextMenu = (e) => {
      if (Date.now() < suppressContextMenuUntil) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    };

    const onWheel = (e) => {
      if (!enabled || !parsedBindings.some((b) => b.parsed.hasWheel)) return;
      syncEventMods(e);
      if (e.deltaY === 0) return;
      const wheelTok = e.deltaY < 0 ? "WheelUp" : "WheelDown";
      evaluateAndFire(e, wheelTok);
    };

    const clearHeld = () => {
      heldTokens.clear();
      latchedActions.clear();
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("mouseup", onMouseUp, true);
    window.addEventListener("auxclick", onAuxClick, true);
    window.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("wheel", onWheel, { capture: true, passive: false });
    window.addEventListener("blur", clearHeld);
    document.addEventListener("visibilitychange", clearHeld);

    return {
      update,
      destroy() {
        window.removeEventListener("keydown", onKeyDown, true);
        window.removeEventListener("keyup", onKeyUp, true);
        window.removeEventListener("mousedown", onMouseDown, true);
        window.removeEventListener("mouseup", onMouseUp, true);
        window.removeEventListener("auxclick", onAuxClick, true);
        window.removeEventListener("contextmenu", onContextMenu, true);
        window.removeEventListener("wheel", onWheel, { capture: true });
        window.removeEventListener("blur", clearHeld);
        document.removeEventListener("visibilitychange", clearHeld);
      }
    };
  }

  window.RawShuffleHotkeys = {
    MOD_ORDER,
    MOD_SET,
    MOUSE_BUTTON_TOKENS,
    WHEEL_TOKENS,
    normalizeToken,
    splitComboTokens,
    formatCombo,
    parseCombo,
    keyEventToToken,
    mouseButtonToToken,
    isFirefoxCommandCompatible,
    comboNeedsGlobalHelper,
    attachPageListener
  };
})();
