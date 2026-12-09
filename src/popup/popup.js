const api = typeof browser !== "undefined" ? browser : chrome;
const isFirefox = typeof browser !== "undefined" && navigator.userAgent.includes("Firefox");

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
  btnEditShortcuts: document.getElementById("btn-edit-shortcuts")
};

let currentSettings = {};

function fmt(n) {
  return typeof n === "number" ? n.toLocaleString() : String(n);
}

async function renderHotkeys() {
  const cmds = await api.commands.getAll();
  const labels = {
    "prev-track": "Previous Song",
    "toggle-pause": "Play / Pause",
    "next-track": "Next Random Song",
    "toggle-shuffle": "Turn RawShuffle On / Off"
  };

  els.hotkeysList.innerHTML = "";
  for (const cmd of cmds) {
    if (!labels[cmd.name]) continue;
    const row = document.createElement("div");
    row.className = "hotkey-row";
    const shortcutText =
      currentSettings.companionEnabled && currentSettings.companionHotkeys?.[cmd.name]
        ? `${currentSettings.companionHotkeys[cmd.name]} (Windows)`
        : cmd.shortcut || "Not set";
    row.innerHTML = `<span>${labels[cmd.name]}</span><kbd>${shortcutText}</kbd>`;
    els.hotkeysList.appendChild(row);
  }
}

async function refreshUI() {
  const [{ settings, lavaPoolSize, companionConnected, companionLastError }, pageStatus] =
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
  await refreshUI();
});

els.btnEditShortcuts.addEventListener("click", () => {
  if (isFirefox) {
    api.tabs.create({ url: "about:addons" });
  } else {
    api.tabs.create({ url: "chrome://extensions/shortcuts" });
  }
});

refreshUI();
