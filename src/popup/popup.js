const api = typeof browser !== "undefined" ? browser : chrome;
const isFirefox = typeof browser !== "undefined" && navigator.userAgent.includes("Firefox");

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
  btnToggle: document.getElementById("btn-shuffle-toggle"),
  btnPrev: document.getElementById("btn-prev"),
  btnPause: document.getElementById("btn-pause"),
  btnNext: document.getElementById("btn-next"),
  optAutoDisableYt: document.getElementById("opt-auto-disable-yt"),
  optReduce: document.getElementById("opt-reduce-repeats"),
  optLava: document.getElementById("opt-lavarand"),
  lavaStatus: document.getElementById("lava-status"),
  optCompanion: document.getElementById("opt-companion"),
  companionStatus: document.getElementById("companion-status"),
  hotkeysList: document.getElementById("hotkeys-list"),
  btnEditShortcuts: document.getElementById("btn-edit-shortcuts"),
  keybindEditor: document.getElementById("keybind-editor"),
  keybindEditorHint: document.getElementById("keybind-editor-hint"),
  keybindEditorRows: document.getElementById("keybind-editor-rows"),
  keybindEditorMsg: document.getElementById("keybind-editor-msg"),
  btnResetKeybinds: document.getElementById("btn-reset-keybinds"),
  btnCancelKeybinds: document.getElementById("btn-cancel-keybinds"),
  btnSaveKeybinds: document.getElementById("btn-save-keybinds")
};

let currentSettings = {};
let draftKeybinds = {};

function fmt(n) {
  return typeof n === "number" ? n.toLocaleString() : String(n);
}

function keyEventToCombo(e) {
  const mods = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Command");

  const ignoreKeys = new Set(["Control", "Alt", "Shift", "Meta"]);
  if (ignoreKeys.has(e.key)) return null;

  let keyName = "";
  if (/^F([1-9]|1[0-2])$/i.test(e.key)) {
    keyName = e.key.toUpperCase();
  } else if (/^[a-zA-Z0-9]$/.test(e.key)) {
    keyName = e.key.toUpperCase();
  } else {
    const specialMap = {
      ArrowLeft: "Left",
      ArrowRight: "Right",
      ArrowUp: "Up",
      ArrowDown: "Down",
      " ": "Space",
      Home: "Home",
      End: "End",
      PageUp: "PageUp",
      PageDown: "PageDown"
    };
    keyName = specialMap[e.key] || "";
  }

  if (!keyName || mods.length === 0) return null;
  return [...mods, keyName].join("+");
}

async function renderHotkeys() {
  const cmds = await api.commands.getAll();
  els.hotkeysList.innerHTML = "";

  for (const cmd of cmds) {
    if (!CMD_LABELS[cmd.name]) continue;
    const row = document.createElement("div");
    row.className = "hotkey-row";
    const shortcutText =
      currentSettings.companionEnabled && currentSettings.companionHotkeys?.[cmd.name]
        ? `${currentSettings.companionHotkeys[cmd.name]} (Windows)`
        : cmd.shortcut || "Not set";
    const labelSpan = document.createElement("span");
    labelSpan.textContent = CMD_LABELS[cmd.name];
    const kbdEl = document.createElement("kbd");
    kbdEl.textContent = shortcutText;
    row.appendChild(labelSpan);
    row.appendChild(kbdEl);
    els.hotkeysList.appendChild(row);
  }
}

async function openKeybindEditor() {
  // On Chrome without Windows Companion, open Chrome's native global shortcuts page
  if (!isFirefox && !currentSettings.companionEnabled) {
    api.tabs.create({ url: "chrome://extensions/shortcuts" });
    return;
  }

  const cmds = await api.commands.getAll();
  draftKeybinds = {};
  for (const name of Object.keys(CMD_LABELS)) {
    if (currentSettings.companionEnabled) {
      draftKeybinds[name] = currentSettings.companionHotkeys?.[name] || DEFAULT_HOTKEYS[name];
    } else {
      const found = cmds.find((c) => c.name === name);
      draftKeybinds[name] = found?.shortcut || DEFAULT_HOTKEYS[name];
    }
  }

  els.keybindEditorHint.textContent = currentSettings.companionEnabled
    ? "Editing Windows Background Hotkeys — click a box and press your combo."
    : "Editing Firefox shortcuts — click a box and press your combo.";
  els.keybindEditorMsg.textContent = "";

  els.keybindEditorRows.innerHTML = "";
  for (const [name, label] of Object.entries(CMD_LABELS)) {
    const row = document.createElement("div");
    row.className = "hotkey-row";

    const span = document.createElement("span");
    span.textContent = label;

    const input = document.createElement("input");
    input.type = "text";
    input.readOnly = true;
    input.className = "keybind-input";
    input.value = draftKeybinds[name];
    input.dataset.cmd = name;
    input.title = "Click and press a modifier + key (e.g. Alt+F7)";

    input.addEventListener("keydown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const combo = keyEventToCombo(e);
      if (combo) {
        draftKeybinds[name] = combo;
        input.value = combo;
        els.keybindEditorMsg.textContent = "";
      } else if (!["Control", "Alt", "Shift", "Meta"].includes(e.key)) {
        els.keybindEditorMsg.textContent = "Include Alt, Ctrl, or Shift with a key (e.g. Alt+F7).";
      }
    });

    row.appendChild(span);
    row.appendChild(input);
    els.keybindEditorRows.appendChild(row);
  }

  els.hotkeysList.classList.add("hidden");
  els.keybindEditor.classList.remove("hidden");
  els.btnEditShortcuts.textContent = "Close Editor";
}

function closeKeybindEditor() {
  els.keybindEditor.classList.add("hidden");
  els.hotkeysList.classList.remove("hidden");
  els.btnEditShortcuts.textContent = "Edit Keybinds";
}

async function saveKeybinds() {
  els.keybindEditorMsg.textContent = "Saving…";

  try {
    if (currentSettings.companionEnabled) {
      await api.runtime.sendMessage({
        type: "UPDATE_SETTINGS",
        patch: { companionHotkeys: { ...draftKeybinds } }
      });
    }

    if (isFirefox && typeof api.commands.update === "function") {
      for (const [name, shortcut] of Object.entries(draftKeybinds)) {
        try {
          await api.commands.update({ name, shortcut });
        } catch (err) {
          els.keybindEditorMsg.textContent = `Firefox rejected "${shortcut}" for ${CMD_LABELS[name]}.`;
          return;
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
  const [{ settings, lavaPoolSize, companionConnected }, pageStatus] =
    await Promise.all([
      api.runtime.sendMessage({ type: "GET_SETTINGS" }),
      api.runtime.sendMessage({ type: "GET_ACTIVE_STATUS" })
    ]);

  currentSettings = settings;
  els.optAutoDisableYt.checked = settings.autoDisableYtShuffle !== false;
  els.optReduce.checked = Boolean(settings.reduceRepeats);
  els.optLava.checked = Boolean(settings.lavaRandEnabled);
  els.optCompanion.checked = Boolean(settings.companionEnabled);

  if (settings.lavaRandEnabled) {
    els.lavaStatus.textContent = `Lava lamp randomness active · ${lavaPoolSize} extra random bytes ready`;
  } else {
    els.lavaStatus.textContent = "Using your device's built-in true random generator";
  }

  if (settings.companionEnabled) {
    if (companionConnected) {
      els.companionStatus.textContent = "✓ Connected to Windows Background Hotkeys";
    } else {
      els.companionStatus.innerHTML = `Not connected yet — <a href="../onboarding/welcome.html#windows-hotkeys" target="_blank" class="inline-link">see setup guide here</a>`;
    }
  } else {
    els.companionStatus.innerHTML = `Optional — <a href="../onboarding/welcome.html#windows-hotkeys" target="_blank" class="inline-link">see setup guide here</a>`;
  }

  const isActive = Boolean(settings.enabled && pageStatus?.playlistId);
  els.statusPill.textContent = isActive ? "✓ ACTIVE" : settings.enabled ? "READY" : "OFF";
  els.statusPill.className = `pill ${settings.enabled ? "pill-on" : "pill-off"}`;

  els.btnToggle.textContent = settings.enabled ? "Turn Off RawShuffle" : "Turn On RawShuffle";
  els.btnToggle.classList.toggle("is-on", Boolean(settings.enabled));

  if (!pageStatus?.hasYouTubeTab) {
    els.banner.className = "banner banner-idle";
    els.bannerTitle.textContent = "No YouTube tab open";
    els.bannerMeta.textContent = "Open any YouTube playlist to start true random shuffle.";
  } else if (!pageStatus.playlistId) {
    els.banner.className = "banner banner-idle";
    els.bannerTitle.textContent = "YouTube open (not in a playlist)";
    els.bannerMeta.textContent = "Open any playlist to activate RawShuffle.";
  } else if (settings.enabled) {
    els.banner.className = "banner banner-active";
    const pos = pageStatus.currentIndex
      ? `#${fmt(pageStatus.currentIndex)} / ${fmt(pageStatus.totalTracks)}`
      : `${fmt(pageStatus.totalTracks)} songs`;
    els.bannerTitle.textContent = `✓ RawShuffle is Active (${pos})`;
    els.bannerMeta.textContent = `${pageStatus.currentTitle || "Ready"} · ${pageStatus.lastEntropySource || "True Random"}`;
  } else {
    els.banner.className = "banner banner-idle";
    els.bannerTitle.textContent = `Playlist Ready (${pageStatus.totalTracks ? fmt(pageStatus.totalTracks) : "?"} songs)`;
    els.bannerMeta.textContent = "Currently using YouTube's default player. Turn on RawShuffle to take over.";
  }

  await renderHotkeys();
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
});

els.btnEditShortcuts.addEventListener("click", () => {
  if (!els.keybindEditor.classList.contains("hidden")) {
    closeKeybindEditor();
  } else {
    openKeybindEditor();
  }
});

els.btnCancelKeybinds.addEventListener("click", closeKeybindEditor);
els.btnSaveKeybinds.addEventListener("click", saveKeybinds);
els.btnResetKeybinds.addEventListener("click", () => {
  draftKeybinds = { ...DEFAULT_HOTKEYS };
  els.keybindEditorRows.querySelectorAll(".keybind-input").forEach((inp) => {
    const name = inp.dataset.cmd;
    if (name && draftKeybinds[name]) inp.value = draftKeybinds[name];
  });
  els.keybindEditorMsg.textContent = "Defaults loaded — click Save to apply.";
});

refreshUI();
