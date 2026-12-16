const api = typeof browser !== "undefined" ? browser : chrome;

const YT_ORIGINS = ["https://www.youtube.com/*", "https://m.youtube.com/*", "https://music.youtube.com/*"];
const SPOTIFY_ORIGINS = ["https://open.spotify.com/*"];
const SPOTIFY_SCRIPT_IDS = ["rawshuffle-spotify-bridge", "rawshuffle-spotify-content"];

const LAVARAND_FIXED_URL = "https://csprng.xyz/v1/api";
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const DISCORD_APP_ID_RE = /^\d{16,22}$/;

const DEFAULT_SETTINGS = {
  enabled: false,
  autoDisableYtShuffle: true,   // ON by default, user can turn off
  reduceRepeats: false,         // OFF by default
  lavaRandEnabled: false,       // Optional Cloudflare LavaRand boost
  lavaRandUrl: LAVARAND_FIXED_URL,
  spotifyEnabled: false,        // Optional Spotify Web support
  spotifyBarHidden: false,      // Optional hide floating bar on Spotify Web
  ytBarFloating: false,         // Optional movable floating bar on desktop YouTube
  hotkeyTarget: "youtube",      // Exclusive hotkey target: "youtube" | "spotify"
  companionEnabled: false,      // Optional Windows Background Hotkeys helper
  discordRpcEnabled: false,     // Optional Desktop Discord Rich Presence (YouTube & YT Music)
  discordMusicOnly: true,       // Strict music-only filter (ON by default)
  discordGamePriority: true,    // Pause YouTube RPC automatically whenever a game is running
  discordListenAlong: true,     // Show live timestamped "Listen Along" button on Discord profile
  discordShowPlaylistInfo: false,// Optional playlist name & track position on full Discord profile card
  discordYtAppId: "",           // Optional custom Discord Developer Application ID ("YouTube")
  discordYtmAppId: "",          // Optional custom Discord Developer Application ID ("YouTube Music")
  taskbarWidgetEnabled: false,  // Optional Windows Taskbar Now-Playing Widget (via Windows Companion)
  taskbarHideOnPlayingTab: true,// Auto-hide taskbar widget when viewing the exact playing tab
  taskbarHideInFullscreen: true,// Auto-hide taskbar widget during fullscreen apps/games
  taskbarShowElapsedTime: true, // Show elapsed / total track time on taskbar widget
  taskbarCompactMode: false,    // Narrower compact taskbar widget for smaller taskbars
  taskbarHideOnPip: false,      // Auto-hide taskbar widget while browser Picture-in-Picture is open
  customHotkeys: {
    "prev-track": "Alt+F5",
    "toggle-pause": "Alt+F6",
    "next-track": "Alt+F7",
    "toggle-shuffle": "Alt+F8"
  },
  companionHotkeys: {
    "prev-track": "Alt+F5",
    "toggle-pause": "Alt+F6",
    "next-track": "Alt+F7",
    "toggle-shuffle": "Alt+F8"
  }
};

const ALLOWED_SETTINGS_KEYS = new Set([
  "enabled",
  "autoDisableYtShuffle",
  "reduceRepeats",
  "lavaRandEnabled",
  "spotifyEnabled",
  "spotifyBarHidden",
  "ytBarFloating",
  "hotkeyTarget",
  "companionEnabled",
  "discordRpcEnabled",
  "discordMusicOnly",
  "discordGamePriority",
  "discordListenAlong",
  "discordShowPlaylistInfo",
  "discordYtAppId",
  "discordYtmAppId",
  "taskbarWidgetEnabled",
  "taskbarHideOnPlayingTab",
  "taskbarHideInFullscreen",
  "taskbarShowElapsedTime",
  "taskbarCompactMode",
  "taskbarHideOnPip",
  "customHotkeys",
  "companionHotkeys"
]);

const COMPANION_HOST = "com.rawshuffle.companion";
const DEFAULT_DISCORD_YT_APP_ID = "1581646881447223368";
const DEFAULT_DISCORD_YTM_APP_ID = "1581646950430675119";
let companionPort = null;
let companionConnected = false;
let companionLastError = "";
let bgServicesInitPromise = null;

let discordActiveTabId = null;
let discordLastPayloadSig = "";
let discordLastStartEpoch = 0;
const taskbarTabsState = new Map(); // tabId -> { platform, title, artist, trackId, currentTime, duration, paused, isLive, enabled, playlistCount, updatedAt, lastPlayingAt }
let taskbarActiveTabId = null;
let discordRpcStatus = {
  connected: false,
  showing: false,
  needsAppId: false,
  platform: "",
  title: "",
  artist: "",
  filteredReason: "",
  pausedForGame: "",
  error: ""
};
const ytmDbMusicCache = new Map();
const ytmSearchCache = new Map();
const ytWatchNextCache = new Map();

let lavaBytePool = [];
let lavaFetching = false;

function sanitizeSettingsPatch(rawPatch) {
  if (!rawPatch || typeof rawPatch !== "object") return {};
  const clean = {};
  for (const [k, v] of Object.entries(rawPatch)) {
    if (!ALLOWED_SETTINGS_KEYS.has(k)) continue;
    if (k === "hotkeyTarget") {
      if (v === "youtube" || v === "spotify") clean[k] = v;
    } else if (k === "discordYtAppId" || k === "discordYtmAppId") {
      const s = String(v || "").trim();
      if (!s || DISCORD_APP_ID_RE.test(s)) clean[k] = s;
    } else if (k === "customHotkeys" || k === "companionHotkeys") {
      if (v && typeof v === "object") {
        const hk = {};
        for (const act of ["prev-track", "toggle-pause", "next-track", "toggle-shuffle"]) {
          if (typeof v[act] === "string" && v[act].length <= 64) hk[act] = v[act];
        }
        clean[k] = hk;
      }
    } else {
      clean[k] = Boolean(v);
    }
  }
  return clean;
}

async function getSettings() {
  let stored = null;
  try {
    stored = await api.storage.local.get(null);
  } catch (_) {
    try {
      stored = await api.storage.local.get(DEFAULT_SETTINGS);
    } catch (__) {
      stored = {};
    }
  }
  if (!stored || typeof stored !== "object") stored = {};
  const merged = { ...DEFAULT_SETTINGS, ...stored };
  merged.lavaRandUrl = LAVARAND_FIXED_URL;
  const effectiveHotkeys = {
    ...DEFAULT_SETTINGS.customHotkeys,
    ...(stored.companionHotkeys || {}),
    ...(stored.customHotkeys || {})
  };
  merged.customHotkeys = effectiveHotkeys;
  merged.companionHotkeys = effectiveHotkeys;
  return merged;
}

async function hasYouTubePermission() {
  try {
    return await api.permissions.contains({ origins: YT_ORIGINS });
  } catch (_) {
    return true;
  }
}

async function hasSpotifyPermission() {
  try {
    return await api.permissions.contains({ origins: SPOTIFY_ORIGINS });
  } catch (_) {
    return false;
  }
}

async function injectYouTubeScriptsIntoTab(tabId) {
  if (!api.scripting || !tabId) return false;
  try {
    await api.scripting.insertCSS({ target: { tabId }, files: ["content.css"] }).catch(() => {});
    await api.scripting
      .executeScript({ target: { tabId }, files: ["page-bridge.js"], world: "MAIN" })
      .catch(() => {});
    await api.scripting.executeScript({
      target: { tabId },
      files: ["rng.js", "playlist-search.js", "hotkeys.js", "content.js"]
    });
    return true;
  } catch (_) {
    return false;
  }
}

async function injectYouTubeScriptsIntoOpenTabs() {
  if (!api.scripting || !api.tabs) return;
  try {
    const ytTabs = await api.tabs.query({ url: YT_ORIGINS });
    for (const tab of ytTabs) {
      if (!tab?.id) continue;
      const alive = await api.tabs.sendMessage(tab.id, { type: "GET_PAGE_STATUS" }).catch(() => null);
      if (!alive?.ready) {
        await injectYouTubeScriptsIntoTab(tab.id);
      }
    }
  } catch (_) {}
}

async function syncSpotifyScripts(enabled) {
  if (!api.scripting) return;

  try {
    await api.scripting.unregisterContentScripts({ ids: SPOTIFY_SCRIPT_IDS });
  } catch (_) {}

  if (!enabled) return;

  const granted = await hasSpotifyPermission();
  if (!granted) return;

  try {
    await api.scripting.registerContentScripts([
      {
        id: "rawshuffle-spotify-bridge",
        matches: SPOTIFY_ORIGINS,
        js: ["spotify-bridge.js"],
        runAt: "document_start",
        world: "MAIN",
        persistAcrossSessions: true
      },
      {
        id: "rawshuffle-spotify-content",
        matches: SPOTIFY_ORIGINS,
        js: ["rng.js", "playlist-search.js", "hotkeys.js", "spotify-content.js"],
        css: ["content.css"],
        runAt: "document_idle",
        persistAcrossSessions: true
      }
    ]);
  } catch (err) {
    console.debug("[RawShuffle] Spotify registerContentScripts error:", err?.message || err);
  }

  // Inject into any already-open Spotify Web tabs
  try {
    const spTabs = await api.tabs.query({ url: SPOTIFY_ORIGINS });
    for (const tab of spTabs) {
      if (!tab.id) continue;
      await api.scripting.insertCSS({ target: { tabId: tab.id }, files: ["content.css"] }).catch(() => {});
      await api.scripting
        .executeScript({ target: { tabId: tab.id }, files: ["spotify-bridge.js"], world: "MAIN" })
        .catch(() => {});
      await api.scripting
        .executeScript({ target: { tabId: tab.id }, files: ["rng.js", "playlist-search.js", "hotkeys.js", "spotify-content.js"] })
        .catch(() => {});
    }
  } catch (_) {}
}

async function refillLavaPool(force = false) {
  if (lavaFetching) return;
  const settings = await getSettings();
  if (!settings.lavaRandEnabled && !force) return;
  if (lavaBytePool.length >= 64 && !force) return;

  lavaFetching = true;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(LAVARAND_FIXED_URL, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    let bytes = [];
    if (Array.isArray(data.bytes)) {
      bytes = data.bytes.map((b) => b & 0xff);
    } else if (typeof data.Data === "string") {
      const bin = atob(data.Data);
      for (let i = 0; i < bin.length; i++) bytes.push(bin.charCodeAt(i));
    } else if (typeof data.hex === "string") {
      for (let i = 0; i < data.hex.length; i += 2) {
        bytes.push(parseInt(data.hex.slice(i, i + 2), 16) & 0xff);
      }
    }

    if (bytes.length > 0) {
      lavaBytePool.push(...bytes);
      if (lavaBytePool.length > 256) {
        lavaBytePool = lavaBytePool.slice(-256);
      }
    }
  } catch (err) {
    console.debug("[RawShuffle] LavaRand fetch skipped, using device random:", err?.message || err);
  } finally {
    lavaFetching = false;
  }
}

async function updateTabBadge(tabId, active) {
  try {
    const iconPaths = active
      ? {
          16: "icons/icon-active-16.png",
          32: "icons/icon-active-32.png",
          48: "icons/icon-active-48.png",
          128: "icons/icon-active-128.png"
        }
      : {
          16: "icons/icon-16.png",
          32: "icons/icon-32.png",
          48: "icons/icon-48.png",
          128: "icons/icon-128.png"
        };

    if (api.action?.setIcon) await api.action.setIcon({ tabId, path: iconPaths });
    if (api.action?.setBadgeText) await api.action.setBadgeText({ tabId, text: active ? "ON" : "" });
    if (active) {
      if (api.action?.setBadgeBackgroundColor) await api.action.setBadgeBackgroundColor({ tabId, color: "#10b981" });
    }
  } catch (_) {}
}

function getTabPlatform(urlStr = "") {
  if (urlStr.startsWith("https://open.spotify.com/")) return "spotify";
  if (
    urlStr.startsWith("https://www.youtube.com/") ||
    urlStr.startsWith("https://m.youtube.com/") ||
    urlStr.startsWith("https://music.youtube.com/")
  ) {
    return "youtube";
  }
  return null;
}

function isMediaPlaylistTab(tab) {
  const url = tab?.url || "";
  if (url.startsWith("https://open.spotify.com/")) {
    return (
      url.includes("/playlist/") ||
      url.includes("/collection/tracks") ||
      url.includes("/album/")
    );
  }
  return url.includes("/watch") || url.includes("list=");
}

async function getEffectiveHotkeyTarget(settings) {
  if (
    settings.hotkeyTarget === "spotify" &&
    settings.spotifyEnabled &&
    (await hasSpotifyPermission())
  ) {
    return "spotify";
  }
  return "youtube";
}

function pickBestTab(tabs, focusedTabId = null) {
  if (!tabs.length) return null;

  // 1. Currently focused tab in lastFocusedWindow (if it belongs to this candidate set)
  if (focusedTabId !== null) {
    const focused = tabs.find((t) => t.id === focusedTabId);
    if (focused) return focused;
  }

  const playlistTabs = tabs.filter(isMediaPlaylistTab);

  // 2. Audible playlist/watch tab
  const audiblePlaylist = playlistTabs.find((t) => t.audible);
  if (audiblePlaylist) return audiblePlaylist;

  // 3. Any audible tab in candidate set
  const audibleAny = tabs.find((t) => t.audible);
  if (audibleAny) return audibleAny;

  // 4. Active playlist tab in any window
  const activePlaylist = playlistTabs.find((t) => t.active);
  if (activePlaylist) return activePlaylist;

  // 5. Any playlist/watch tab, else active/first tab
  if (playlistTabs.length) return playlistTabs[0];
  return tabs.find((t) => t.active) || tabs[0];
}

async function findTabForPlatform(platform) {
  const urls = platform === "spotify" ? SPOTIFY_ORIGINS : YT_ORIGINS;
  const tabs = await api.tabs.query({ url: urls });
  if (!tabs.length) return null;

  let focusedId = null;
  try {
    const [focusedActive] = await api.tabs.query({ active: true, lastFocusedWindow: true });
    if (focusedActive?.id) focusedId = focusedActive.id;
  } catch (_) {}

  return pickBestTab(tabs, focusedId);
}

async function findActiveMediaTab() {
  const settings = await getSettings();
  const spotifyReady = settings.spotifyEnabled && (await hasSpotifyPermission());
  const queryUrls = spotifyReady ? [...YT_ORIGINS, ...SPOTIFY_ORIGINS] : [...YT_ORIGINS];

  const tabs = await api.tabs.query({ url: queryUrls });
  if (!tabs.length) return null;

  // 1. If the user is actively viewing a YouTube or Spotify tab, show/control that tab in the popup
  try {
    const [focusedActive] = await api.tabs.query({ active: true, lastFocusedWindow: true });
    if (focusedActive && tabs.some((t) => t.id === focusedActive.id)) {
      return focusedActive;
    }
  } catch (_) {}

  // 2. Otherwise prefer the selected hotkey target platform first
  const preferredPlatform = await getEffectiveHotkeyTarget(settings);
  const preferredTabs = tabs.filter((t) => getTabPlatform(t.url || "") === preferredPlatform);
  if (preferredTabs.length) {
    return pickBestTab(preferredTabs);
  }

  return pickBestTab(tabs);
}

async function dispatchControlCommand(command, options = {}) {
  let tab = null;
  let targetLabel = "YouTube or Spotify";

  if (options.hotkeyOnly) {
    const settings = await getSettings();
    const targetPlatform = await getEffectiveHotkeyTarget(settings);
    targetLabel = targetPlatform === "spotify" ? "Spotify Web" : "YouTube";
    tab = await findTabForPlatform(targetPlatform);
  } else if (options.platform) {
    targetLabel = options.platform === "spotify" ? "Spotify Web" : "YouTube";
    tab = await findTabForPlatform(options.platform);
  } else {
    tab = await findActiveMediaTab();
  }

  if (!tab || !tab.id) return { ok: false, reason: `No ${targetLabel} tab found` };

  try {
    const res = await api.tabs.sendMessage(tab.id, { type: "RAWSHUFFLE_COMMAND", command });
    return { ok: true, res };
  } catch (err) {
    // Auto-inject into already-open YouTube tabs if the content script wasn't attached yet
    if (getTabPlatform(tab.url || "") === "youtube") {
      const injected = await injectYouTubeScriptsIntoTab(tab.id);
      if (injected) {
        await new Promise((r) => setTimeout(r, 260));
        try {
          const retryRes = await api.tabs.sendMessage(tab.id, { type: "RAWSHUFFLE_COMMAND", command });
          return { ok: true, res: retryRes };
        } catch (_) {}
      }
    }
    return { ok: false, reason: err?.message || `Could not reach ${targetLabel} tab` };
  }
}

const lastHotkeyDispatchAt = new Map();

async function dispatchHotkeyDeduped(command) {
  const now = Date.now();
  const prev = lastHotkeyDispatchAt.get(command) || 0;
  if (now - prev < 250) return { ok: true, deduped: true };
  lastHotkeyDispatchAt.set(command, now);
  return dispatchControlCommand(command, { hotkeyOnly: true });
}

if (api.commands?.onCommand) {
  api.commands.onCommand.addListener((command) => {
    dispatchHotkeyDeduped(command);
  });
}

async function broadcastSettingsToMediaTabs(settingsOverride = null) {
  try {
    const settings = settingsOverride || (await getSettings());
    const broadcastUrls = [...YT_ORIGINS];
    if (await hasSpotifyPermission()) {
      broadcastUrls.push(...SPOTIFY_ORIGINS);
    }
    const mediaTabs = await api.tabs.query({ url: broadcastUrls });
    for (const t of mediaTabs) {
      api.tabs
        .sendMessage(t.id, {
          type: "SETTINGS_CHANGED",
          settings,
          companionConnected
        })
        .catch(() => {});
    }
  } catch (_) {}
}

function buildCompanionConfigMessage(settings) {
  return {
    type: "configure",
    hotkeysEnabled: Boolean(settings.companionEnabled),
    hotkeysSuspended: false,
    hotkeys: settings.customHotkeys || settings.companionHotkeys || DEFAULT_SETTINGS.customHotkeys,
    discordRpc: {
      enabled: Boolean(settings.discordRpcEnabled),
      gamePriority: settings.discordGamePriority !== false,
      ytAppId: String(settings.discordYtAppId || DEFAULT_DISCORD_YT_APP_ID).trim(),
      ytmAppId: String(settings.discordYtmAppId || DEFAULT_DISCORD_YTM_APP_ID).trim()
    },
    taskbarWidget: {
      enabled: Boolean(settings.taskbarWidgetEnabled),
      hideOnPlayingTab: settings.taskbarHideOnPlayingTab !== false,
      hideInFullscreen: settings.taskbarHideInFullscreen !== false,
      showElapsedTime: settings.taskbarShowElapsedTime !== false,
      compactMode: Boolean(settings.taskbarCompactMode),
      hideOnPip: Boolean(settings.taskbarHideOnPip)
    }
  };
}

function shouldKeepCompanionRunning(settings) {
  return Boolean(settings.companionEnabled || settings.discordRpcEnabled || settings.taskbarWidgetEnabled);
}

let lastBrowserWindowFocusId = null;

async function computeIsViewingTab(tabId) {
  if (!tabId) return false;
  const noneId = api.windows?.WINDOW_ID_NONE ?? -1;
  if (lastBrowserWindowFocusId === noneId) return false;
  try {
    const tab = await api.tabs.get(tabId);
    if (!tab || !tab.active) return false;
    if (api.windows?.get) {
      const win = await api.windows.get(tab.windowId);
      if (win && (win.focused === false || win.state === "minimized")) return false;
    }
    return true;
  } catch (_) {
    return false;
  }
}

async function pushTaskbarStateToCompanion() {
  const settings = await getSettings();
  if (!settings.taskbarWidgetEnabled) return;
  if (!companionPort) {
    const ok = await connectCompanion();
    if (!ok || !companionPort) return;
  }
  // Verify tracked tabs still exist (never prune on a short timer since background tabs throttle intervals!)
  for (const tid of Array.from(taskbarTabsState.keys())) {
    try {
      await api.tabs.get(tid);
    } catch (_) {
      taskbarTabsState.delete(tid);
    }
  }
  const entries = Array.from(taskbarTabsState.entries()).filter(([, st]) => st && st.title);
  if (entries.length === 0) {
    taskbarActiveTabId = null;
    try { companionPort.postMessage({ type: "taskbar-clear" }); } catch (_) {}
    return;
  }
  entries.sort((a, b) => {
    const sa = a[1];
    const sb = b[1];
    if (sa.paused !== sb.paused) return sa.paused ? 1 : -1;
    if ((sb.lastPlayingAt || 0) !== (sa.lastPlayingAt || 0)) return (sb.lastPlayingAt || 0) - (sa.lastPlayingAt || 0);
    return (sb.updatedAt || 0) - (sa.updatedAt || 0);
  });
  const [chosenTabId, chosen] = entries[0];
  taskbarActiveTabId = chosenTabId;
  const isViewingPlayingTab = await computeIsViewingTab(chosenTabId);
  // Advance elapsed time cleanly when re-pushing on window/tab focus change
  let effectiveTime = Number(chosen.currentTime || 0);
  if (!chosen.paused && !chosen.isLive && chosen.updatedAt > 0) {
    const dt = Math.max(0, (Date.now() - chosen.updatedAt) / 1000);
    effectiveTime += dt;
    if (chosen.duration > 0) effectiveTime = Math.min(effectiveTime, chosen.duration);
  }
  try {
    companionPort.postMessage({
      type: "taskbar-update",
      state: {
        tabId: chosenTabId,
        platform: chosen.platform || "youtube",
        title: chosen.title || "",
        artist: chosen.artist || "",
        trackId: chosen.trackId || "",
        currentTime: effectiveTime,
        duration: Number(chosen.duration || 0),
        paused: Boolean(chosen.paused),
        isLive: Boolean(chosen.isLive),
        enabled: Boolean(chosen.enabled),
        playlistCount: Number(chosen.playlistCount || 0),
        isViewingPlayingTab,
        isPip: Boolean(chosen.isPip)
      }
    });
  } catch (_) {}
}

async function handleTaskbarHeartbeat(tabId, payload) {
  if (!tabId) return;
  const settings = await getSettings();
  if (!settings.taskbarWidgetEnabled) {
    taskbarTabsState.delete(tabId);
    return;
  }
  if (!payload || !payload.title) {
    taskbarTabsState.delete(tabId);
    await pushTaskbarStateToCompanion();
    return;
  }
  const now = Date.now();
  const prev = taskbarTabsState.get(tabId);
  const paused = Boolean(payload.paused);
  taskbarTabsState.set(tabId, {
    platform: String(payload.platform || "youtube"),
    title: String(payload.title || "").slice(0, 160),
    artist: String(payload.artist || "").slice(0, 120),
    trackId: String(payload.trackId || "").slice(0, 128),
    currentTime: Math.max(0, Number(payload.currentTime || 0)),
    duration: Math.max(0, Number(payload.duration || 0)),
    paused,
    isLive: Boolean(payload.isLive),
    enabled: Boolean(payload.enabled),
    playlistCount: Math.max(0, Number(payload.playlistCount || 0)),
    isPip: Boolean(payload.isPip),
    updatedAt: now,
    lastPlayingAt: !paused ? now : (prev?.lastPlayingAt || 0)
  });
  await pushTaskbarStateToCompanion();
}

async function handleTaskbarCompanionCommand(msg) {
  const cmd = msg?.command;
  if (!cmd) return;
  const targetTabId = taskbarActiveTabId;

  if (cmd === "disable-taskbar-widget") {
    const prev = await getSettings();
    const updated = { ...prev, taskbarWidgetEnabled: false };
    try { await api.storage.local.set({ taskbarWidgetEnabled: false }); } catch (_) {}
    taskbarTabsState.clear();
    taskbarActiveTabId = null;
    if (shouldKeepCompanionRunning(updated)) {
      try { companionPort?.postMessage(buildCompanionConfigMessage(updated)); } catch (_) {}
    } else {
      disconnectCompanion();
    }
    await broadcastSettingsToMediaTabs(updated);
    return;
  }

  if (cmd === "sync-widget-prefs") {
    const patch = {};
    if (typeof msg.hideOnPlayingTab === "boolean") patch.taskbarHideOnPlayingTab = msg.hideOnPlayingTab;
    if (typeof msg.hideInFullscreen === "boolean") patch.taskbarHideInFullscreen = msg.hideInFullscreen;
    if (typeof msg.showElapsedTime === "boolean") patch.taskbarShowElapsedTime = msg.showElapsedTime;
    if (typeof msg.compactMode === "boolean") patch.taskbarCompactMode = msg.compactMode;
    if (typeof msg.hideOnPip === "boolean") patch.taskbarHideOnPip = msg.hideOnPip;
    if (Object.keys(patch).length > 0) {
      try { await api.storage.local.set(patch); } catch (_) {}
    }
    return;
  }

  if (cmd === "focus-source") {
    if (targetTabId) {
      try {
        const tab = await api.tabs.update(targetTabId, { active: true });
        if (tab?.windowId && api.windows?.update) {
          await api.windows.update(tab.windowId, { focused: true });
        }
      } catch (_) {}
    }
    return;
  }

  if (cmd === "open-settings") {
    if (targetTabId) {
      try {
        const tab = await api.tabs.update(targetTabId, { active: true });
        if (tab?.windowId && api.windows?.update) {
          await api.windows.update(tab.windowId, { focused: true });
        }
      } catch (_) {}
    }
    try {
      if (typeof api.action?.openPopup === "function") {
        await api.action.openPopup();
        return;
      }
    } catch (_) {}
    try {
      await api.tabs.create({ url: api.runtime.getURL("popup/popup.html") });
    } catch (_) {}
    return;
  }

  if (cmd === "request-tracks") {
    if (!targetTabId) return;
    try {
      const res = await api.tabs.sendMessage(targetTabId, { type: "GET_PLAYLIST_TRACKS" });
      if (companionPort && Array.isArray(res?.tracks)) {
        companionPort.postMessage({ type: "taskbar-tracks", tracks: res.tracks });
      }
    } catch (_) {}
    return;
  }

  if (cmd === "play-track") {
    if (!targetTabId) return;
    try {
      await api.tabs.sendMessage(targetTabId, {
        type: "RAWSHUFFLE_PLAY_TRACK",
        index: msg.index,
        trackId: msg.trackId
      });
    } catch (_) {}
    return;
  }

  if (targetTabId) {
    try {
      await api.tabs.sendMessage(targetTabId, { type: "RAWSHUFFLE_COMMAND", command: cmd });
      return;
    } catch (_) {}
  }
  if (["prev-track", "toggle-pause", "next-track", "toggle-shuffle"].includes(cmd)) {
    await dispatchControlCommand(cmd);
  }
}

api.tabs?.onActivated?.addListener(() => {
  if (taskbarTabsState.size > 0) pushTaskbarStateToCompanion();
});
api.windows?.onFocusChanged?.addListener((windowId) => {
  lastBrowserWindowFocusId = windowId;
  if (taskbarTabsState.size > 0) pushTaskbarStateToCompanion();
});
api.tabs?.onRemoved?.addListener((tabId) => {
  if (taskbarTabsState.has(tabId)) {
    taskbarTabsState.delete(tabId);
    pushTaskbarStateToCompanion();
  }
});

async function connectCompanion() {
  if (companionPort) return true;
  if (!api.runtime.connectNative) {
    companionLastError = "Permission not granted.";
    return false;
  }

  try {
    const settings = await getSettings();
    companionPort = api.runtime.connectNative(COMPANION_HOST);
    companionConnected = true;
    companionLastError = "";

    companionPort.onMessage.addListener((msg) => {
      if (!msg) return;
      if (msg.action) {
        dispatchHotkeyDeduped(msg.action);
      } else if (msg.type === "taskbar-command") {
        handleTaskbarCompanionCommand(msg);
      } else if (msg.type === "status") {
        companionConnected = true;
        broadcastSettingsToMediaTabs();
      } else if (msg.type === "discord-status") {
        discordRpcStatus = {
          ...discordRpcStatus,
          connected: Boolean(msg.connected),
          showing: Boolean(msg.showing),
          needsAppId: Boolean(msg.needsAppId),
          platform: msg.platform || discordRpcStatus.platform,
          title: msg.showing ? (msg.title || discordRpcStatus.title) : "",
          artist: msg.showing ? (msg.artist || discordRpcStatus.artist) : "",
          filteredReason: msg.showing ? "" : discordRpcStatus.filteredReason,
          pausedForGame: msg.pausedForGame || "",
          error: msg.error || ""
        };
      }
    });

    companionPort.onDisconnect.addListener(() => {
      const err = api.runtime.lastError?.message || "Companion not installed or closed";
      companionPort = null;
      companionConnected = false;
      companionLastError = err;
      discordRpcStatus = {
        ...discordRpcStatus,
        connected: false,
        showing: false,
        error: err
      };
      broadcastSettingsToMediaTabs();
    });

    companionPort.postMessage(buildCompanionConfigMessage(settings));
    return true;
  } catch (err) {
    companionPort = null;
    companionConnected = false;
    companionLastError = err?.message || "Could not connect to Windows companion.";
    return false;
  }
}

function disconnectCompanion() {
  if (companionPort) {
    try {
      companionPort.postMessage({ type: "discord-clear" });
      companionPort.postMessage({ type: "taskbar-clear" });
    } catch (_) {}
    try {
      companionPort.disconnect();
    } catch (_) {}
  }
  companionPort = null;
  companionConnected = false;
  discordActiveTabId = null;
  discordLastPayloadSig = "";
  discordRpcStatus = {
    connected: false,
    showing: false,
    needsAppId: false,
    platform: "",
    title: "",
    artist: "",
    filteredReason: "",
    error: ""
  };
}

// ---------------------------------------------------------------------------
// Strict Music-Only Classifier + Multi-Source YouTube & Catalog Metadata Engine
// ---------------------------------------------------------------------------
const NON_MUSIC_CATEGORIES = new Set([
  "gaming",
  "news & politics",
  "science & technology",
  "sports",
  "autos & vehicles",
  "howto & style",
  "education",
  "travel & events",
  "pets & animals",
  "nonprofits & activism",
  "comedy"
]);

const STRONG_MUSIC_TITLE_RE =
  /\b(official\s+(music\s+)?video|official\s+audio|official\s+lyric|lyric\s+video|lyrics|audio\s+only|music\s+video|visualizer|visualiser|sped\s*up|slowed\s*(\+|&|and)?\s*reverb|nightcore|daycore|type\s+beat|instrumental|acoustic\s+version|orchestral\s+(version|cover|arrangement|remix)|epic\s+orchestral|piano\s+cover|guitar\s+cover|violin\s+cover|remix|mashup|soundtrack|ost\b|opening\s+\d|ending\s+\d|full\s+album|prod\.\s*by|feat\.|ft\.|lo-?fi\s+(hip\s*hop|beats|chill|music)|m\/v\b)\b/i;

const HARD_NON_MUSIC_TITLE_RE =
  /\b(podcast|interview|reaction|reacts?\s+to|reacting\s+to|review|unboxing|tutorial|how\s+to|gameplay|walkthrough|playthrough|let'?s\s+play|highlights|montage|clips?\b|best\s+moments|funny\s+moments|stream\s+vod|full\s+match|ranked\s+match|tier\s+list|ranking\s+every|top\s+\d+\b|explained|breakdown|analysis|commentary|video\s+essay|lore\b|iceberg|documentary|vlog|q&a|patch\s+notes|devlog|speedrun|behind\s+the\s+scenes|making\s+of|livestream|live\s+stream|drama|podcast\s+clip)\b/i;

const CONTEXTUAL_EPISODE_RE =
  /\b(full\s+episode|ep\.\s*\d+|episode\s+\d+|official\s+trailer|teaser\s+trailer|\btrailer\b|\bteaser\b)\b/i;

function extractWatchNextStructuredMeta(data) {
  const out = {
    channelName: "",
    hasArtistBadge: false,
    description: "",
    hasMusicAttributionCard: false,
    attributedSong: "",
    attributedArtist: "",
    attributedAlbum: "",
    attributedCardCount: 0
  };
  if (!data || typeof data !== "object") return out;

  // 1. Channel name, Official Artist Channel badge & full description from twoColumnWatchNextResults
  const results = data?.contents?.twoColumnWatchNextResults?.results?.results?.contents;
  if (Array.isArray(results)) {
    for (const item of results) {
      const sec = item?.videoSecondaryInfoRenderer;
      if (!sec) continue;
      const owner = sec.owner?.videoOwnerRenderer;
      if (owner) {
        const ch = String(
          owner.title?.simpleText ||
          owner.title?.runs?.map((r) => r?.text || "").join("") ||
          ""
        ).trim();
        if (ch) out.channelName = ch;

        const badges = owner.badges;
        if (Array.isArray(badges)) {
          for (const b of badges) {
            const mbr = b?.metadataBadgeRenderer;
            const style = String(mbr?.style || "");
            const icon = String(mbr?.icon?.iconType || "");
            const tip = String(mbr?.tooltip || mbr?.accessibilityData?.label || "").toLowerCase();
            if (
              style === "BADGE_STYLE_TYPE_VERIFIED_ARTIST" ||
              icon === "OFFICIAL_ARTIST_BADGE" ||
              icon === "MUSIC_NOTE" ||
              tip.includes("official artist channel")
            ) {
              out.hasArtistBadge = true;
              break;
            }
          }
        }
      }

      const fullDesc = String(
        sec.attributedDescription?.content ||
        sec.description?.runs?.map((r) => r?.text || "").join("") ||
        ""
      ).trim();
      if (fullDesc) out.description = fullDesc.slice(0, 3500);
    }
  }

  // 2. Authoritative YouTube Content ID "Music" card from engagementPanels -> structuredDescriptionContentRenderer
  const panels = data?.engagementPanels;
  if (Array.isArray(panels)) {
    const cardsFound = [];
    for (const panel of panels) {
      const items =
        panel?.engagementPanelSectionListRenderer?.content?.structuredDescriptionContentRenderer?.items;
      if (!Array.isArray(items)) continue;

      for (const item of items) {
        if (!out.description && item?.expandableVideoDescriptionBodyRenderer?.attributedDescriptionBodyText?.content) {
          out.description = String(item.expandableVideoDescriptionBodyRenderer.attributedDescriptionBodyText.content).slice(0, 3500);
        }

        const hcl = item?.horizontalCardListRenderer;
        if (hcl && Array.isArray(hcl.cards)) {
          const headerTitle = String(
            hcl.header?.richListHeaderRenderer?.title?.simpleText ||
            hcl.header?.richListHeaderRenderer?.title?.runs?.map((r) => r?.text || "").join("") ||
            ""
          ).toLowerCase();
          if (!headerTitle || headerTitle.includes("music")) {
            for (const c of hcl.cards) {
              const vm = c?.videoAttributeViewModel;
              if (!vm || typeof vm !== "object") continue;
              const vmTitle = typeof vm.title === "string" ? vm.title.trim() : String(vm.title?.content || "").trim();
              const vmSub = typeof vm.subtitle === "string" ? vm.subtitle.trim() : String(vm.subtitle?.content || "").trim();
              const vmAlbum = typeof vm.secondarySubtitle === "string"
                ? vm.secondarySubtitle.trim()
                : String(vm.secondarySubtitle?.content || "").trim();
              const vmType = String(vm.imageStyle || vm.orientation || "").toLowerCase();
              if (vmTitle && vmSub && !vmType.includes("podcast")) {
                cardsFound.push({ song: vmTitle, artist: vmSub, album: vmAlbum });
              }
            }
          }
        }

        const msr = item?.videoDescriptionMusicSectionRenderer;
        if (msr && Array.isArray(msr.carouselLockups)) {
          for (const lk of msr.carouselLockups) {
            const rows = lk?.carouselLockupRenderer?.infoRows;
            if (!Array.isArray(rows)) continue;
            let song = "";
            let artist = "";
            let album = "";
            for (const r of rows) {
              const ir = r?.infoRowRenderer;
              if (!ir) continue;
              const label = String(ir.title?.simpleText || ir.title?.runs?.map((x) => x?.text || "").join("") || "").toLowerCase();
              const val = String(
                ir.defaultMetadata?.simpleText ||
                ir.defaultMetadata?.runs?.map((x) => x?.text || "").join("") ||
                ir.expandedMetadata?.simpleText ||
                ir.expandedMetadata?.runs?.map((x) => x?.text || "").join("") ||
                ""
              ).trim();
              if (!val) continue;
              if (label.includes("song")) song = val;
              else if (label.includes("artist")) artist = val;
              else if (label.includes("album")) album = val;
            }
            if (song && artist) cardsFound.push({ song, artist, album });
          }
        }
      }
    }

    if (cardsFound.length > 0) {
      out.hasMusicAttributionCard = true;
      out.attributedSong = cardsFound[0].song;
      out.attributedArtist = cardsFound[0].artist;
      out.attributedAlbum = cardsFound[0].album || "";
      out.attributedCardCount = cardsFound.length;
    }
  }

  return out;
}

async function fetchYouTubeWatchNextMeta(videoId) {
  if (!videoId || !VIDEO_ID_RE.test(videoId)) return null;
  const cached = ytWatchNextCache.get(videoId);
  if (cached && Date.now() - cached.ts < 6 * 60 * 60 * 1000) {
    return cached.meta;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch("https://www.youtube.com/youtubei/v1/next?prettyPrint=false", {
      method: "POST",
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
        "X-YouTube-Client-Name": "1",
        "X-YouTube-Client-Version": "2.20261201.00.00"
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: "WEB",
            clientVersion: "2.20261201.00.00",
            hl: "en",
            gl: "US"
          }
        },
        videoId
      }),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!res.ok) return null;
    const data = await res.json();
    const meta = extractWatchNextStructuredMeta(data);
    if (ytWatchNextCache.size > 250) {
      const oldestKey = ytWatchNextCache.keys().next().value;
      ytWatchNextCache.delete(oldestKey);
    }
    ytWatchNextCache.set(videoId, { meta, ts: Date.now() });
    return meta;
  } catch (_) {
    return null;
  }
}

async function checkYouTubeMusicDatabase(videoId) {
  if (!videoId || !VIDEO_ID_RE.test(videoId)) return null;
  const cached = ytmDbMusicCache.get(videoId);
  if (cached && Date.now() - cached.ts < 6 * 60 * 60 * 1000) {
    return cached;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch("https://music.youtube.com/youtubei/v1/player?prettyPrint=false", {
      method: "POST",
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
        "X-YouTube-Client-Name": "67",
        "X-YouTube-Client-Version": "1.20261201.01.00"
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: "WEB_REMIX",
            clientVersion: "1.20261201.01.00"
          }
        },
        videoId
      }),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!res.ok) return null;
    const data = await res.json();
    const status = data?.playabilityStatus?.status || "";
    const vd = data?.videoDetails || {};
    const cat = String(data?.microformat?.playerMicroformatRenderer?.category || "").toLowerCase();
    const mvt = String(vd.musicVideoType || "");
    const author = String(vd.author || "").trim();
    const title = String(vd.title || "").trim();

    const isMusic = Boolean(
      status === "OK" &&
      (mvt.startsWith("MUSIC_VIDEO_TYPE_") || cat === "music" || /\s*-\s*Topic$/i.test(author))
    );

    const entry = {
      isMusic,
      ytmTitle: title,
      ytmAuthor: author.replace(/\s*-\s*Topic$/i, "").trim(),
      ytmRawAuthor: author,
      ytmMusicVideoType: mvt,
      ts: Date.now()
    };

    if (ytmDbMusicCache.size > 250) {
      const oldestKey = ytmDbMusicCache.keys().next().value;
      ytmDbMusicCache.delete(oldestKey);
    }
    ytmDbMusicCache.set(videoId, entry);
    return entry;
  } catch (_) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Anonymous YouTube Music Songs Catalog Search (Songs-only filter, direct path)
// ---------------------------------------------------------------------------
function extractYtmRunsArtistAlbum(runs) {
  if (!Array.isArray(runs) || !runs.length) return { artist: "", album: "" };
  const artistNames = [];
  let album = "";

  for (const run of runs) {
    const txt = String(run?.text || "").trim();
    if (!txt || txt === "•" || txt === "·" || txt === "," || txt === "&") continue;
    const pageType =
      run?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs
        ?.browseEndpointContextMusicConfig?.pageType || "";
    if (pageType === "MUSIC_PAGE_TYPE_ARTIST" || pageType === "MUSIC_PAGE_TYPE_USER_CHANNEL") {
      if (!artistNames.includes(txt)) artistNames.push(txt);
    } else if (pageType === "MUSIC_PAGE_TYPE_ALBUM") {
      if (!album) album = txt;
    }
  }

  if (!artistNames.length) {
    const joined = runs.map((r) => String(r?.text || "")).join("");
    const segs = joined.split(/\s*[•·]\s*/).map((s) => s.trim()).filter(Boolean);
    const cleanedSegs = segs.filter(
      (s) =>
        !/^(?:song|video|single|album|ep|podcast|episode)$/i.test(s) &&
        !/^\d+:\d{2}(?::\d{2})?$/.test(s) &&
        !/^\d{4}$/.test(s) &&
        !/\b(?:plays?|views?|subscribers?|monthly\s+audience)\b/i.test(s)
    );
    if (cleanedSegs.length >= 1) {
      artistNames.push(cleanedSegs[0]);
      if (!album && cleanedSegs.length >= 2) album = cleanedSegs[1];
    }
  }

  return {
    artist: deduplicateArtistList(artistNames.join(", ")),
    album
  };
}

function parseYtmSearchSongs(data) {
  const results = [];
  if (!data || typeof data !== "object") return results;

  const tabs = data?.contents?.tabbedSearchResultsRenderer?.tabs;
  if (Array.isArray(tabs)) {
    for (const tab of tabs) {
      const sections = tab?.tabRenderer?.content?.sectionListRenderer?.contents;
      if (!Array.isArray(sections)) continue;
      for (const sec of sections) {
        const shelf = sec?.musicShelfRenderer;
        if (!shelf || !Array.isArray(shelf.contents)) continue;
        const headerTxt = Array.isArray(shelf.title?.runs)
          ? shelf.title.runs.map((r) => r?.text || "").join("").trim().toLowerCase()
          : "";
        const isSongsShelf = !headerTxt || headerTxt === "songs" || headerTxt.includes("song");
        if (!isSongsShelf) continue;

        for (const item of shelf.contents.slice(0, 8)) {
          const row = item?.musicResponsiveListItemRenderer;
          if (!row || !Array.isArray(row.flexColumns) || row.flexColumns.length < 2) continue;
          const col0Runs = row.flexColumns[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
          const col1Runs = row.flexColumns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
          const rowTitle = Array.isArray(col0Runs) ? col0Runs.map((r) => r?.text || "").join("").trim() : "";
          if (!rowTitle) continue;
          const { artist, album } = extractYtmRunsArtistAlbum(col1Runs);
          if (artist) {
            results.push({ title: rowTitle, artist, album, isSongResult: true });
          }
        }
      }
    }
  }

  return results.slice(0, 10);
}

async function searchYouTubeMusicCatalog(rawQuery) {
  const query = String(rawQuery || "").replace(/\s+/g, " ").trim().slice(0, 100);
  const cacheKey = normCompare(query);
  if (!cacheKey || cacheKey.length < 3) return [];

  const cached = ytmSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 6 * 60 * 60 * 1000) {
    return cached.results;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch("https://music.youtube.com/youtubei/v1/search?prettyPrint=false", {
      method: "POST",
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
        "X-YouTube-Client-Name": "67",
        "X-YouTube-Client-Version": "1.20261201.01.00"
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: "WEB_REMIX",
            clientVersion: "1.20261201.01.00",
            hl: "en",
            gl: "US"
          }
        },
        query,
        // Official YT Music "Songs" filter param (returns tiny, direct Song-only shelves!)
        params: "EgWKAQIIAWoMEAMQBBAJEAoQBRAV"
      }),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!res.ok) return [];
    const data = await res.json();
    const results = parseYtmSearchSongs(data);

    if (ytmSearchCache.size > 250) {
      const oldestKey = ytmSearchCache.keys().next().value;
      ytmSearchCache.delete(oldestKey);
    }
    ytmSearchCache.set(cacheKey, { results, ts: Date.now() });
    return results;
  } catch (_) {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Smart Multi-Signal Artist & Song Resolver
// ---------------------------------------------------------------------------
const GENERIC_UPLOADER_EXACT = new Set([
  "7clouds", "7th heaven", "trap nation", "bass nation", "chill nation", "house nation",
  "rap nation", "r&b nation", "indie nation", "proximity", "ncs",
  "nocopyrightsounds", "mrsuicidesheep", "cloudkid", "nightblue music",
  "lofi girl", "chilledcow", "vibe music", "syrebralvibes", "unique vibes",
  "majestic casual", "monstercat", "monstercat uncaged", "monstercat instinct",
  "spinnin' records", "spinnin records", "lyrical lemonade", "worldstarhiphop",
  "colors", "a colors show", "genius", "vevo", "vevo dscvr", "npr music",
  "bbc radio 1", "triple j", "xkitomusic", "polar records", "wave music",
  "koala kontrol", "suicidesheep", "selected.", "the vibe guide", "cloudx music",
  "crunchyroll", "aniplex usa", "toho animation", "funimation", "viz media",
  "kadokawaanime", "square enix music", "nintendo", "playstation",
  // Major record labels & lyric/curator channels
  "88rising", "milan music", "milan records", "watertower music", "sony classical",
  "lakeshore records", "back lot music", "hollywood records", "marvelmusicvevo",
  "disney music", "atlantic records", "republic records", "interscope records",
  "warner records", "sony music", "universal music", "fueled by ramen",
  "epitaph records", "rise records", "nuclear blast", "napalm records",
  "sumerian records", "hopeless records", "fearless records", "roadrunner records",
  "empire", "dreamville", "ovo sound", "top dawg entertainment", "cactus jack",
  "elevator", "trash", "astari", "dopelyrics", "cakes & eclairs", "shadow music",
  "latinhype", "taj tracks", "pillow", "aesthetic music", "ultra records",
  "ultra music", "armada music", "revealed music", "stmpd rcrds", "owsla"
]);

const GENERIC_UPLOADER_SUBSTR_RE =
  /\b(lyrics?|slowed|reverb|sped\s*up|nightcore|daycore|unreleased|leaks?|vault|archive|soundtracks?|ost\b|amv|edits?|vibes?|beats?|radio|compilations?|playlists?|mixes|reuploads?|8d\s*audio|bass\s*boost|music\s*videos?|audio\s*only|trending\s*tracks|records|entertainment|tv\b|media|network|channel|hd\b|4k\b|gaming|clips)\b/i;

const EDIT_GENRE_PREFIX_RE =
  /^(?:nightcore|daycore|slowed(?:\s*(?:\+|&|and)\s*reverb)?|sped\s*up|speed\s*up|8d\s*audio|bass\s*boost(?:ed)?|instrumental|karaoke|lofi|lo-?fi|remix|mashup|amv|cover|acoustic|unplugged|epic\s+orchestral|orchestral)$/i;

const INVALID_ARTIST_EXACT_RE =
  /^(official(\s+music)?\s+video|official\s+audio|official\s+lyric(\s+video)?|official\s+visualizer|music\s+video|lyric\s+video|lyrics?|audio(\s+only)?|visualizer|visualiser|mv|m\/v|hd|hq|4k|full\s+song|full\s+audio|full\s+album|slowed(\s*\+\s*reverb)?|sped\s*up|nightcore|daycore|remix|instrumental|acoustic|live|cover|karaoke|ost|soundtrack|opening|ending|theme|youtube|youtube\s+music|music|playlist|mix|bonus\s+track|explicit|clean|\d+\s*(hour|hr|min|minute)s?|\d{4}|part\s*\d+|pt\.?\s*\d+|ep\.?\s*\d+|episode\s*\d+|track\s*\d+|#\d+)$/i;

const FRANCHISE_OST_RE =
  /\b(ost|original\s+(?:motion\s+picture\s+)?soundtrack|soundtrack|bande\s+originale|opening\s*\d*|ending\s*\d*|op\s*\d+|ed\s*\d+|season\s*\d+|anime\s+theme|boss\s+theme|main\s+theme|battle\s+theme|fight\s+theme|character\s+theme)\b/i;

const BRACKET_NOISE_CONTENT_RE =
  /\b(official(\s+music|\s+lyric|\s+audio|\s+video|\s+visualizer|\s+hd|\s+4k|\s+m\/v)?|music\s+video|lyric\s+video|lyrics?|audio(\s+only)?|visualizer|visualiser|m\/v|mv|hd|hq|4k|uhd|remaster(ed)?|explicit|clean(\s+version)?|sped\s*up|slowed|reverb|nightcore|daycore|8d\s*audio|bass\s*boost(ed)?|full\s+(song|audio|ver|version)|color\s+coded|prod\.?\s*by|dir\.?\s*by|directed\s+by|bonus\s+track|with\s+lyrics|sub\s+espa[nñ]ol|eng\s+sub|rom\/eng|han\/rom|kan\/rom|tiktok|live(\s+at|\s+from|\s+session|\s+performance)?|acoustic(\s+version)?|unplugged|instrumental|karaoke|radio\s+edit|extended(\s+mix)?|original\s+mix|clip\s+officiel|video\s+oficial|v[ií]deo\s+oficial|ncs\s+release|orchestral\s+(version|cover|arrangement)|epic\s+orchestral|cover)\b/i;

const OFFICIAL_OR_VERSION_TAG_RE =
  /\b(official(\s+music|\s+audio|\s+video|\s+visualizer|\s+lyric|\s+m\/v)?|music\s+video|lyric\s+video|lyrics?|visualizer|visualiser|remix|bootleg|vip|edit|acoustic|live|unplugged|instrumental|demo|remaster(ed)?|prod\.?\s*by|feat\.?|ft\.?|featuring|ncs\s+release|slowed|reverb|sped\s*up|nightcore|daycore|orchestral|cover)\b/i;

const FEAT_RE = /\b(?:feat\.?|ft\.?|featuring)\s+[^)\]\-|]+/i;

const ARTIST_PREFIX_RE =
  /^(?:lil|yung|dj|mc|a\$ap|asap|playboi|snoop|trippie|ski\s+mask|2pac|xxxtentacion|6lack)\b/i;

const SONG_MARKER_RE =
  /\b(pt\.?\s*\d+|part\s*\d+|intro|outro|interlude|freestyle|ballad|lullaby|symphony|sonata|concerto|overture|medley|version|remix|acoustic|unplugged|instrumental|demo|edit|mix|reprise|skit|cypher|session|vol\.?\s*\d+)\b/i;

const SONG_CLAUSE_START_RE =
  /^(?:i\s+(?:am|was|will|can|can't|cant|don't|dont|won't|wont|need|want|love|hate|miss|feel|wish|know|think|wonder|still|never|always|just|got|had|keep|see|hear)|i'm\s|i'll\s|i've\s|i'd\s|don't\s|dont\s|can't\s|cant\s|won't\s|wont\s|let\s+me\s|never\s+gonna\s|all\s+i\s|when\s+i\s|if\s+(?:i|you|we|they|looks|only|this|it)\s|take\s+me\s|give\s+me\s|tell\s+me\s|show\s+me\s|save\s+me\s|hold\s+me\s|leave\s+me\s|why\s+do\s|how\s+to\s|what\s+if\s|we\s+are\s|you\s+are\s|you're\s|she's\s|he's\s|it's\s|that's\s)/i;

const NON_ARTIST_BY_TAIL_RE =
  /^(?:myself|yourself|himself|herself|ourselves|themselves|me|you|us|them|him|her|my\s+side|your\s+side|the\s+way|the\s+sea|the\s+river|the\s+door|the\s+window|the\s+fire|the\s+light|the\s+moon|the\s+ocean|the\s+time|the\s+end|heart|night|day|chance|design|mistake|now|then|far|all\s+means|one|two|side)$/i;

function normCompare(str) {
  return String(str || "")
    .normalize("NFKC")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function normCompact(str) {
  return normCompare(str).replace(/\s+/g, "");
}

function cleanChannelName(rawChannel) {
  return String(rawChannel || "")
    .replace(/\s*-\s*Topic$/i, "")
    .replace(/VEVO$/i, "")
    .replace(/\s+Official$/i, "")
    .replace(/\s+Music$/i, "")
    .trim();
}

function cleanProCreditTags(rawArtist) {
  return String(rawArtist || "")
    .replace(/\s*,\s*(?:BMI|ASCAP|SESAC|PRS|GEMA|SACEM|JASRAC)\b/gi, "")
    .trim();
}

function isGenericUploaderChannel(rawChannel) {
  const raw = String(rawChannel || "").trim();
  if (!raw) return true;
  if (/\s*-\s*Topic$/i.test(raw)) return false;
  const low = raw.toLowerCase();
  if (GENERIC_UPLOADER_EXACT.has(low)) return true;
  if (GENERIC_UPLOADER_SUBSTR_RE.test(raw)) return true;
  return false;
}

function namesCrossMatch(a, b) {
  const na = normCompare(a);
  const nb = normCompare(b);
  if (!na || !nb || na.length < 2 || nb.length < 2) return false;
  if (na === nb) return true;

  const ca = normCompact(a);
  const cb = normCompact(b);
  if (ca === cb) return true;
  if (ca.length >= 4 && cb.length >= 4 && (ca.includes(cb) || cb.includes(ca))) {
    const ratio = Math.min(ca.length, cb.length) / Math.max(ca.length, cb.length);
    if (ratio >= 0.55) return true;
  }

  const splitParts = (s) =>
    String(s)
      .split(/\s*(?:,|·|;|•|\s\/\s|&|\bx\b|×|\bfeat\.?\b|\bft\.?\b|\band\b)\s*/i)
      .map(normCompact)
      .filter((x) => x.length >= 2);
  const partsA = splitParts(a);
  const partsB = splitParts(b);
  for (const pa of partsA) {
    for (const pb of partsB) {
      if (pa === pb) return true;
    }
  }
  return false;
}

function isInvalidArtistCandidate(s) {
  const clean = String(s || "").trim();
  if (!clean || clean.length < 2 || clean.length > 64) return true;
  if (INVALID_ARTIST_EXACT_RE.test(clean)) return true;
  if (EDIT_GENRE_PREFIX_RE.test(clean)) return true;
  if (FRANCHISE_OST_RE.test(clean)) return true;
  if (/[?!]$/.test(clean)) return true;
  if (/^(?:how\s+to|why\s+|what\s+if|when\s+you|best\s+of|top\s+\d+|playlist\b)/i.test(clean)) return true;
  if (/https?:\/\//i.test(clean) || /^@/.test(clean)) return true;
  const wordCount = clean.split(/\s+/).length;
  const hasMultiArtistSep = /,|&|·|;|•|\bx\b|×/i.test(clean);
  if (wordCount > (hasMultiArtistSep ? 10 : 6)) return true;
  return false;
}

function cleanOstFranchiseLabel(rawOst) {
  let s = String(rawOst || "").trim();
  s = s.replace(/\s*[\(\[\{【<][^\)\]\}】>]+[\)\]\}】>]\s*/g, " ");
  // Trim episode/track qualifiers like "Bleach TYBW Episode 4 OST" -> "Bleach TYBW OST"
  s = s.replace(/\b(?:episode|ep\.?)\s*\d+\s*/gi, "");
  s = s.replace(/\s+/g, " ").replace(/^[-–—:|•·「『]+\s*|\s*[-–—:|•·」』]+$/g, "").trim();
  return s.slice(0, 64);
}

function stripNoiseFromSegment(seg) {
  let s = String(seg || "").trim();
  let hadAnyNoise = false;
  let hadOfficialOrVersion = false;
  let hadSoundtrackTag = false;
  let hadFeat = false;
  let wasQuoted = false;
  let extractedOstLabel = "";

  const quoteWrap = s.match(/^["\u201c\u201d'「『](.+)["\u201c\u201d'」』]$/);
  if (quoteWrap && quoteWrap[1].trim().length >= 2) {
    wasQuoted = true;
    s = quoteWrap[1].trim();
  }

  // Handle (), [], {}, 【】, <...>, and 「...OST」 / 『...OST』
  const bracketRe = /\s*(?:[\(\[\{【]([^\)\]\}】]+)[\)\]\}】]|<([^>]+)>|[「『]([^」』]+)[」』])\s*/g;
  s = s.replace(bracketRe, (full, p1, p2, p3) => {
    const trimmedInner = String(p1 || p2 || p3 || "").trim();
    if (!trimmedInner) return full;
    if (FEAT_RE.test(trimmedInner)) {
      hadFeat = true;
      hadOfficialOrVersion = true;
      return " ";
    }
    if (FRANCHISE_OST_RE.test(trimmedInner)) {
      hadSoundtrackTag = true;
      hadAnyNoise = true;
      if (!extractedOstLabel && /\b(?:ost|soundtrack|bande\s+originale)\b/i.test(trimmedInner)) {
        extractedOstLabel = cleanOstFranchiseLabel(trimmedInner.replace(/^from\s+/i, "").replace(/^["']|["']$/g, ""));
      }
      return " ";
    }
    if (BRACKET_NOISE_CONTENT_RE.test(trimmedInner)) {
      hadAnyNoise = true;
      if (OFFICIAL_OR_VERSION_TAG_RE.test(trimmedInner)) {
        hadOfficialOrVersion = true;
      }
      return " ";
    }
    return full;
  });

  if (FEAT_RE.test(s)) {
    hadFeat = true;
    hadOfficialOrVersion = true;
  }

  const trailingCreditRe = /\s*(?:[,|•·\-–—]\s*)?\b(?:directed\s+by|dir\.?\s*by|prod\.?\s*by|produced\s+by|shot\s+by|filmed\s+by|edited\s+by|visuals?\s+by|video\s+by|mixed\s+by|mastered\s+by)\s+.+$/i;
  if (trailingCreditRe.test(s)) {
    const stripped = s.replace(trailingCreditRe, "").trim();
    if (stripped.length >= 2) {
      hadAnyNoise = true;
      hadOfficialOrVersion = true;
      s = stripped;
    }
  }

  const trailingRe = /\s*(?:official\s+(?:music\s+|lyric\s+)?(?:video|audio|visualizer)|music\s+video|lyric\s+video|lyrics|audio\s+only|epic\s+orchestral\s+cover|orchestral\s+cover|piano\s+cover|guitar\s+cover|m\/v|mv|hd|4k)\s*$/i;
  while (trailingRe.test(s)) {
    const m = s.match(trailingRe);
    if (m) {
      hadAnyNoise = true;
      if (OFFICIAL_OR_VERSION_TAG_RE.test(m[0])) hadOfficialOrVersion = true;
    }
    s = s.replace(trailingRe, "").trim();
  }

  const quoteWrap2 = s.match(/^["\u201c\u201d'「『](.+)["\u201c\u201d'」』]$/);
  if (quoteWrap2 && quoteWrap2[1].trim().length >= 2) {
    wasQuoted = true;
    s = quoteWrap2[1].trim();
  }

  s = s.replace(/\s+/g, " ").replace(/^[-–—:|•·]+\s*|\s*[-–—:|•·]+$/g, "").trim();
  return { text: s, hadAnyNoise, hadOfficialOrVersion, hadSoundtrackTag, hadFeat, wasQuoted, extractedOstLabel };
}

function deduplicateArtistList(rawArtistStr) {
  const s = cleanProCreditTags(rawArtistStr);
  if (!s) return "";

  const parts = s
    .split(/\s*(?:,|·|;|•|\s\/\s)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length <= 1) return s;

  const unique = [];
  for (const part of parts) {
    const pNorm = normCompare(part);
    const pCompact = normCompact(part);
    if (!pNorm) continue;
    const isDup = unique.some((existing) => {
      const eNorm = normCompare(existing);
      const eCompact = normCompact(existing);
      return eNorm === pNorm || (Boolean(eCompact && pCompact) && eCompact === pCompact);
    });
    if (!isDup) {
      unique.push(part);
    }
  }

  return unique.length > 0 ? unique.join(", ") : s;
}

function extractDescriptionArtistHints(descSnippet, cleanedChannel = "") {
  const text = String(descSnippet || "");
  const out = {
    descArtist: "",
    descSong: "",
    descOst: "",
    descCoverArtist: "",
    descQuotedSongs: [],
    descHashtags: [],
    descLinkSlugs: [],
    descStandaloneNames: [],
    isAutoTopicDesc: false
  };
  if (!text) return out;

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // Extract hashtags (#Kesha, #YutakaYamada, #JuiceNewton, #VinlandSagaOST)
  const hashMatches = text.match(/#[\p{L}\p{N}_]{2,40}/gu) || [];
  for (const hm of hashMatches.slice(0, 20)) {
    out.descHashtags.push(hm.slice(1));
  }

  // Extract smart-link artist subdomains/paths (e.g. https://joji.lnk.to/... -> "joji")
  const lnkMatches = text.match(/https?:\/\/([a-z0-9-]{2,32})\.(?:lnk\.to|ffm\.to|bfan\.link|fanlink\.to)/gi) || [];
  for (const lm of lnkMatches) {
    const sub = lm.match(/https?:\/\/([a-z0-9-]{2,32})\./i)?.[1];
    if (sub && sub !== "www" && sub !== "smarturl") out.descLinkSlugs.push(sub);
  }

  // Extract quoted songs in streaming lines (e.g. Stream "SLOW DANCING IN THE DARK")
  const streamQuoteMatches = text.match(/(?:stream|listen\s+to|download|buy|watch)\s+["'\u201c]([^"'\u201d\n]{2,70})["'\u201d]/gi) || [];
  for (const sqm of streamQuoteMatches) {
    const inner = sqm.match(/["'\u201c]([^"'\u201d\n]{2,70})["'\u201d]/)?.[1]?.trim();
    if (inner) out.descQuotedSongs.push(inner);
  }

  // 1. Auto-generated YouTube Topic format:
  //    Line 0: "Provided to YouTube by ..."
  //    Line 1: "Song Title · Artist 1 · Artist 2"
  if (lines.length >= 2 && /^Provided to YouTube by\b/i.test(lines[0]) && lines[1].includes("·")) {
    const parts = lines[1].split("·").map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      out.isAutoTopicDesc = true;
      out.descSong = parts[0];
      const tailCredits = parts.slice(1);
      // If the channel name (e.g. "Night Lovell") matches the first credit and the remaining
      // credits are songwriter/legal names (e.g. "Shermar Paul"), show the clean artist name!
      if (cleanedChannel && tailCredits.length >= 2 && namesCrossMatch(tailCredits[0], cleanedChannel)) {
        out.descArtist = deduplicateArtistList(tailCredits[0]);
      } else {
        out.descArtist = deduplicateArtistList(tailCredits.join(", "));
      }
      return out;
    }
  }

  for (let idx = 0; idx < Math.min(lines.length, 45); idx++) {
    const rawLine = lines[idx];
    // Strip leading bullets, checkmarks, emojis & list markers (•, -, *, ✓, 🎧, 🎵, ▶, etc.)
    const line = rawLine.replace(/^(?:[•·\-*✓✔☑▪▸►▶🎵🎶🎧🔥✨🌟💬©℗]+|\p{Extended_Pictographic})+\s*/gu, "").trim();
    if (!line) continue;

    // Detect standalone short name right before social links (e.g. "Joji" above instagram/twitter/facebook)
    if (
      idx + 1 < lines.length &&
      line.length >= 2 &&
      line.length <= 36 &&
      line.split(/\s+/).length <= 4 &&
      !/[:\/]/.test(line) &&
      /(?:instagram|twitter|x\.com|facebook|tiktok|spotify|soundcloud|apple\.com|youtu\.be|lnk\.to|\/[a-z0-9_.-]{3,})/i.test(lines[idx + 1])
    ) {
      out.descStandaloneNames.push(line);
    }

    if (/https?:\/\//i.test(line)) continue;

    // Soundtrack / franchise line: "From the soundtrack of: BLEACH: Thousand-Year Blood War..."
    const ostM = line.match(/^(?:from\s+the\s+soundtrack\s+of|soundtrack|anime|series|game|movie|film)\s*[:\-–—]\s*(.+)$/i);
    if (ostM && !out.descOst) {
      const val = ostM[1].replace(/\s*[\(\[].*$/, "").trim();
      if (val && val.length <= 64) {
        out.descOst = /\b(?:ost|soundtrack)\b/i.test(val) ? val : `${val} OST`;
      }
    }

    // Cover performer line: "Cover Arranged & Produced by Hurakion"
    const covM = line.match(/^cover\s+(?:arranged|produced|performed|by)(?:\s*(?:&|and)\s*(?:arranged|produced|performed))*\s*(?:by)?\s*[:\-–—]?\s*(.+)$/i);
    if (covM && !out.descCoverArtist) {
      const val = covM[1].replace(/\s*[\(\[].*$/, "").trim();
      if (val && !isInvalidArtistCandidate(val)) {
        out.descCoverArtist = deduplicateArtistList(val);
      }
    }

    // Explicit credit lines: "Composer: Yutaka Yamada", "Original Composition: Shirō Sagisu", "Artist: ..."
    const am = line.match(
      /^(?:original\s+(?:artist|composer|composition)|artist|artists|performed\s+by|singer|band|musician|composer|composed\s+by|music\s+by|music|vocalist|vocals)\s*[:\-–—]\s*(.+)$/i
    );
    if (am && !out.descArtist) {
      const val = am[1].replace(/\s*[\(\[].*$/, "").trim();
      if (val && val.length <= 64 && !isInvalidArtistCandidate(val)) {
        out.descArtist = deduplicateArtistList(val);
      }
    }

    const sm = line.match(/^(?:original\s+song|song|track|title|track\s+name|song\s+name)\s*[:\-–—]\s*(.+)$/i);
    if (sm && !out.descSong && sm[1].trim().length <= 90) {
      out.descSong = sm[1].trim();
    }

    // Top-of-description bulleted/emoji "Artist - Song" credit (e.g. "✓ Bambee - Bumble Bee", "🎧 Kesha - Die Young (Lyrics)")
    if (idx < 8 && !out.descArtist && /^[•·✓✔☑▪▸►▶🎵🎶🎧]/u.test(rawLine)) {
      const dashM = line.match(/^([^-\n]{2,44}?)\s+[-–—]\s+([^\n]{2,72})$/);
      if (dashM) {
        const candA = stripNoiseFromSegment(dashM[1]).text;
        const candS = stripNoiseFromSegment(dashM[2]).text;
        if (candA && candS && !isInvalidArtistCandidate(candA) && !EDIT_GENRE_PREFIX_RE.test(candA)) {
          out.descArtist = deduplicateArtistList(candA);
          if (!out.descSong) out.descSong = candS;
        }
      }
    }

    // Prose credit lines
    if (!out.descArtist) {
      const performedM = line.match(
        /\b(?:performed\s+by|composed\s+by|music\s+by)\s+([^.!?\n|,;()]{2,48})/i
      );
      if (performedM) {
        const val = performedM[1].trim();
        if (val && !isInvalidArtistCandidate(val)) {
          out.descArtist = deduplicateArtistList(val);
        }
      }
    }
    if (!out.descArtist) {
      const proseM = line.match(
        /\b(?:official\s+(?:music\s+)?video|official\s+audio|music\s+video|new\s+single|single|debut\s+single)\s+(?:release\s+)?(?:from|by)\s+([^.!?\n|,;()]{2,48})/i
      );
      if (proseM) {
        const val = proseM[1].trim();
        if (val && !isInvalidArtistCandidate(val)) {
          out.descArtist = deduplicateArtistList(val);
        }
      }
    }
  }
  return out;
}

function splitTitleParts(rawTitle, cleanedChannel, channelIsGeneric) {
  const workTitle = String(rawTitle || "")
    .replace(/^(?:\s*[\(\[【](?:hd|hq|4k|lyrics?|official|audio|mv|m\/v|full|new|explicit|clean)[\)\]】]\s*)+/i, "")
    .trim();

  // NOTE: Intentionally exclude bare " / " from primary separator so double-titled songs
  // like "Still Cold / Pathway Private" or "90210 / ..." are NEVER split in half!
  const sepRegex = /\s+(?:[-–—－]+|\/\/|\|)\s+/;
  let rawParts = workTitle.split(sepRegex).map((p) => p.trim()).filter(Boolean);

  if (rawParts.length < 2) {
    const asymDashRe = /(?:\s+[-–—－]+|[-–—－]+\s+)/;
    const asymParts = workTitle.split(asymDashRe).map((p) => p.trim()).filter(Boolean);
    if (asymParts.length >= 2) rawParts = asymParts;
  }

  if (rawParts.length < 2 && cleanedChannel && !channelIsGeneric && cleanedChannel.length >= 3) {
    const escChan = cleanedChannel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const zeroSpaceMatch = workTitle.match(new RegExp(`^(${escChan})\\s*[-–—－:]\\s*(.{2,})$`, "i"));
    if (zeroSpaceMatch) {
      rawParts = [zeroSpaceMatch[1].trim(), zeroSpaceMatch[2].trim()];
    }
  }

  while (
    rawParts.length > 2 &&
    (INVALID_ARTIST_EXACT_RE.test(rawParts[rawParts.length - 1]) ||
      BRACKET_NOISE_CONTENT_RE.test(rawParts[rawParts.length - 1]))
  ) {
    rawParts.pop();
  }
  while (rawParts.length > 2 && INVALID_ARTIST_EXACT_RE.test(rawParts[0]) && !EDIT_GENRE_PREFIX_RE.test(rawParts[0])) {
    rawParts.shift();
  }
  if (rawParts.length > 2) {
    rawParts = [rawParts[0], rawParts.slice(1).join(" - ")];
  }

  return { workTitle, rawParts, sepRegex };
}

function buildCatalogSearchQuery(payload) {
  const rawTitle = String(payload?.title || "").trim();
  if (!rawTitle) return "";
  const rawChannel = String(payload?.channelName || payload?.artist || "").trim();
  const cleanedChannel = cleanChannelName(rawChannel);
  const channelIsGeneric = isGenericUploaderChannel(rawChannel);
  const { workTitle, rawParts } = splitTitleParts(rawTitle, cleanedChannel, channelIsGeneric);

  if (rawParts.length === 2) {
    const lInfo = stripNoiseFromSegment(rawParts[0]);
    const rInfo = stripNoiseFromSegment(rawParts[1]);
    // If left is a genre/edit tag like "Nightcore - Sweet Little Bumblebee", search ONLY the song title!
    if (EDIT_GENRE_PREFIX_RE.test(lInfo.text)) {
      return rInfo.text;
    }
    const leftIsOst = FRANCHISE_OST_RE.test(rawParts[0]);
    const rightIsOst = FRANCHISE_OST_RE.test(rawParts[1]);
    if (leftIsOst && !rightIsOst) {
      const core = cleanOstFranchiseLabel(rawParts[0]).replace(/\b(?:ost|original\s+soundtrack|soundtrack)\b/gi, "").trim();
      return `${rInfo.text} ${core}`.trim();
    }
    if (rightIsOst && !leftIsOst) {
      const core = cleanOstFranchiseLabel(rawParts[1]).replace(/\b(?:ost|original\s+soundtrack|soundtrack)\b/gi, "").trim();
      return `${lInfo.text} ${core}`.trim();
    }
    const ostHint = (rInfo.extractedOstLabel || lInfo.extractedOstLabel || "")
      .replace(/\b(?:ost|original\s+soundtrack|soundtrack)\b/gi, "")
      .trim();
    return `${lInfo.text} ${rInfo.text} ${ostHint}`.replace(/\s+/g, " ").trim();
  }

  const fullInfo = stripNoiseFromSegment(workTitle);
  const ostHint = (fullInfo.extractedOstLabel || "")
    .replace(/\b(?:ost|original\s+soundtrack|soundtrack)\b/gi, "")
    .trim();
  return `${fullInfo.text} ${ostHint}`.replace(/\s+/g, " ").trim();
}

function matchCatalogToParts(catalogCandidates, leftText, rightText, ostContext = null, singleSongTitle = "") {
  if (!Array.isArray(catalogCandidates) || !catalogCandidates.length) return null;

  // 1. Two-sided match for "Left - Right"
  if (leftText && rightText && !ostContext) {
    for (const cand of catalogCandidates) {
      if (!cand?.artist || !cand?.title || isInvalidArtistCandidate(cand.artist)) continue;
      const leftIsArtist = namesCrossMatch(leftText, cand.artist) && namesCrossMatch(rightText, cand.title);
      const rightIsArtist = namesCrossMatch(rightText, cand.artist) && namesCrossMatch(leftText, cand.title);
      if (leftIsArtist && !rightIsArtist) {
        return { orientation: "artist-song", artist: cand.artist, title: cand.title, album: cand.album || "", exactBoth: true, isSongResult: cand.isSongResult };
      }
      if (rightIsArtist && !leftIsArtist) {
        return { orientation: "song-artist", artist: cand.artist, title: cand.title, album: cand.album || "", exactBoth: true, isSongResult: cand.isSongResult };
      }
    }
  }

  // 2. OST composer match (e.g. track "Troll" + franchise "Vinland Saga" -> "Yutaka Yamada")
  if (ostContext?.trackTitle && ostContext?.franchiseCore) {
    for (const cand of catalogCandidates) {
      if (!cand?.isSongResult || !cand?.artist || !cand?.title || isInvalidArtistCandidate(cand.artist)) continue;
      const titleMatch = namesCrossMatch(ostContext.trackTitle, cand.title);
      const albumMatch = cand.album && namesCrossMatch(ostContext.franchiseCore, cand.album);
      if (titleMatch && albumMatch) {
        return { orientation: "ost-composer", artist: cand.artist, title: cand.title, album: cand.album, exactBoth: true, isSongResult: true };
      }
    }
    for (const cand of catalogCandidates) {
      if (!cand?.isSongResult || !cand?.artist || !cand?.title || isInvalidArtistCandidate(cand.artist)) continue;
      if (normCompare(ostContext.trackTitle) === normCompare(cand.title)) {
        return { orientation: "ost-composer", artist: cand.artist, title: cand.title, album: cand.album || "", exactBoth: false, isSongResult: true };
      }
    }
  }

  // 3. Single song title match (e.g. after stripping "Nightcore - Sweet Little Bumblebee")
  if (singleSongTitle) {
    for (const cand of catalogCandidates) {
      if (!cand?.isSongResult || !cand?.artist || !cand?.title || isInvalidArtistCandidate(cand.artist)) continue;
      if (namesCrossMatch(singleSongTitle, cand.title)) {
        return { orientation: "single-song", artist: cand.artist, title: cand.title, album: cand.album || "", exactBoth: false, isSongResult: true };
      }
    }
  }

  return null;
}

function resolveTrackArtistAndTitle(payload, ytmDbInfo = null, ytmCatalogCandidates = []) {
  const platform = payload.platform === "ytmusic" ? "ytmusic" : "youtube";
  const platformLabel = platform === "ytmusic" ? "YouTube Music" : "YouTube";
  const rawTitle = String(payload.title || "").trim();
  const rawChannel = String(payload.channelName || payload.artist || "").trim();
  const cleanedChannel = cleanChannelName(rawChannel);
  const channelIsGeneric = isGenericUploaderChannel(rawChannel);
  const channelIsOfficial = Boolean(payload.isTopicOrVevo || payload.hasArtistBadge);
  const catLower = String(payload.category || "").toLowerCase();

  const attrArtist = deduplicateArtistList(payload.attributedArtist || "");
  const attrSong = String(payload.attributedSong || "").trim();
  const attrCardCount = Number(payload.attributedCardCount || (attrArtist ? 1 : 0));

  const ytmAuthor =
    ytmDbInfo?.ytmAuthor && !isGenericUploaderChannel(ytmDbInfo.ytmRawAuthor || ytmDbInfo.ytmAuthor)
      ? deduplicateArtistList(ytmDbInfo.ytmAuthor)
      : "";
  const ytmTitle = String(ytmDbInfo?.ytmTitle || "").trim();

  const descHints = extractDescriptionArtistHints(payload.descriptionSnippet, cleanedChannel);
  const { descArtist, descSong, descOst, descCoverArtist, descQuotedSongs, descHashtags, descLinkSlugs, descStandaloneNames, isAutoTopicDesc } = descHints;

  const isCoverTrack = /\b(?:cover|orchestral\s+version|piano\s+version|guitar\s+version)\b/i.test(rawTitle);

  // 1. YouTube Music already provides clean structured artist & title from its player bar
  if (platform === "ytmusic") {
    const ytmBarArtist = deduplicateArtistList(payload.artist || "");
    const hasTitleDash = /\s[-–—]\s/.test(rawTitle);
    if (ytmBarArtist && (!channelIsGeneric || !hasTitleDash) && !isInvalidArtistCandidate(ytmBarArtist)) {
      return {
        title: stripNoiseFromSegment(rawTitle).text || rawTitle || platformLabel,
        artist: ytmBarArtist,
        artistConfident: true,
        source: "ytmusic-structured"
      };
    }
  }

  const { workTitle, rawParts, sepRegex } = splitTitleParts(rawTitle, cleanedChannel, channelIsGeneric);
  const fullInfo = stripNoiseFromSegment(workTitle);
  const cleanedFull = fullInfo.text || rawTitle;

  // 0A. AUTHORITATIVE FULL-TITLE PROTECTION (e.g. "Still Cold / Pathway Private" on "Provided to YouTube by"!)
  //     If auto-generated Topic description says the FULL title is the song name, NEVER split the title!
  if (isAutoTopicDesc && descArtist && !isInvalidArtistCandidate(descArtist) && descSong && namesCrossMatch(cleanedFull, descSong)) {
    return {
      title: descSong,
      artist: deduplicateArtistList(descArtist),
      artistConfident: true,
      source: "yt-auto-topic-desc"
    };
  }

  // 0B. AUTHORITATIVE SINGLE-SONG CONTENT ID MUSIC CARD (YouTube's own audio-fingerprinted "Music" section!)
  //     Instantly solves Nightcore ("Bambee / Bumble Bee"), Lyrics ("Kesha / Die Young"), Slowed+Reverb,
  //     and label uploads ("Joji / SLOW DANCING IN THE DARK") with near-100% accuracy!
  if (attrArtist && !isInvalidArtistCandidate(attrArtist) && !(isCoverTrack && channelIsOfficial && !channelIsGeneric)) {
    const attrMatchesTitle =
      (attrSong && namesCrossMatch(cleanedFull, attrSong)) ||
      namesCrossMatch(cleanedFull, attrArtist);
    if (attrCardCount <= 1 || attrMatchesTitle) {
      return {
        title: attrSong || cleanedFull || platformLabel,
        artist: deduplicateArtistList(attrArtist),
        artistConfident: true,
        source: "yt-content-id-card"
      };
    }
  }

  // 2A. Quoted-title pattern with NO dash: Artist "Song Title" or Artist「Song Title」
  const artistQuotedSong = workTitle.match(/^([^\-–—|\/"\u201c\u201d'「『]{2,48}?)\s*["\u201c「『]([^"\u201d」』]{2,80})["\u201d」』](?:\s*[\(\[【].*)?$/);
  if (artistQuotedSong && !FRANCHISE_OST_RE.test(artistQuotedSong[2])) {
    const candArtist = stripNoiseFromSegment(artistQuotedSong[1]).text;
    const candSong = stripNoiseFromSegment(artistQuotedSong[2]).text;
    if (candArtist && candSong && !isInvalidArtistCandidate(candArtist)) {
      return {
        title: candSong,
        artist: deduplicateArtistList(candArtist),
        artistConfident: true,
        source: "title-quoted-song"
      };
    }
  }

  // 2B. Japanese quoted-song + slash/dash: 「Song Title」 / Artist
  const quotedSongSlashArtist = workTitle.match(/^["\u201c「『]([^"\u201d」』]{2,80})["\u201d」』]\s*(?:\/|／|[-–—－])\s*(.{2,48})$/);
  if (quotedSongSlashArtist && !FRANCHISE_OST_RE.test(quotedSongSlashArtist[1])) {
    const candSong = stripNoiseFromSegment(quotedSongSlashArtist[1]).text;
    const candArtist = stripNoiseFromSegment(quotedSongSlashArtist[2]).text;
    if (candArtist && candSong && !isInvalidArtistCandidate(candArtist)) {
      return {
        title: candSong,
        artist: deduplicateArtistList(candArtist),
        artistConfident: true,
        source: "title-jp-quoted-song"
      };
    }
  }

  let ostFranchiseFallback = fullInfo.extractedOstLabel || descOst || "";

  // 3. Smart Separator Split ("Artist - Song", "Nightcore - Song", OST on either side, or reversed "Song - Artist")
  if (rawParts.length === 2) {
    const leftRaw = rawParts[0];
    const rightRaw = rawParts[1];
    const leftInfo = stripNoiseFromSegment(leftRaw);
    const rightInfo = stripNoiseFromSegment(rightRaw);
    let leftText = leftInfo.text;
    let rightText = rightInfo.text;

    if (rightInfo.extractedOstLabel) ostFranchiseFallback = rightInfo.extractedOstLabel;
    else if (leftInfo.extractedOstLabel) ostFranchiseFallback = leftInfo.extractedOstLabel;

    // 3A. Edit/Genre prefix on left side (e.g. "Nightcore - Sweet Little Bumblebee (Lyrics)")
    if (EDIT_GENRE_PREFIX_RE.test(leftText) && rightText) {
      const catSingle = matchCatalogToParts(ytmCatalogCandidates, null, null, null, rightText);
      const genreArtist =
        (attrArtist && !isInvalidArtistCandidate(attrArtist) ? attrArtist : "") ||
        (descArtist && !isInvalidArtistCandidate(descArtist) ? descArtist : "") ||
        (ytmAuthor && !isInvalidArtistCandidate(ytmAuthor) ? ytmAuthor : "") ||
        (catSingle?.artist && !isInvalidArtistCandidate(catSingle.artist) ? catSingle.artist : "");
      if (genreArtist) {
        return {
          title: rightText,
          artist: deduplicateArtistList(genreArtist),
          artistConfident: true,
          source: "genre-prefix-resolved"
        };
      }
      // Don't let "Nightcore" enter normal Artist - Song scoring!
      return {
        title: rightText,
        artist: platformLabel,
        artistConfident: false,
        source: "genre-prefix-fallback"
      };
    }

    const leftIsOst = FRANCHISE_OST_RE.test(leftRaw) || FRANCHISE_OST_RE.test(leftText);
    const rightIsOst = FRANCHISE_OST_RE.test(rightRaw) || FRANCHISE_OST_RE.test(rightText);

    // 3B. OST/Soundtrack on EITHER side ("Troll - Vinland Saga OST" or "My Hero Academia OST - You Say Run")
    if ((leftIsOst && !rightIsOst) || (rightIsOst && !leftIsOst)) {
      const ostRaw = leftIsOst ? leftRaw : rightRaw;
      const trackTitle = (leftIsOst ? rightText : leftText) || cleanedFull || rawTitle;
      const ostLabel = cleanOstFranchiseLabel(ostRaw) || ostFranchiseFallback;
      const franchiseCore = ostLabel.replace(/\b(?:ost|original\s+(?:motion\s+picture\s+)?soundtrack|soundtrack|bande\s+originale)\b/gi, "").trim();

      const catOst = matchCatalogToParts(ytmCatalogCandidates, null, null, { trackTitle, franchiseCore });
      const verifiedComposer =
        (attrArtist && !isInvalidArtistCandidate(attrArtist) ? attrArtist : "") ||
        (descArtist && !isInvalidArtistCandidate(descArtist) ? descArtist : "") ||
        (ytmAuthor && !isInvalidArtistCandidate(ytmAuthor) ? ytmAuthor : "") ||
        (catOst?.artist && !isInvalidArtistCandidate(catOst.artist) ? catOst.artist : "");

      if (verifiedComposer) {
        return {
          title: trackTitle,
          artist: deduplicateArtistList(verifiedComposer),
          artistConfident: true,
          source: "ost-verified-composer"
        };
      }
      if (ostLabel && ostLabel.length >= 3) {
        return {
          title: trackTitle,
          artist: ostLabel,
          artistConfident: true,
          source: "ost-franchise-fallback"
        };
      }
    }

    if (leftText && rightText) {
      // 3C. Direct YouTube Music Songs Catalog Verification (proves exact orientation + official artist casing)
      const catMatch = matchCatalogToParts(ytmCatalogCandidates, leftText, rightText);
      if (catMatch?.exactBoth && catMatch.artist && !isInvalidArtistCandidate(catMatch.artist)) {
        const cleanTitleSide = catMatch.orientation === "artist-song" ? rightText : leftText;
        return {
          title: cleanTitleSide || catMatch.title || rawTitle,
          artist: deduplicateArtistList(catMatch.artist),
          artistConfident: true,
          source: `ytm-catalog-${catMatch.orientation}`
        };
      }

      let leftScore = 16; // Standard YouTube convention: Artist - Song
      let rightScore = 0;
      let leftCorroborated = false;
      let rightCorroborated = false;

      if (/^by\s+/i.test(rightText)) {
        rightText = rightText.replace(/^by\s+/i, "").trim();
        rightScore += 90;
        rightCorroborated = true;
      }

      // Signal A: Content ID attribution
      if (attrArtist) {
        if (namesCrossMatch(leftText, attrArtist) && !namesCrossMatch(rightText, attrArtist)) {
          leftScore += 100;
          leftCorroborated = true;
        } else if (namesCrossMatch(rightText, attrArtist) && !namesCrossMatch(leftText, attrArtist)) {
          rightScore += 100;
          rightCorroborated = true;
        }
      }
      if (attrSong) {
        if (namesCrossMatch(rightText, attrSong) && !namesCrossMatch(leftText, attrSong)) {
          leftScore += 95;
          leftCorroborated = true;
        } else if (namesCrossMatch(leftText, attrSong) && !namesCrossMatch(rightText, attrSong)) {
          rightScore += 95;
          rightCorroborated = true;
        }
      }

      // Signal B: YT Music player DB
      if (ytmAuthor) {
        if (namesCrossMatch(leftText, ytmAuthor) && !namesCrossMatch(rightText, ytmAuthor)) {
          leftScore += 90;
          leftCorroborated = true;
        } else if (namesCrossMatch(rightText, ytmAuthor) && !namesCrossMatch(leftText, ytmAuthor)) {
          rightScore += 90;
          rightCorroborated = true;
        }
      }
      if (ytmTitle && !sepRegex.test(ytmTitle)) {
        if (namesCrossMatch(rightText, ytmTitle) && !namesCrossMatch(leftText, ytmTitle)) {
          leftScore += 80;
          leftCorroborated = true;
        } else if (namesCrossMatch(leftText, ytmTitle) && !namesCrossMatch(rightText, ytmTitle)) {
          rightScore += 80;
          rightCorroborated = true;
        }
      }

      // Signal C: Non-generic Channel cross-match
      if (cleanedChannel && !channelIsGeneric) {
        const matchL = namesCrossMatch(leftText, cleanedChannel);
        const matchR = namesCrossMatch(rightText, cleanedChannel);
        if (matchL && !matchR) {
          leftScore += channelIsOfficial ? 105 : 75;
          leftCorroborated = true;
        } else if (matchR && !matchL) {
          rightScore += channelIsOfficial ? 105 : 75;
          rightCorroborated = true;
        }
      }

      // Signal D: Description credits, hashtags (#Kesha), smart-links (joji.lnk.to),
      //           quoted streaming titles (Stream "SLOW DANCING IN THE DARK"), & standalone artist headers
      if (descArtist) {
        if (namesCrossMatch(leftText, descArtist) && !namesCrossMatch(rightText, descArtist)) {
          leftScore += 90;
          leftCorroborated = true;
        } else if (namesCrossMatch(rightText, descArtist) && !namesCrossMatch(leftText, descArtist)) {
          rightScore += 90;
          rightCorroborated = true;
        }
      }
      if (descSong) {
        if (namesCrossMatch(rightText, descSong) && !namesCrossMatch(leftText, descSong)) {
          leftScore += 75;
          leftCorroborated = true;
        } else if (namesCrossMatch(leftText, descSong) && !namesCrossMatch(rightText, descSong)) {
          rightScore += 75;
          rightCorroborated = true;
        }
      }

      const descHintsArtistMatch = (cand) =>
        descHashtags.some((h) => namesCrossMatch(cand, h)) ||
        descLinkSlugs.some((slug) => namesCrossMatch(cand, slug)) ||
        descStandaloneNames.some((nm) => namesCrossMatch(cand, nm));
      const dMatchL = descHintsArtistMatch(leftText);
      const dMatchR = descHintsArtistMatch(rightText);
      if (dMatchL && !dMatchR) {
        leftScore += 60;
        leftCorroborated = true;
      } else if (dMatchR && !dMatchL) {
        rightScore += 60;
        rightCorroborated = true;
      }

      const dQuoteL = descQuotedSongs.some((q) => namesCrossMatch(leftText, q));
      const dQuoteR = descQuotedSongs.some((q) => namesCrossMatch(rightText, q));
      if (dQuoteR && !dQuoteL) {
        leftScore += 70;
        leftCorroborated = true;
      } else if (dQuoteL && !dQuoteR) {
        rightScore += 70;
        rightCorroborated = true;
      }

      // Signal E: Quoted song side
      if (leftInfo.wasQuoted && !rightInfo.wasQuoted) {
        rightScore += 75;
        rightCorroborated = true;
      } else if (rightInfo.wasQuoted && !leftInfo.wasQuoted) {
        leftScore += 75;
        leftCorroborated = true;
      }

      // Signal F: Attached music/version/lyrics/soundtrack tags
      if ((leftInfo.hadAnyNoise || leftInfo.hadFeat) && !rightInfo.hadFeat && !rightInfo.hadAnyNoise) {
        rightScore += 65;
        rightCorroborated = true;
      }
      if ((rightInfo.hadOfficialOrVersion || rightInfo.hadSoundtrackTag || rightInfo.hadAnyNoise) && !leftInfo.hadAnyNoise && !leftInfo.hadFeat) {
        leftScore += 48;
        leftCorroborated = true;
      }

      // Signal G: Strict linguistic heuristics
      if (ARTIST_PREFIX_RE.test(leftText) && !ARTIST_PREFIX_RE.test(rightText)) {
        leftScore += 42;
        leftCorroborated = true;
      } else if (ARTIST_PREFIX_RE.test(rightText) && !ARTIST_PREFIX_RE.test(leftText)) {
        rightScore += 42;
        rightCorroborated = true;
      }

      if (SONG_MARKER_RE.test(leftText) && !SONG_MARKER_RE.test(rightText)) {
        rightScore += 38;
        rightCorroborated = true;
      } else if (SONG_MARKER_RE.test(rightText) && !SONG_MARKER_RE.test(leftText)) {
        leftScore += 38;
        leftCorroborated = true;
      }

      if (SONG_CLAUSE_START_RE.test(leftText) && !SONG_CLAUSE_START_RE.test(rightText)) {
        rightScore += 34;
        rightCorroborated = true;
      } else if (SONG_CLAUSE_START_RE.test(rightText) && !SONG_CLAUSE_START_RE.test(leftText)) {
        leftScore += 34;
        leftCorroborated = true;
      }

      if (/[?!]$/.test(leftText) && !/[?!]$/.test(rightText)) {
        rightScore += 32;
        rightCorroborated = true;
      } else if (/[?!]$/.test(rightText) && !/[?!]$/.test(leftText)) {
        leftScore += 32;
        leftCorroborated = true;
      }

      // Standard "Artist - Song" acceptance for verified music videos (e.g. "Joji - SLOW DANCING IN THE DARK" on 88rising):
      // Only when NOT contradicted by an official artist channel whose name doesn't appear in the title.
      const leftWords = leftText.split(/\s+/).length;
      const rightWords = rightText.split(/\s+/).length;
      const officialChannelUnmatched = channelIsOfficial && !channelIsGeneric && cleanedChannel && !namesCrossMatch(leftText, cleanedChannel) && !namesCrossMatch(rightText, cleanedChannel);
      const standardMusicDashOk =
        !officialChannelUnmatched &&
        leftScore >= rightScore &&
        leftWords <= 4 &&
        (catLower === "music" || channelIsGeneric || rightWords >= 2);

      const leftValid = !isInvalidArtistCandidate(leftText);
      const rightValid = !isInvalidArtistCandidate(rightText);
      const leftIsArtist = leftScore >= rightScore;
      const winnerCorroborated = leftIsArtist ? (leftCorroborated || standardMusicDashOk) : rightCorroborated;
      const winnerValid = leftIsArtist ? leftValid : rightValid;

      if (winnerValid && winnerCorroborated) {
        return {
          title: (leftIsArtist ? rightText : leftText) || cleanedFull || rawTitle,
          artist: deduplicateArtistList(leftIsArtist ? leftText : rightText),
          artistConfident: true,
          source: leftIsArtist ? "title-artist-song" : "title-song-artist"
        };
      }
    }
  }

  // 4. "Song by Artist" pattern (no dash)
  const byMatch = cleanedFull.match(/^(.{2,75}?)\s+by\s+(.{2,48})$/i);
  if (byMatch) {
    const candSong = byMatch[1].trim();
    const candArtist = byMatch[2].trim();
    if (
      !NON_ARTIST_BY_TAIL_RE.test(candArtist) &&
      !isInvalidArtistCandidate(candArtist) &&
      (ARTIST_PREFIX_RE.test(candArtist) ||
        namesCrossMatch(candArtist, cleanedChannel) ||
        namesCrossMatch(candArtist, attrArtist) ||
        namesCrossMatch(candArtist, descArtist) ||
        namesCrossMatch(candArtist, ytmAuthor))
    ) {
      return {
        title: candSong,
        artist: deduplicateArtistList(candArtist),
        artistConfident: true,
        source: "title-by-artist"
      };
    }
  }

  // 5. Fallback to Authoritative Structured Metadata
  //    For verified Official Artist Channel covers (e.g. Hurakion covering Bleach OST), credit the performing Official Artist Channel!
  if (isCoverTrack && channelIsOfficial && cleanedChannel && !channelIsGeneric && !isInvalidArtistCandidate(cleanedChannel)) {
    return {
      title: cleanedFull || platformLabel,
      artist: deduplicateArtistList(cleanedChannel),
      artistConfident: true,
      source: "official-cover-artist"
    };
  }
  if (attrArtist && !isInvalidArtistCandidate(attrArtist)) {
    return {
      title: attrSong || cleanedFull || platformLabel,
      artist: deduplicateArtistList(attrArtist),
      artistConfident: true,
      source: "yt-content-id"
    };
  }
  if (descArtist && !isInvalidArtistCandidate(descArtist)) {
    return {
      title: descSong || cleanedFull || platformLabel,
      artist: deduplicateArtistList(descArtist),
      artistConfident: true,
      source: "yt-description"
    };
  }
  if (descCoverArtist && !isInvalidArtistCandidate(descCoverArtist)) {
    return {
      title: cleanedFull || platformLabel,
      artist: deduplicateArtistList(descCoverArtist),
      artistConfident: true,
      source: "yt-description-cover"
    };
  }
  if (ytmAuthor && !isInvalidArtistCandidate(ytmAuthor)) {
    return {
      title: ytmTitle || cleanedFull || platformLabel,
      artist: deduplicateArtistList(ytmAuthor),
      artistConfident: true,
      source: "ytm-database"
    };
  }
  if (channelIsOfficial && cleanedChannel && !channelIsGeneric && !isInvalidArtistCandidate(cleanedChannel)) {
    let cleanTitle = cleanedFull || platformLabel;
    try {
      const escChan = cleanedChannel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const prefStripped = cleanTitle.replace(new RegExp(`^${escChan}\\s*[-–—－:|]+\\s*`, "i"), "").trim();
      if (prefStripped.length >= 2) cleanTitle = prefStripped;
    } catch (_) {}
    return {
      title: cleanTitle,
      artist: deduplicateArtistList(cleanedChannel),
      artistConfident: true,
      source: "official-channel"
    };
  }

  // 5B. OST / Soundtrack franchise fallback (e.g. "Bleach TYBW OST", "It Follows Soundtrack", "Vinland Saga OST")
  if (ostFranchiseFallback && ostFranchiseFallback.length >= 3) {
    const franchiseCore = ostFranchiseFallback.replace(/\b(?:ost|original\s+(?:motion\s+picture\s+)?soundtrack|soundtrack|bande\s+originale)\b/gi, "").trim();
    const catOst = matchCatalogToParts(ytmCatalogCandidates, null, null, { trackTitle: cleanedFull, franchiseCore });
    if (catOst?.artist && !isInvalidArtistCandidate(catOst.artist)) {
      return {
        title: cleanedFull || catOst.title || platformLabel,
        artist: deduplicateArtistList(catOst.artist),
        artistConfident: true,
        source: "ost-catalog-composer"
      };
    }
    return {
      title: cleanedFull || platformLabel,
      artist: ostFranchiseFallback,
      artistConfident: true,
      source: "ost-franchise-fallback"
    };
  }

  // 6. Clean fallback to "YouTube" / "YouTube Music"
  return {
    title: cleanedFull || rawTitle || platformLabel,
    artist: platformLabel,
    artistConfident: false,
    source: "fallback-platform"
  };
}

const WEAK_DESC_MUSIC_CUE_RE =
  /(?:^Provided to YouTube by\b|^(?:composer|composed\s+by|original\s+composition|music\s+by)\s*:|#(?:ost|soundtrack|lyrics?|nightcore|slowed|reverb|remix|spedup)\b)/im;

async function classifyYouTubeTrackIsMusic(payload, ytmDbInfo = null, ytmCatalogCandidates = null) {
  if (!payload || !payload.videoId || !VIDEO_ID_RE.test(payload.videoId)) {
    return { isMusic: false, confidence: "none", reason: "no-video", ytmDbInfo, ytmCatalogCandidates: [] };
  }

  // 1. YouTube Music host is always high-confidence music
  if (payload.platform === "ytmusic") {
    return { isMusic: true, confidence: "high", reason: "ytmusic-host", ytmDbInfo, ytmCatalogCandidates: [] };
  }

  const catLower = String(payload.category || "").toLowerCase();
  const dur = Number(payload.duration) || 0;
  const title = String(payload.title || "");
  const desc = String(payload.descriptionSnippet || "");
  const keywordsStr = Array.isArray(payload.keywords) ? payload.keywords.join(" ") : "";
  const mvt = String(payload.musicVideoType || "");
  const isOfficialMusicAsset = Boolean(
    mvt.startsWith("MUSIC_VIDEO_TYPE_") || payload.isTopicOrVevo
  );
  const hasMusicTitleMarker = STRONG_MUSIC_TITLE_RE.test(title) || FRANCHISE_OST_RE.test(title);

  // 2. Block YouTube Shorts unless officially classified as a Music Video asset
  if (payload.isShorts && !(isOfficialMusicAsset && catLower === "music")) {
    return { isMusic: false, confidence: "none", reason: "youtube-short", ytmDbInfo, ytmCatalogCandidates: [] };
  }

  // 3. Official YouTube Music Video Type or auto-generated Topic/VEVO channel
  if (isOfficialMusicAsset) {
    return { isMusic: true, confidence: "high", reason: "official-music-asset", ytmDbInfo, ytmCatalogCandidates: [] };
  }

  // 4. Hard-reject unmistakable non-music titles (podcasts, gaming montages/clips, reactions, tutorials, vlogs, etc.)
  if (HARD_NON_MUSIC_TITLE_RE.test(title)) {
    return { isMusic: false, confidence: "none", reason: "non-music-title", ytmDbInfo, ytmCatalogCandidates: [] };
  }

  // 4B. Contextual episode/trailer rejection: NEVER block "Episode 4 OST" / Official Artist Channel / Music category!
  if (CONTEXTUAL_EPISODE_RE.test(title) && !hasMusicTitleMarker && !payload.hasArtistBadge && catLower !== "music") {
    return { isMusic: false, confidence: "none", reason: "non-music-episode-or-trailer", ytmDbInfo, ytmCatalogCandidates: [] };
  }

  // 5. Hard-reject non-music YouTube categories (even if background music triggered Content ID)
  if (NON_MUSIC_CATEGORIES.has(catLower)) {
    if (hasMusicTitleMarker && dur >= 45 && dur <= 720) {
      return { isMusic: true, confidence: "high", reason: "strong-music-title-override", ytmDbInfo, ytmCatalogCandidates: [] };
    }
    return { isMusic: false, confidence: "none", reason: `non-music-category:${catLower}`, ytmDbInfo, ytmCatalogCandidates: [] };
  }

  // 6. Authoritative YouTube Music category or verified Official Artist Channel
  if (catLower === "music") {
    return { isMusic: true, confidence: "high", reason: "yt-category-music", ytmDbInfo, ytmCatalogCandidates: [] };
  }
  if (payload.hasArtistBadge) {
    return { isMusic: true, confidence: "high", reason: "official-artist-channel", ytmDbInfo, ytmCatalogCandidates: [] };
  }

  // 7. Query YouTube Music player DB for this videoId
  const db = ytmDbInfo || (await checkYouTubeMusicDatabase(payload.videoId));
  if (db?.isMusic === true) {
    return { isMusic: true, confidence: "high", reason: "ytm-database", ytmDbInfo: db, ytmCatalogCandidates: [] };
  }

  // 8. Content ID Music Attribution on neutral categories
  const attrCardCount = Number(payload.attributedCardCount || (payload.attributedArtist ? 1 : 0));
  if (payload.hasMusicAttributionCard && dur >= 45 && dur <= 780) {
    const titleMatchesAttribution =
      (payload.attributedSong && namesCrossMatch(title, payload.attributedSong)) ||
      (payload.attributedArtist && namesCrossMatch(title, payload.attributedArtist));
    if (titleMatchesAttribution || hasMusicTitleMarker) {
      return { isMusic: true, confidence: "high", reason: "yt-music-attribution", ytmDbInfo: db, ytmCatalogCandidates: [] };
    }
  }

  // 9. Explicit strong music marker right in the visible title (e.g. OST, Lyrics, Slowed + Reverb, Orchestral Cover)
  if (hasMusicTitleMarker && (dur === 0 || (dur >= 45 && dur <= 10800))) {
    return { isMusic: true, confidence: "high", reason: "fallback-strong-music-title", ytmDbInfo: db, ytmCatalogCandidates: [] };
  }

  // 10. Two-sided YouTube Music Songs catalog verification for untagged fan reuploads on neutral categories
  let searchedCandidates = ytmCatalogCandidates || [];
  if (dur >= 45 && dur <= 780) {
    const rawChannel = String(payload.channelName || payload.artist || "").trim();
    const { rawParts } = splitTitleParts(title, cleanChannelName(rawChannel), isGenericUploaderChannel(rawChannel));
    if (rawParts.length === 2) {
      const lText = stripNoiseFromSegment(rawParts[0]).text;
      const rText = stripNoiseFromSegment(rawParts[1]).text;
      if (lText && rText) {
        const searchQ = buildCatalogSearchQuery(payload);
        searchedCandidates = ytmCatalogCandidates || (await searchYouTubeMusicCatalog(searchQ));
        const match = matchCatalogToParts(searchedCandidates, lText, rText);
        if (match?.exactBoth && match.isSongResult) {
          return { isMusic: true, confidence: "high", reason: "ytm-catalog-verified-song", ytmDbInfo: db, ytmCatalogCandidates: searchedCandidates };
        }
      }
    }
  }

  // 11. Uncertain / borderline "might be music" tier (ONLY on neutral categories, song-length,
  //     after passing EVERY non-music blocker above) -> shows clean "YouTube" fallback rather than
  //     risking a bad artist/title on the Discord mini profile!
  if (dur >= 45 && dur <= 720) {
    const hasWeakKeywordSignal = STRONG_MUSIC_TITLE_RE.test(keywordsStr);
    const hasWeakDescCue = WEAK_DESC_MUSIC_CUE_RE.test(desc);
    const hasUnmatchedSingleCard = Boolean(payload.hasMusicAttributionCard && attrCardCount === 1 && dur >= 60 && dur <= 540);
    if (hasWeakKeywordSignal || hasWeakDescCue || hasUnmatchedSingleCard) {
      return {
        isMusic: true,
        confidence: "uncertain",
        reason: hasWeakKeywordSignal
          ? "uncertain-music-keywords"
          : hasWeakDescCue
          ? "uncertain-desc-music-cue"
          : "uncertain-unmatched-content-id",
        ytmDbInfo: db,
        ytmCatalogCandidates: searchedCandidates
      };
    }
  }

  return { isMusic: false, confidence: "none", reason: "not-music", ytmDbInfo: db, ytmCatalogCandidates: searchedCandidates };
}

function clearDiscordPresence(filteredReason = "") {
  discordLastPayloadSig = "";
  discordLastStartEpoch = 0;
  discordRpcStatus = {
    ...discordRpcStatus,
    showing: false,
    title: "",
    artist: "",
    pausedForGame: "",
    filteredReason
  };
  if (companionPort && companionConnected) {
    try {
      companionPort.postMessage({ type: "discord-clear" });
    } catch (_) {}
  }
}

async function handleDiscordHeartbeat(tabId, payload) {
  const settings = await getSettings();
  if (!settings.discordRpcEnabled) {
    clearDiscordPresence("");
    return;
  }

  if (!companionPort) {
    const hasPerm = await api.permissions.contains({ permissions: ["nativeMessaging"] }).catch(() => false);
    if (hasPerm) {
      await connectCompanion();
    }
  }

  if (!payload || !payload.isPlaying || !payload.videoId || !VIDEO_ID_RE.test(String(payload.videoId))) {
    if (discordActiveTabId === null || discordActiveTabId === tabId) {
      discordActiveTabId = null;
      clearDiscordPresence("");
    }
    return;
  }

  // Enrich regular YouTube tracks via anonymous youtubei/v1/next (cached 6h) whenever
  // Content ID attribution, Official Artist badge, channel name, or full description wasn't
  // hydrated yet in the tab DOM (solves Nightcore, Lyrics, SPA hydration lag, & deep descriptions!)
  let effectivePayload = payload;
  if (
    payload.platform !== "ytmusic" &&
    (!payload.attributedArtist || !payload.channelName || !payload.descriptionSnippet || payload.descriptionSnippet.length < 40)
  ) {
    const nextMeta = await fetchYouTubeWatchNextMeta(payload.videoId);
    if (nextMeta) {
      effectivePayload = {
        ...payload,
        channelName: payload.channelName || nextMeta.channelName || "",
        artist: payload.artist || nextMeta.channelName || "",
        hasArtistBadge: Boolean(payload.hasArtistBadge || nextMeta.hasArtistBadge),
        isTopicOrVevo: Boolean(
          payload.isTopicOrVevo ||
          /\s*-\s*Topic$/i.test(nextMeta.channelName || "") ||
          /VEVO$/i.test(nextMeta.channelName || "")
        ),
        hasMusicAttributionCard: Boolean(payload.hasMusicAttributionCard || nextMeta.hasMusicAttributionCard),
        attributedSong: payload.attributedSong || nextMeta.attributedSong || "",
        attributedArtist: payload.attributedArtist || nextMeta.attributedArtist || "",
        attributedCardCount: payload.attributedCardCount || nextMeta.attributedCardCount || 0,
        album: payload.album || nextMeta.attributedAlbum || "",
        descriptionSnippet:
          nextMeta.description && nextMeta.description.length > String(payload.descriptionSnippet || "").length
            ? nextMeta.description
            : payload.descriptionSnippet || ""
      };
    }
  }

  let ytmDbInfo = null;
  let ytmCatalogCandidates = [];
  let musicConfidence = "high";
  if (settings.discordMusicOnly) {
    const verdict = await classifyYouTubeTrackIsMusic(effectivePayload, null, null);
    ytmDbInfo = verdict.ytmDbInfo || null;
    ytmCatalogCandidates = verdict.ytmCatalogCandidates || [];
    musicConfidence = verdict.confidence || "high";
    if (!verdict.isMusic) {
      if (discordActiveTabId === null || discordActiveTabId === tabId) {
        discordActiveTabId = null;
        clearDiscordPresence("Hidden (not music)");
      }
      return;
    }
  }

  // 1. Consult YT Music player DB if not already checked and no authoritative local artist exists
  const needsDbArtistHint =
    effectivePayload.platform !== "ytmusic" &&
    !ytmDbInfo &&
    !effectivePayload.attributedArtist &&
    (!effectivePayload.isTopicOrVevo && !effectivePayload.hasArtistBadge);
  if (needsDbArtistHint) {
    ytmDbInfo = await checkYouTubeMusicDatabase(effectivePayload.videoId);
  }

  // 2. First pass resolution
  let resolved = resolveTrackArtistAndTitle(effectivePayload, ytmDbInfo, ytmCatalogCandidates);

  // 3. Consult anonymous YT Music Songs catalog search (cached 6h) when track still lacks
  //    a verified Content ID / Topic / Official Artist match (catches reversed "Song - Artist",
  //    fan reuploads, genre-prefixed tracks, and uncredited OST composers!)
  const needsCatalogVerification =
    effectivePayload.platform !== "ytmusic" &&
    ytmCatalogCandidates.length === 0 &&
    resolved.source !== "yt-content-id-card" &&
    resolved.source !== "yt-auto-topic-desc" &&
    resolved.source !== "official-cover-artist" &&
    (!resolved.artistConfident ||
      resolved.source === "ost-franchise-fallback" ||
      resolved.source === "genre-prefix-fallback" ||
      (resolved.source === "title-artist-song" && !effectivePayload.attributedArtist && !effectivePayload.isTopicOrVevo && !effectivePayload.hasArtistBadge) ||
      (resolved.source === "title-song-artist" && !effectivePayload.attributedArtist && !effectivePayload.isTopicOrVevo && !effectivePayload.hasArtistBadge));

  if (needsCatalogVerification) {
    const searchQ = buildCatalogSearchQuery(effectivePayload);
    if (searchQ) {
      ytmCatalogCandidates = await searchYouTubeMusicCatalog(searchQ);
      if (ytmCatalogCandidates.length > 0) {
        resolved = resolveTrackArtistAndTitle(effectivePayload, ytmDbInfo, ytmCatalogCandidates);
      }
    }
  }

  const resolvedPlatform = effectivePayload.platform === "ytmusic" ? "ytmusic" : "youtube";
  const resolvedPlatformLabel = resolvedPlatform === "ytmusic" ? "YouTube Music" : "YouTube";

  // 3-Tier Discord Mini-Profile Display Mode:
  //   0 (NAME)    -> Uncertain/borderline "might be music" -> cleanly falls back to "YouTube"
  //   1 (STATE)   -> High-confidence music + confident Artist -> shows Artist (e.g. "Joji")
  //   2 (DETAILS) -> High-confidence music + NO artist found -> shows whole scraped track title
  let finalArtist = resolved.artist;
  let finalArtistConfident = Boolean(resolved.artistConfident);
  let statusDisplayType = 0;

  if (musicConfidence === "uncertain") {
    finalArtist = resolvedPlatformLabel;
    finalArtistConfident = false;
    statusDisplayType = 0;
  } else if (finalArtistConfident && finalArtist && finalArtist !== resolvedPlatformLabel) {
    statusDisplayType = 1;
  } else if (resolved.title && resolved.title !== resolvedPlatformLabel) {
    finalArtist = resolvedPlatformLabel;
    finalArtistConfident = false;
    statusDisplayType = 2;
  } else {
    finalArtist = resolvedPlatformLabel;
    finalArtistConfident = false;
    statusDisplayType = 0;
  }

  discordActiveTabId = tabId;
  const trackObj = {
    videoId: effectivePayload.videoId,
    platform: resolvedPlatform,
    title: resolved.title,
    artist: finalArtist,
    artistConfident: finalArtistConfident,
    statusDisplayType,
    album: effectivePayload.album || "",
    thumbnail: effectivePayload.thumbnail || `https://i.ytimg.com/vi/${effectivePayload.videoId}/hqdefault.jpg`,
    duration: effectivePayload.duration || 0,
    currentTime: effectivePayload.currentTime || 0,
    isLive: Boolean(effectivePayload.isLive),
    showListenAlong: settings.discordListenAlong !== false,
    showPlaylistInfo: Boolean(settings.discordShowPlaylistInfo),
    playlistId: effectivePayload.playlistId || "",
    playlistTitle: effectivePayload.playlistTitle || "",
    playlistIndex: Number.isFinite(effectivePayload.playlistIndex) ? effectivePayload.playlistIndex : 0,
    playlistTotal: Number.isFinite(effectivePayload.playlistTotal) ? effectivePayload.playlistTotal : 0
  };

  const startEpoch = Math.floor(Date.now() / 1000) - Math.floor(trackObj.currentTime || 0);
  const payloadSig = JSON.stringify([
    trackObj.platform,
    trackObj.videoId,
    trackObj.title,
    trackObj.artist,
    trackObj.artistConfident,
    trackObj.statusDisplayType,
    trackObj.duration ? Math.round(trackObj.duration) : 0,
    trackObj.isLive,
    trackObj.showListenAlong,
    trackObj.showPlaylistInfo,
    trackObj.showPlaylistInfo ? trackObj.playlistTitle : "",
    trackObj.showPlaylistInfo ? trackObj.playlistIndex : 0,
    trackObj.showPlaylistInfo ? trackObj.playlistTotal : 0
  ]);
  const sameAsLast =
    payloadSig === discordLastPayloadSig &&
    (trackObj.isLive || Math.abs(startEpoch - discordLastStartEpoch) <= 3);
  if (sameAsLast && (discordRpcStatus.showing || discordRpcStatus.pausedForGame)) {
    return;
  }
  discordLastPayloadSig = payloadSig;
  discordLastStartEpoch = startEpoch;

  if (companionPort && companionConnected) {
    try {
      companionPort.postMessage({
        type: "discord-update",
        track: trackObj
      });
    } catch (_) {}
  }
}

if (api.tabs?.onRemoved) {
  api.tabs.onRemoved.addListener((tabId) => {
    if (tabId === discordActiveTabId) {
      discordActiveTabId = null;
      clearDiscordPresence("");
    }
  });
}

if (api.tabs?.onUpdated) {
  api.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    const urlStr = changeInfo.url || tab?.url || "";
    if (tabId === discordActiveTabId && changeInfo.url && !getTabPlatform(changeInfo.url)) {
      discordActiveTabId = null;
      clearDiscordPresence("");
    }
    if (!urlStr) return;
    const platform = getTabPlatform(urlStr);
    if (platform === "youtube" && (changeInfo.status === "complete" || changeInfo.url)) {
      getSettings().then((s) => {
        let hasPl = false;
        try {
          hasPl = Boolean(new URL(urlStr).searchParams.get("list"));
        } catch (_) {}
        updateTabBadge(tabId, Boolean(s.enabled && hasPl));
      }).catch(() => {});
    }
  });
}

function initBackgroundServices() {
  if (bgServicesInitPromise) return bgServicesInitPromise;
  bgServicesInitPromise = (async () => {
    const settings = await getSettings();
    if (settings.spotifyEnabled) {
      await syncSpotifyScripts(true);
    }
    if (shouldKeepCompanionRunning(settings)) {
      try {
        const hasPerm = await api.permissions.contains({ permissions: ["nativeMessaging"] });
        if (hasPerm) {
          await connectCompanion();
        }
      } catch (_) {}
    }
  })().catch(() => {
    bgServicesInitPromise = null;
  });
  return bgServicesInitPromise;
}

api.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    api.tabs.create({ url: api.runtime.getURL("onboarding/welcome.html") });
  }
  initBackgroundServices();
  injectYouTubeScriptsIntoOpenTabs();
});

api.runtime.onStartup?.addListener(() => {
  initBackgroundServices();
});

// Auto-initialize on every MV3 Service Worker startup/wake so Chrome companion stays connected
initBackgroundServices();

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Security: only accept messages originating from our own extension
  if (sender?.id && sender.id !== api.runtime.id) {
    return false;
  }

  (async () => {
    switch (msg?.type) {
      case "GET_SETTINGS": {
        initBackgroundServices();
        const settings = await getSettings();
        const [spotifyPerm, youtubePerm] = await Promise.all([
          hasSpotifyPermission(),
          hasYouTubePermission()
        ]);
        sendResponse({
          settings,
          spotifyPermissionGranted: spotifyPerm,
          youtubePermissionGranted: youtubePerm,
          lavaPoolSize: lavaBytePool.length,
          companionConnected,
          companionLastError,
          discordRpcStatus
        });
        break;
      }

      case "UPDATE_SETTINGS": {
        const prev = await getSettings();
        const patch = sanitizeSettingsPatch(msg.patch);
        if (patch.customHotkeys || patch.companionHotkeys) {
          const unified = {
            ...(prev.customHotkeys || DEFAULT_SETTINGS.customHotkeys),
            ...(patch.companionHotkeys || {}),
            ...(patch.customHotkeys || {})
          };
          patch.customHotkeys = unified;
          patch.companionHotkeys = unified;
        }
        const updated = { ...prev, ...patch, lavaRandUrl: LAVARAND_FIXED_URL };
        try {
          await api.storage.local.set(updated);
        } catch (_) {}

        if (updated.lavaRandEnabled) {
          refillLavaPool(false);
        }

        if ("spotifyEnabled" in patch) {
          if (!updated.spotifyEnabled && updated.hotkeyTarget === "spotify") {
            updated.hotkeyTarget = "youtube";
            await api.storage.local.set({ hotkeyTarget: "youtube" });
          }
          await syncSpotifyScripts(Boolean(updated.spotifyEnabled));
        }

        if (
          "discordRpcEnabled" in patch ||
          "discordMusicOnly" in patch ||
          "discordGamePriority" in patch ||
          "discordListenAlong" in patch ||
          "discordShowPlaylistInfo" in patch ||
          "discordYtAppId" in patch ||
          "discordYtmAppId" in patch
        ) {
          discordLastPayloadSig = "";
          discordLastStartEpoch = 0;
        }

        if (shouldKeepCompanionRunning(updated)) {
          const ok = await connectCompanion();
          if (ok && companionPort) {
            companionPort.postMessage(buildCompanionConfigMessage(updated));
          }
          if (!updated.discordRpcEnabled) {
            clearDiscordPresence("");
          }
          if (!updated.taskbarWidgetEnabled) {
            taskbarTabsState.clear();
            taskbarActiveTabId = null;
            try { companionPort?.postMessage({ type: "taskbar-clear" }); } catch (_) {}
          }
        } else {
          taskbarTabsState.clear();
          taskbarActiveTabId = null;
          disconnectCompanion();
        }

        await broadcastSettingsToMediaTabs(updated);

        sendResponse({
          ok: true,
          settings: updated,
          companionConnected,
          companionLastError,
          discordRpcStatus
        });
        break;
      }

      case "POP_LAVA_BYTES": {
        const count = msg.count || 16;
        const settings = await getSettings();
        if (!settings.lavaRandEnabled) {
          sendResponse({ bytes: [] });
          break;
        }
        const bytes = lavaBytePool.splice(0, count);
        if (lavaBytePool.length < 32) {
          refillLavaPool(false);
        }
        sendResponse({ bytes, remaining: lavaBytePool.length });
        break;
      }

      case "TEST_LAVARAND": {
        await refillLavaPool(true);
        sendResponse({ poolSize: lavaBytePool.length });
        break;
      }

      case "SET_TAB_BADGE": {
        if (sender.tab?.id) {
          await updateTabBadge(sender.tab.id, Boolean(msg.active));
        }
        sendResponse({ ok: true });
        break;
      }

      case "POPUP_COMMAND": {
        const res = await dispatchControlCommand(msg.command, { platform: msg.platform || null });
        sendResponse(res);
        break;
      }

      case "GET_ACTIVE_STATUS": {
        const tab = await findActiveMediaTab();
        if (!tab?.id) {
          sendResponse({ hasYouTubeTab: false, hasMediaTab: false });
          break;
        }
        const platform = getTabPlatform(tab.url || "") || "youtube";
        try {
          const status = await api.tabs.sendMessage(tab.id, { type: "GET_PAGE_STATUS" });
          sendResponse({
            hasYouTubeTab: true,
            hasMediaTab: true,
            platform,
            tabId: tab.id,
            ...status
          });
        } catch (_) {
          if (platform === "youtube") {
            const injected = await injectYouTubeScriptsIntoTab(tab.id);
            if (injected) {
              await new Promise((r) => setTimeout(r, 260));
              try {
                const retryStatus = await api.tabs.sendMessage(tab.id, { type: "GET_PAGE_STATUS" });
                sendResponse({
                  hasYouTubeTab: true,
                  hasMediaTab: true,
                  platform,
                  tabId: tab.id,
                  ...retryStatus
                });
                break;
              } catch (__) {}
            }
          }
          sendResponse({
            hasYouTubeTab: true,
            hasMediaTab: true,
            platform,
            tabId: tab.id,
            ready: false
          });
        }
        break;
      }

      case "DISCORD_RPC_HEARTBEAT": {
        await handleDiscordHeartbeat(sender.tab?.id ?? null, msg.payload || null);
        sendResponse({ ok: true, discordRpcStatus });
        break;
      }

      case "TASKBAR_HEARTBEAT": {
        await handleTaskbarHeartbeat(sender.tab?.id ?? null, msg.payload || null);
        sendResponse({ ok: true });
        break;
      }

      case "SUSPEND_COMPANION_HOTKEYS": {
        if (companionPort && companionConnected) {
          try {
            companionPort.postMessage({
              type: "suspend-hotkeys",
              suspended: Boolean(msg.suspended)
            });
          } catch (_) {}
        }
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ ok: false });
    }
  })();

  return true;
});
