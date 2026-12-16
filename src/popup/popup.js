const api = typeof browser !== "undefined" ? browser : chrome;
const isFirefox = typeof browser !== "undefined" && navigator.userAgent.includes("Firefox");
const isMobileBrowser = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "") || !api.commands;
const SPOTIFY_ORIGINS = ["https://open.spotify.com/*"];

const CMD_LABELS = {
  "prev-track": "Previous Song",
  "toggle-pause": "Play / Pause",
  "next-track": "Next Random Song",
  "toggle-shuffle": "Turn RawShuffle On / Off"
};

const DEFAULT_HOTKEYS = {
  "prev-track": "Alt+F5",
  "toggle-pause": "Alt+F6",
  "next-track": "Alt+F7",
  "toggle-shuffle": "Alt+F8"
};

const els = {
  statusPill: document.getElementById("status-pill"),
  banner: document.getElementById("takeover-banner"),
  bannerTitle: document.getElementById("takeover-title"),
  bannerMeta: document.getElementById("takeover-meta"),
  btnGrantYtPerm: document.getElementById("btn-grant-yt-perm"),
  btnToggle: document.getElementById("btn-shuffle-toggle"),
  btnPrev: document.getElementById("btn-prev"),
  btnPause: document.getElementById("btn-pause"),
  btnNext: document.getElementById("btn-next"),
  btnSearch: document.getElementById("btn-search-playlist"),
  optSpotify: document.getElementById("opt-spotify"),
  spotifyStatus: document.getElementById("spotify-status"),
  spotifyBarControls: document.getElementById("spotify-bar-controls"),
  optSpotifyBar: document.getElementById("opt-spotify-bar"),
  btnResetSpBar: document.getElementById("btn-reset-sp-bar"),
  optYtFloating: document.getElementById("opt-yt-floating"),
  btnResetYtBar: document.getElementById("btn-reset-yt-bar"),
  optAutoDisableYt: document.getElementById("opt-auto-disable-yt"),
  optReduce: document.getElementById("opt-reduce-repeats"),
  optLava: document.getElementById("opt-lavarand"),
  lavaStatus: document.getElementById("lava-status"),
  optCompanion: document.getElementById("opt-companion"),
  companionStatus: document.getElementById("companion-status"),
  btnTargetYoutube: document.getElementById("btn-target-youtube"),
  btnTargetSpotify: document.getElementById("btn-target-spotify"),
  hotkeyTargetHint: document.getElementById("hotkey-target-hint"),
  cardHotkeys: document.getElementById("card-hotkeys"),
  hotkeysList: document.getElementById("hotkeys-list"),
  btnEditShortcuts: document.getElementById("btn-edit-shortcuts"),
  keybindEditor: document.getElementById("keybind-editor"),
  keybindEditorHint: document.getElementById("keybind-editor-hint"),
  keybindEditorRows: document.getElementById("keybind-editor-rows"),
  keybindEditorMsg: document.getElementById("keybind-editor-msg"),
  btnResetKeybinds: document.getElementById("btn-reset-keybinds"),
  btnCancelKeybinds: document.getElementById("btn-cancel-keybinds"),
  btnSaveKeybinds: document.getElementById("btn-save-keybinds"),
  btnToggleTypeMode: document.getElementById("btn-toggle-type-mode"),
  btnBrowserShortcuts: document.getElementById("btn-browser-shortcuts"),
  cardTaskbar: document.getElementById("card-taskbar"),
  optTaskbarWidget: document.getElementById("opt-taskbar-widget"),
  taskbarSubControls: document.getElementById("taskbar-sub-controls"),
  optTaskbarCompact: document.getElementById("opt-taskbar-compact"),
  optTaskbarHideTab: document.getElementById("opt-taskbar-hide-tab"),
  optTaskbarHideFs: document.getElementById("opt-taskbar-hide-fs"),
  optTaskbarHidePip: document.getElementById("opt-taskbar-hide-pip"),
  optTaskbarShowTime: document.getElementById("opt-taskbar-show-time"),
  taskbarStatus: document.getElementById("taskbar-status"),
  cardDiscord: document.getElementById("card-discord"),
  optDiscordRpc: document.getElementById("opt-discord-rpc"),
  discordSubControls: document.getElementById("discord-sub-controls"),
  optDiscordMusicOnly: document.getElementById("opt-discord-music-only"),
  optDiscordGamePriority: document.getElementById("opt-discord-game-priority"),
  optDiscordListenAlong: document.getElementById("opt-discord-listen-along"),
  optDiscordPlaylistInfo: document.getElementById("opt-discord-playlist-info"),
  btnDiscordAppIds: document.getElementById("btn-discord-app-ids"),
  discordAppIdEditor: document.getElementById("discord-appid-editor"),
  inputDiscordYtId: document.getElementById("input-discord-yt-id"),
  inputDiscordYtmId: document.getElementById("input-discord-ytm-id"),
  btnCancelDiscordIds: document.getElementById("btn-cancel-discord-ids"),
  btnSaveDiscordIds: document.getElementById("btn-save-discord-ids"),
  discordIdMsg: document.getElementById("discord-id-msg"),
  discordStatus: document.getElementById("discord-status")
};

let currentSettings = {};
let currentCompanionConnected = false;
let draftKeybinds = {};

function fmt(n) {
  return typeof n === "number" ? n.toLocaleString() : String(n);
}

function setStatusWithGuideLink(el, prefixText, anchor = "#windows-hotkeys", linkLabel = "see setup guide here") {
  el.textContent = "";
  el.appendChild(document.createTextNode(prefixText));
  const link = document.createElement("a");
  link.href = `../onboarding/welcome.html${anchor}`;
  link.target = "_blank";
  link.className = "inline-link";
  link.textContent = linkLabel;
  el.appendChild(link);
}

let activeRecorder = null; // { name, input, held: Set, peak: Set, prevVal: string }
let manualTypeMode = false;
let companionHotkeysSuspended = false;

function setCompanionHotkeysSuspended(suspended) {
  const next = Boolean(suspended);
  if (next === companionHotkeysSuspended) return;
  companionHotkeysSuspended = next;
  api.runtime.sendMessage({ type: "SUSPEND_COMPANION_HOTKEYS", suspended: next }).catch(() => {});
}

function isModifierToken(tok) {
  return tok === "Ctrl" || tok === "Alt" || tok === "Shift" || tok === "Win";
}

function isMouseToken(tok) {
  return tok === "LeftClick" || tok === "RightClick" || tok === "MiddleClick" || tok === "Mouse4" || tok === "Mouse5";
}

function syncHeldModifiersFromEvent(e) {
  if (!activeRecorder || !e) return;
  if (!e.ctrlKey) activeRecorder.held.delete("Ctrl");
  if (!e.altKey) activeRecorder.held.delete("Alt");
  if (!e.shiftKey) activeRecorder.held.delete("Shift");
  if (!e.metaKey) activeRecorder.held.delete("Win");
}

function getEffectiveHotkeysMap(cmds = []) {
  const custom = currentSettings.customHotkeys || currentSettings.companionHotkeys || null;
  const out = {};
  for (const name of Object.keys(CMD_LABELS)) {
    if (custom && typeof custom[name] === "string") {
      out[name] = custom[name];
    } else {
      const found = cmds.find((c) => c.name === name);
      out[name] = found?.shortcut || DEFAULT_HOTKEYS[name];
    }
  }
  return out;
}

function stopActiveRecorder(commit = false) {
  if (!activeRecorder) return;
  const rec = activeRecorder;
  activeRecorder = null;
  rec.input.classList.remove("is-recording");

  if (commit && rec.peak.size > 0 && window.RawShuffleHotkeys) {
    const combo = window.RawShuffleHotkeys.formatCombo(rec.peak);
    const parsed = window.RawShuffleHotkeys.parseCombo(combo);
    if (parsed) {
      draftKeybinds[rec.name] = parsed.raw;
      rec.input.value = parsed.raw;
      if (parsed.hasWheel && currentSettings.companionEnabled) {
        els.keybindEditorMsg.textContent = "Wheel combos work inside YouTube/Spotify tabs (mouse buttons & keyboard combos work globally on Windows).";
      } else {
        els.keybindEditorMsg.textContent = "";
      }
      return;
    }
    els.keybindEditorMsg.textContent = "Add a key or mouse button (plain LeftClick or modifier alone isn't allowed).";
  }

  rec.input.value = draftKeybinds[rec.name] || "Not set";
}

function startRecordingFor(name, input) {
  if (activeRecorder && activeRecorder.input === input) return;
  stopActiveRecorder(false);
  activeRecorder = {
    name,
    input,
    held: new Set(),
    peak: new Set(),
    prevVal: draftKeybinds[name] || ""
  };
  input.classList.add("is-recording");
  input.value = "Press keys / mouse…";
  els.keybindEditorMsg.textContent = "Hold any keyboard + mouse combo, then release (Esc cancels).";
}

window.addEventListener(
  "keydown",
  (e) => {
    if (!activeRecorder || manualTypeMode || !window.RawShuffleHotkeys) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    if (e.key === "Escape" && activeRecorder.peak.size === 0) {
      stopActiveRecorder(false);
      els.keybindEditorMsg.textContent = "";
      return;
    }

    const tok = window.RawShuffleHotkeys.keyEventToToken(e);
    if (!tok) return;
    // Also capture currently-held modifiers from event flags in case a modifier keydown happened before click
    if (e.ctrlKey) { activeRecorder.held.add("Ctrl"); activeRecorder.peak.add("Ctrl"); }
    if (e.altKey) { activeRecorder.held.add("Alt"); activeRecorder.peak.add("Alt"); }
    if (e.shiftKey) { activeRecorder.held.add("Shift"); activeRecorder.peak.add("Shift"); }
    if (e.metaKey) { activeRecorder.held.add("Win"); activeRecorder.peak.add("Win"); }

    activeRecorder.held.add(tok);
    activeRecorder.peak.add(tok);
    activeRecorder.input.value = window.RawShuffleHotkeys.formatCombo(activeRecorder.peak);
  },
  true
);

window.addEventListener(
  "keyup",
  (e) => {
    if (!activeRecorder || manualTypeMode || !window.RawShuffleHotkeys) return;
    e.preventDefault();
    e.stopPropagation();
    const tok = window.RawShuffleHotkeys.keyEventToToken(e);
    if (tok) activeRecorder.held.delete(tok);
    syncHeldModifiersFromEvent(e);

    // Commit immediately once a non-modifier keyboard key is released (so Ctrl+Shift+4 locks in
    // cleanly on releasing '4' without getting stuck if Chrome drops a modifier keyup)
    const hasHeldMouse = Array.from(activeRecorder.held).some(isMouseToken);
    if (tok && !isModifierToken(tok) && !hasHeldMouse) {
      const candidate = window.RawShuffleHotkeys.formatCombo(activeRecorder.peak);
      if (window.RawShuffleHotkeys.parseCombo(candidate)) {
        stopActiveRecorder(true);
        return;
      }
    }

    if (activeRecorder.held.size === 0 && activeRecorder.peak.size > 0) {
      stopActiveRecorder(true);
    }
  },
  true
);

window.addEventListener(
  "mousedown",
  (e) => {
    if (!activeRecorder || manualTypeMode || !window.RawShuffleHotkeys) return;
    const tok = window.RawShuffleHotkeys.mouseButtonToToken(e.button);
    if (!tok) return;

    // Clicking outside the active recording input (e.g. next box, Save, Cancel, Clear):
    // NEVER swallow the click or append +LeftClick! Commit any valid combo and let the click pass.
    if (tok === "LeftClick" && e.target !== activeRecorder.input) {
      const candidate = window.RawShuffleHotkeys.formatCombo(activeRecorder.peak);
      const isValid = Boolean(activeRecorder.peak.size > 0 && window.RawShuffleHotkeys.parseCombo(candidate));
      stopActiveRecorder(isValid);
      return;
    }

    // Plain LeftClick inside the input with nothing held does nothing
    if (tok === "LeftClick" && activeRecorder.held.size === 0) {
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    activeRecorder.held.add(tok);
    activeRecorder.peak.add(tok);
    activeRecorder.input.value = window.RawShuffleHotkeys.formatCombo(activeRecorder.peak);
  },
  true
);

window.addEventListener(
  "mouseup",
  (e) => {
    if (!activeRecorder || manualTypeMode || !window.RawShuffleHotkeys) return;
    const tok = window.RawShuffleHotkeys.mouseButtonToToken(e.button);
    if (!tok) return;
    if (!activeRecorder.held.has(tok) && !activeRecorder.peak.has(tok)) return;
    e.preventDefault();
    e.stopPropagation();
    activeRecorder.held.delete(tok);
    syncHeldModifiersFromEvent(e);
    if (activeRecorder.held.size === 0 && activeRecorder.peak.size > 0) {
      stopActiveRecorder(true);
    }
  },
  true
);

window.addEventListener(
  "auxclick",
  (e) => {
    if (!activeRecorder || manualTypeMode) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  },
  true
);

window.addEventListener(
  "contextmenu",
  (e) => {
    if (!activeRecorder || manualTypeMode) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  },
  true
);

window.addEventListener(
  "wheel",
  (e) => {
    if (!activeRecorder || manualTypeMode || !window.RawShuffleHotkeys) return;
    if (activeRecorder.held.size === 0 || e.deltaY === 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    const wTok = e.deltaY < 0 ? "WheelUp" : "WheelDown";
    activeRecorder.peak.add(wTok);
    stopActiveRecorder(true);
  },
  { capture: true, passive: false }
);

window.addEventListener("blur", () => {
  if (!activeRecorder || manualTypeMode || !window.RawShuffleHotkeys) return;
  const candidate = window.RawShuffleHotkeys.formatCombo(activeRecorder.peak);
  const isValid = Boolean(activeRecorder.peak.size > 0 && window.RawShuffleHotkeys.parseCombo(candidate));
  stopActiveRecorder(isValid);
});

window.addEventListener("pagehide", () => {
  setCompanionHotkeysSuspended(false);
});

async function renderHotkeys() {
  if (isMobileBrowser || !api.commands?.getAll) {
    els.cardHotkeys?.classList.add("hidden");
    return;
  }
  const cmds = await api.commands.getAll();
  const effectiveMap = getEffectiveHotkeysMap(cmds);
  els.hotkeysList.textContent = "";
  const usingWindowsHelper = Boolean(currentSettings.companionEnabled && currentCompanionConnected);

  for (const name of Object.keys(CMD_LABELS)) {
    const row = document.createElement("div");
    row.className = "hotkey-row";
    const combo = effectiveMap[name] || "";
    const parsed = combo && window.RawShuffleHotkeys ? window.RawShuffleHotkeys.parseCombo(combo) : null;
    const browserCmd = cmds.find((c) => c.name === name);

    let shortcutText = "Not set";
    if (combo) {
      if (usingWindowsHelper && parsed && !parsed.hasWheel) {
        shortcutText = `${combo} (Windows)`;
      } else if (!isFirefox && browserCmd?.shortcut && combo === DEFAULT_HOTKEYS[name] && !currentSettings.customHotkeys) {
        shortcutText = `${browserCmd.shortcut} (Chrome)`;
      } else if (!isFirefox && browserCmd?.shortcut && browserCmd.shortcut.toLowerCase() === combo.toLowerCase()) {
        shortcutText = `${browserCmd.shortcut} (Chrome)`;
      } else {
        shortcutText = `${combo} (Tab)`;
      }
    } else if (!isFirefox && browserCmd?.shortcut) {
      shortcutText = `${browserCmd.shortcut} (Chrome)`;
    }

    const labelSpan = document.createElement("span");
    labelSpan.textContent = CMD_LABELS[name];
    const kbdEl = document.createElement("kbd");
    kbdEl.textContent = shortcutText;
    row.appendChild(labelSpan);
    row.appendChild(kbdEl);
    els.hotkeysList.appendChild(row);
  }
}

function applyKeybindEditorInputMode() {
  stopActiveRecorder(false);
  const usingWindowsHelper = Boolean(currentSettings.companionEnabled && currentCompanionConnected);
  if (manualTypeMode) {
    els.keybindEditorHint.textContent =
      "Type combos directly (e.g. Ctrl+Shift+4, Alt+Mouse4, F9) then click Save.";
    if (els.btnToggleTypeMode) els.btnToggleTypeMode.textContent = "Switch to live recorder";
  } else {
    els.keybindEditorHint.textContent = usingWindowsHelper
      ? "Click a box and press any keyboard + mouse combo (syncs globally to Windows)."
      : "Click a box and press any keyboard + mouse combo (works in tabs; turn on Windows Helper below for global use).";
    if (els.btnToggleTypeMode) els.btnToggleTypeMode.textContent = "Type combos manually";
  }

  els.keybindEditorRows.querySelectorAll(".keybind-input").forEach((inp) => {
    const cmd = inp.dataset.cmd;
    inp.readOnly = !manualTypeMode;
    inp.placeholder = manualTypeMode ? "e.g. Ctrl+Shift+4" : "";
    if (manualTypeMode) {
      inp.value = draftKeybinds[cmd] || "";
    } else {
      inp.value = draftKeybinds[cmd] || "Not set";
    }
  });
}

async function openKeybindEditor() {
  if (isMobileBrowser || !api.commands?.getAll) return;
  const cmds = await api.commands.getAll();
  draftKeybinds = getEffectiveHotkeysMap(cmds);
  manualTypeMode = false;
  setCompanionHotkeysSuspended(true);

  els.keybindEditorMsg.textContent = "";

  if (!isFirefox) {
    els.btnBrowserShortcuts?.classList.remove("hidden");
  } else {
    els.btnBrowserShortcuts?.classList.add("hidden");
  }

  els.keybindEditorRows.textContent = "";
  for (const [name, label] of Object.entries(CMD_LABELS)) {
    const row = document.createElement("div");
    row.className = "hotkey-row";

    const span = document.createElement("span");
    span.textContent = label;

    const wrap = document.createElement("div");
    wrap.className = "keybind-input-wrap";

    const input = document.createElement("input");
    input.type = "text";
    input.readOnly = true;
    input.className = "keybind-input";
    input.value = draftKeybinds[name] || "Not set";
    input.dataset.cmd = name;
    input.title = "Click and press any keyboard + mouse combo (e.g. Ctrl+Shift+4, Alt+Mouse4, MiddleClick)";

    input.addEventListener("click", (e) => {
      if (manualTypeMode) return;
      e.preventDefault();
      e.stopPropagation();
      startRecordingFor(name, input);
    });

    input.addEventListener("input", () => {
      if (!manualTypeMode) return;
      draftKeybinds[name] = input.value.trim();
      els.keybindEditorMsg.textContent = "";
    });

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "btn-clear-bind";
    clearBtn.title = `Clear ${label} hotkey`;
    clearBtn.textContent = "✕";
    clearBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (activeRecorder && activeRecorder.name === name) {
        stopActiveRecorder(false);
      }
      draftKeybinds[name] = "";
      input.value = manualTypeMode ? "" : "Not set";
      els.keybindEditorMsg.textContent = "";
    });

    wrap.appendChild(input);
    wrap.appendChild(clearBtn);
    row.appendChild(span);
    row.appendChild(wrap);
    els.keybindEditorRows.appendChild(row);
  }

  applyKeybindEditorInputMode();
  els.hotkeysList.classList.add("hidden");
  els.keybindEditor.classList.remove("hidden");
  els.btnEditShortcuts.textContent = "Close Editor";
}

function closeKeybindEditor() {
  stopActiveRecorder(false);
  manualTypeMode = false;
  setCompanionHotkeysSuspended(false);
  els.keybindEditor.classList.add("hidden");
  els.hotkeysList.classList.remove("hidden");
  els.btnEditShortcuts.textContent = "Edit Keybinds";
}

async function saveKeybinds() {
  if (!manualTypeMode && activeRecorder && window.RawShuffleHotkeys) {
    const candidate = window.RawShuffleHotkeys.formatCombo(activeRecorder.peak);
    const isValid = Boolean(activeRecorder.peak.size > 0 && window.RawShuffleHotkeys.parseCombo(candidate));
    stopActiveRecorder(isValid);
  } else {
    stopActiveRecorder(false);
  }

  // Validate & normalize typed combos when in manual typing mode
  if (manualTypeMode && window.RawShuffleHotkeys) {
    const normalized = {};
    for (const [name, label] of Object.entries(CMD_LABELS)) {
      const raw = String(draftKeybinds[name] || "").trim();
      if (!raw || raw.toLowerCase() === "not set") {
        normalized[name] = "";
        continue;
      }
      const parsed = window.RawShuffleHotkeys.parseCombo(raw);
      if (!parsed) {
        els.keybindEditorMsg.textContent = `Invalid combo for ${label}: "${raw}" (example: Ctrl+Shift+4 or Alt+Mouse4).`;
        return;
      }
      normalized[name] = parsed.raw;
    }
    draftKeybinds = normalized;
  }

  els.keybindEditorMsg.textContent = "Saving…";

  try {
    await api.runtime.sendMessage({
      type: "UPDATE_SETTINGS",
      patch: {
        customHotkeys: { ...draftKeybinds },
        companionHotkeys: { ...draftKeybinds }
      }
    });

    // Also sync Firefox-compatible keyboard combos into Firefox's native commands API
    if (isFirefox && typeof api.commands?.update === "function") {
      for (const [name, shortcut] of Object.entries(draftKeybinds)) {
        if (shortcut && window.RawShuffleHotkeys?.isFirefoxCommandCompatible(shortcut)) {
          try {
            await api.commands.update({ name, shortcut });
          } catch (_) {}
        }
      }
    }

    closeKeybindEditor();
    await refreshUI();
  } catch (err) {
    els.keybindEditorMsg.textContent = err?.message || "Could not save keybinds.";
  }
}

async function refreshUI() {
  const [{ settings, spotifyPermissionGranted, youtubePermissionGranted, lavaPoolSize, companionConnected, companionLastError, discordRpcStatus }, pageStatus] =
    await Promise.all([
      api.runtime.sendMessage({ type: "GET_SETTINGS" }),
      api.runtime.sendMessage({ type: "GET_ACTIVE_STATUS" })
    ]);

  currentSettings = settings;
  currentCompanionConnected = Boolean(companionConnected);
  const spActive = Boolean(settings.spotifyEnabled && spotifyPermissionGranted);
  const ytPermGranted = youtubePermissionGranted !== false;
  if (els.btnGrantYtPerm) {
    els.btnGrantYtPerm.classList.toggle("hidden", ytPermGranted);
  }
  els.optSpotify.checked = spActive;
  els.optYtFloating.checked = Boolean(settings.ytBarFloating);
  els.optAutoDisableYt.checked = settings.autoDisableYtShuffle !== false;
  els.optReduce.checked = Boolean(settings.reduceRepeats);
  els.optLava.checked = Boolean(settings.lavaRandEnabled);
  els.optCompanion.checked = Boolean(settings.companionEnabled);
  if (els.optTaskbarWidget) {
    const tbOn = Boolean(settings.taskbarWidgetEnabled);
    els.optTaskbarWidget.checked = tbOn;
    els.taskbarSubControls?.classList.toggle("hidden", !tbOn);
    if (els.optTaskbarCompact) els.optTaskbarCompact.checked = Boolean(settings.taskbarCompactMode);
    if (els.optTaskbarHideTab) els.optTaskbarHideTab.checked = settings.taskbarHideOnPlayingTab !== false;
    if (els.optTaskbarHideFs) els.optTaskbarHideFs.checked = settings.taskbarHideInFullscreen !== false;
    if (els.optTaskbarHidePip) els.optTaskbarHidePip.checked = Boolean(settings.taskbarHideOnPip);
    if (els.optTaskbarShowTime) els.optTaskbarShowTime.checked = settings.taskbarShowElapsedTime !== false;
    if (els.taskbarStatus) {
      if (!tbOn) {
        els.taskbarStatus.textContent = "Optional — works with YouTube, YT Music, Spotify Web & Spotify Desktop";
      } else if (companionConnected) {
        els.taskbarStatus.textContent = "✓ Taskbar Widget active (drag pill horizontally to position)";
      } else {
        setStatusWithGuideLink(els.taskbarStatus, "Windows Companion not detected — ", "#windows-hotkeys", "see setup guide here");
      }
    }
  }

  if (spActive) {
    els.spotifyStatus.textContent = "✓ Active for open.spotify.com (drag ⋮⋮ to move bar, — to hide)";
    els.spotifyBarControls.classList.remove("hidden");
    els.optSpotifyBar.checked = !settings.spotifyBarHidden;
  } else {
    els.spotifyStatus.textContent = "Optional — asks permission for open.spotify.com only when turned on";
    els.spotifyBarControls.classList.add("hidden");
  }

  const effectiveTarget = spActive && settings.hotkeyTarget === "spotify" ? "spotify" : "youtube";
  els.btnTargetYoutube.classList.toggle("is-selected", effectiveTarget === "youtube");
  els.btnTargetYoutube.setAttribute("aria-checked", String(effectiveTarget === "youtube"));
  els.btnTargetSpotify.classList.toggle("is-selected", effectiveTarget === "spotify");
  els.btnTargetSpotify.setAttribute("aria-checked", String(effectiveTarget === "spotify"));
  els.btnTargetSpotify.disabled = !spActive;
  els.btnTargetSpotify.title = spActive
    ? "Route hotkeys to Spotify Web only (ignores YouTube tabs)"
    : "Turn on Spotify Web above to route hotkeys to Spotify";

  if (!spActive) {
    els.hotkeyTargetHint.textContent = "Hotkeys control YouTube (turn on Spotify Web above to switch)";
  } else if (effectiveTarget === "spotify") {
    els.hotkeyTargetHint.textContent = "Hotkeys control Spotify Web only (YouTube tabs ignored)";
  } else {
    els.hotkeyTargetHint.textContent = "Hotkeys control YouTube only (Spotify tabs ignored)";
  }

  const canSearch = Boolean(pageStatus?.playlistId && pageStatus?.totalTracks > 0);
  els.btnSearch.disabled = !canSearch;
  els.btnSearch.textContent = canSearch
    ? `🔍 Search Loaded Playlist (${fmt(pageStatus.totalTracks)} songs)`
    : "🔍 Search Loaded Playlist";

  if (settings.lavaRandEnabled) {
    els.lavaStatus.textContent = `Lava lamp randomness active · ${lavaPoolSize} extra random bytes ready`;
  } else {
    els.lavaStatus.textContent = "Using your device's built-in true random generator";
  }

  if (settings.companionEnabled) {
    if (companionConnected) {
      els.companionStatus.textContent = "✓ Connected to Windows Background Hotkeys (Keyboard & Mouse)";
    } else {
      const errNote = companionLastError ? ` (${companionLastError})` : "";
      setStatusWithGuideLink(
        els.companionStatus,
        isFirefox
          ? `Not connected${errNote} — `
          : `Not connected${errNote} — `
      );
    }
  } else {
    setStatusWithGuideLink(
      els.companionStatus,
      isFirefox
        ? "Optional for background hotkeys — "
        : "Optional (only needed for Alt+F5–F8) — "
    );
  }

  const isActive = Boolean(settings.enabled && pageStatus?.playlistId);
  els.statusPill.textContent = isActive ? "✓ ACTIVE" : settings.enabled ? "READY" : "OFF";
  els.statusPill.className = `pill ${settings.enabled ? "pill-on" : "pill-off"}`;

  els.btnToggle.textContent = settings.enabled ? "Turn Off RawShuffle" : "Turn On RawShuffle";
  els.btnToggle.classList.toggle("is-on", Boolean(settings.enabled));

  const platformName = pageStatus?.platform === "spotify" ? "Spotify Web" : "YouTube";

  if (!ytPermGranted) {
    els.banner.className = "banner banner-idle";
    els.bannerTitle.textContent = "Grant YouTube site permission once";
    els.bannerMeta.textContent = "Click below so RawShuffle stays active automatically on every refresh.";
  } else if (!pageStatus?.hasMediaTab) {
    els.banner.className = "banner banner-idle";
    els.bannerTitle.textContent = spActive
      ? "No YouTube or Spotify tab open"
      : "No YouTube tab open";
    els.bannerMeta.textContent = spActive
      ? "Open any YouTube or Spotify Web playlist to start true random shuffle."
      : "Open any YouTube playlist (or turn on Spotify Web below).";
  } else if (pageStatus.ready === false) {
    els.banner.className = "banner banner-idle";
    els.bannerTitle.textContent = `${platformName} tab needs a quick refresh`;
    els.bannerMeta.textContent = "Reload the tab once so RawShuffle can attach.";
  } else if (!pageStatus.playlistId) {
    els.banner.className = "banner banner-idle";
    els.bannerTitle.textContent = `${platformName} open (not in a playlist)`;
    els.bannerMeta.textContent =
      pageStatus.platform === "spotify"
        ? "Open any Spotify playlist, Liked Songs, or album to activate RawShuffle."
        : "Open any YouTube playlist to activate RawShuffle.";
  } else if (pageStatus.needsRefreshHint) {
    els.banner.className = "banner banner-idle";
    els.bannerTitle.textContent = "Refresh Spotify tab once to connect";
    els.bannerMeta.textContent = "Reload open.spotify.com so RawShuffle can index all songs.";
  } else if (settings.enabled) {
    els.banner.className = "banner banner-active";
    const pos = pageStatus.currentIndex
      ? `#${fmt(pageStatus.currentIndex)} / ${fmt(pageStatus.totalTracks)}`
      : `${fmt(pageStatus.totalTracks)} songs`;
    els.bannerTitle.textContent = `✓ RawShuffle Active · ${platformName} (${pos})`;
    els.bannerMeta.textContent = `${pageStatus.currentTitle || "Ready"} · ${pageStatus.lastEntropySource || "True Random"}`;
  } else {
    els.banner.className = "banner banner-idle";
    els.bannerTitle.textContent = `${platformName} Ready (${pageStatus.totalTracks ? fmt(pageStatus.totalTracks) : "?"} songs)`;
    els.bannerMeta.textContent = `Currently using ${platformName}'s default player. Turn on RawShuffle to take over.`;
  }

  await renderHotkeys();

  // Discord Rich Presence & Taskbar Widget sections (desktop only)
  if (isMobileBrowser || !api.commands) {
    els.cardDiscord?.classList.add("hidden");
    els.cardTaskbar?.classList.add("hidden");
  } else {
    els.cardTaskbar?.classList.remove("hidden");
    els.cardDiscord?.classList.remove("hidden");
    const rpcOn = Boolean(settings.discordRpcEnabled);
    els.optDiscordRpc.checked = rpcOn;
    els.optDiscordMusicOnly.checked = settings.discordMusicOnly !== false;
    els.optDiscordGamePriority.checked = settings.discordGamePriority !== false;
    els.optDiscordListenAlong.checked = settings.discordListenAlong !== false;
    if (els.optDiscordPlaylistInfo) {
      els.optDiscordPlaylistInfo.checked = Boolean(settings.discordShowPlaylistInfo);
    }
    els.discordSubControls.classList.toggle("hidden", !rpcOn);

    if (rpcOn) {
      if (!companionConnected) {
        setStatusWithGuideLink(
          els.discordStatus,
          "Companion not connected — ",
          "#discord-rpc",
          "install Windows Companion"
        );
      } else if (discordRpcStatus?.needsAppId) {
        setStatusWithGuideLink(
          els.discordStatus,
          "Click App IDs above to add your Discord App ID(s) — ",
          "#discord-rpc",
          "30-sec guide"
        );
      } else if (discordRpcStatus?.pausedForGame) {
        els.discordStatus.textContent = `✓ Paused for game (${discordRpcStatus.pausedForGame}) — game takes priority`;
      } else if (discordRpcStatus?.showing && discordRpcStatus?.title) {
        const plat = discordRpcStatus.platform === "ytmusic" ? "YouTube Music" : "YouTube";
        const artistSuffix =
          discordRpcStatus.artist && discordRpcStatus.artist !== plat
            ? ` — ${discordRpcStatus.artist}`
            : "";
        els.discordStatus.textContent = `✓ ${plat}: ${discordRpcStatus.title}${artistSuffix}`;
      } else if (discordRpcStatus?.filteredReason) {
        els.discordStatus.textContent = `✓ Music Only active — ${discordRpcStatus.filteredReason}`;
      } else if (discordRpcStatus?.error) {
        els.discordStatus.textContent = `Discord: ${discordRpcStatus.error}`;
      } else {
        els.discordStatus.textContent = "✓ Ready — play a song on YouTube or YT Music to show on Discord";
      }
    } else {
      setStatusWithGuideLink(
        els.discordStatus,
        "Optional (desktop YouTube & YT Music; Spotify uses Discord's built-in link) — ",
        "#discord-rpc",
        "setup guide"
      );
    }
  }
}

els.btnToggle.addEventListener("click", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { enabled: !currentSettings.enabled }
  });
  await refreshUI();
});

els.btnPrev.addEventListener("click", () => api.runtime.sendMessage({ type: "POPUP_COMMAND", command: "prev-track" }));
els.btnPause.addEventListener("click", () => api.runtime.sendMessage({ type: "POPUP_COMMAND", command: "toggle-pause" }));
els.btnNext.addEventListener("click", () => api.runtime.sendMessage({ type: "POPUP_COMMAND", command: "next-track" }));

els.btnSearch.addEventListener("click", async () => {
  await api.runtime.sendMessage({ type: "POPUP_COMMAND", command: "open-search" });
  window.close();
});

els.optSpotifyBar.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { spotifyBarHidden: !els.optSpotifyBar.checked }
  });
  await refreshUI();
});

els.btnResetSpBar.addEventListener("click", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { spotifyBarHidden: false }
  });
  await api.runtime.sendMessage({ type: "POPUP_COMMAND", command: "reset-bar-position", platform: "spotify" });
  await refreshUI();
});

els.optSpotify.addEventListener("change", async () => {
  if (els.optSpotify.checked) {
    const granted = await api.permissions
      .request({ origins: SPOTIFY_ORIGINS })
      .catch(() => false);
    if (!granted) {
      els.optSpotify.checked = false;
      return;
    }
  }
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { spotifyEnabled: els.optSpotify.checked }
  });
  await refreshUI();
});

els.optYtFloating.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { ytBarFloating: els.optYtFloating.checked }
  });
  await refreshUI();
});

els.btnResetYtBar.addEventListener("click", async () => {
  await api.runtime.sendMessage({ type: "POPUP_COMMAND", command: "reset-bar-position", platform: "youtube" });
  await refreshUI();
});

els.optAutoDisableYt.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { autoDisableYtShuffle: els.optAutoDisableYt.checked }
  });
  await refreshUI();
});

els.optReduce.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { reduceRepeats: els.optReduce.checked }
  });
  await refreshUI();
});

els.optLava.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { lavaRandEnabled: els.optLava.checked }
  });
  if (els.optLava.checked) {
    await api.runtime.sendMessage({ type: "TEST_LAVARAND" });
  }
  await refreshUI();
});

els.optCompanion.addEventListener("change", async () => {
  if (els.optCompanion.checked) {
    const granted = await api.permissions.request({ permissions: ["nativeMessaging"] }).catch(() => false);
    if (!granted) {
      els.optCompanion.checked = false;
      return;
    }
  }
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { companionEnabled: els.optCompanion.checked }
  });
  closeKeybindEditor();
  await refreshUI();
  setTimeout(refreshUI, 450);
});

async function setHotkeyTarget(target) {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { hotkeyTarget: target }
  });
  await refreshUI();
}

els.btnTargetYoutube.addEventListener("click", () => setHotkeyTarget("youtube"));
els.btnTargetSpotify.addEventListener("click", () => {
  if (!els.btnTargetSpotify.disabled) {
    setHotkeyTarget("spotify");
  }
});

els.btnEditShortcuts.addEventListener("click", () => {
  if (!els.keybindEditor.classList.contains("hidden")) {
    closeKeybindEditor();
  } else {
    openKeybindEditor();
  }
});

els.btnCancelKeybinds.addEventListener("click", closeKeybindEditor);
els.btnToggleTypeMode?.addEventListener("click", () => {
  manualTypeMode = !manualTypeMode;
  applyKeybindEditorInputMode();
});
els.btnBrowserShortcuts?.addEventListener("click", () => api.tabs.create({ url: "chrome://extensions/shortcuts" }));
els.btnSaveKeybinds.addEventListener("click", saveKeybinds);
els.btnResetKeybinds.addEventListener("click", () => {
  draftKeybinds = { ...DEFAULT_HOTKEYS };
  els.keybindEditorRows.querySelectorAll(".keybind-input").forEach((inp) => {
    const name = inp.dataset.cmd;
    if (name && draftKeybinds[name]) inp.value = draftKeybinds[name];
  });
  els.keybindEditorMsg.textContent = "Defaults loaded — click Save to apply.";
});


els.optTaskbarWidget?.addEventListener("change", async () => {
  if (els.optTaskbarWidget.checked) {
    const granted = await api.permissions.request({ permissions: ["nativeMessaging"] }).catch(() => false);
    if (!granted) {
      els.optTaskbarWidget.checked = false;
      return;
    }
  }
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { taskbarWidgetEnabled: els.optTaskbarWidget.checked }
  });
  await refreshUI();
});

els.optTaskbarCompact?.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { taskbarCompactMode: els.optTaskbarCompact.checked }
  });
  await refreshUI();
});

els.optTaskbarHideTab?.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { taskbarHideOnPlayingTab: els.optTaskbarHideTab.checked }
  });
  await refreshUI();
});

els.optTaskbarHideFs?.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { taskbarHideInFullscreen: els.optTaskbarHideFs.checked }
  });
  await refreshUI();
});

els.optTaskbarHidePip?.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { taskbarHideOnPip: els.optTaskbarHidePip.checked }
  });
  await refreshUI();
});

els.optTaskbarShowTime?.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { taskbarShowElapsedTime: els.optTaskbarShowTime.checked }
  });
  await refreshUI();
});

els.optDiscordRpc?.addEventListener("change", async () => {
  if (els.optDiscordRpc.checked) {
    const granted = await api.permissions.request({ permissions: ["nativeMessaging"] }).catch(() => false);
    if (!granted) {
      els.optDiscordRpc.checked = false;
      return;
    }
  }
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { discordRpcEnabled: els.optDiscordRpc.checked }
  });
  await refreshUI();
});

els.optDiscordMusicOnly?.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { discordMusicOnly: els.optDiscordMusicOnly.checked }
  });
  await refreshUI();
});

els.optDiscordGamePriority?.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { discordGamePriority: els.optDiscordGamePriority.checked }
  });
  await refreshUI();
});

els.optDiscordListenAlong?.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { discordListenAlong: els.optDiscordListenAlong.checked }
  });
  await refreshUI();
});

els.optDiscordPlaylistInfo?.addEventListener("change", async () => {
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { discordShowPlaylistInfo: els.optDiscordPlaylistInfo.checked }
  });
  await refreshUI();
});

els.btnDiscordAppIds?.addEventListener("click", () => {
  const isHidden = els.discordAppIdEditor.classList.contains("hidden");
  if (isHidden) {
    els.inputDiscordYtId.value = currentSettings.discordYtAppId || "";
    els.inputDiscordYtmId.value = currentSettings.discordYtmAppId || "";
    els.discordIdMsg.textContent = "";
    els.discordAppIdEditor.classList.remove("hidden");
    els.btnDiscordAppIds.textContent = "Close";
  } else {
    els.discordAppIdEditor.classList.add("hidden");
    els.btnDiscordAppIds.textContent = "Custom IDs";
  }
});

els.btnCancelDiscordIds?.addEventListener("click", () => {
  els.discordAppIdEditor.classList.add("hidden");
  els.btnDiscordAppIds.textContent = "Custom IDs";
});

els.btnSaveDiscordIds?.addEventListener("click", async () => {
  const ytId = (els.inputDiscordYtId.value || "").trim();
  const ytmId = (els.inputDiscordYtmId.value || "").trim();
  const validOrEmpty = (v) => !v || /^\d{16,22}$/.test(v);
  if (!validOrEmpty(ytId) || !validOrEmpty(ytmId)) {
    els.discordIdMsg.textContent = "App IDs should be 16–22 digit numbers from Discord Developer Portal.";
    return;
  }
  await api.runtime.sendMessage({
    type: "UPDATE_SETTINGS",
    patch: { discordYtAppId: ytId, discordYtmAppId: ytmId }
  });
  els.discordAppIdEditor.classList.add("hidden");
  els.btnDiscordAppIds.textContent = "Custom IDs";
  await refreshUI();
});

els.btnGrantYtPerm?.addEventListener("click", async () => {
  const granted = await api.permissions
    .request({
      origins: [
        "https://www.youtube.com/*",
        "https://m.youtube.com/*",
        "https://music.youtube.com/*"
      ]
    })
    .catch(() => false);
  if (granted) {
    await refreshUI();
  }
});

refreshUI();
