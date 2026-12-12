const api = typeof browser !== "undefined" ? browser : chrome;

const YT_ORIGINS = ["https://www.youtube.com/*", "https://m.youtube.com/*", "https://music.youtube.com/*"];
const SPOTIFY_ORIGINS = ["https://open.spotify.com/*"];
const SPOTIFY_SCRIPT_IDS = ["rawshuffle-spotify-bridge", "rawshuffle-spotify-content"];

const DEFAULT_SETTINGS = {
  enabled: false,
  autoDisableYtShuffle: true,   // ON by default, user can turn off
  reduceRepeats: false,         // OFF by default
  lavaRandEnabled: false,       // Optional Cloudflare LavaRand boost
  lavaRandUrl: "https://csprng.xyz/v1/api",
  spotifyEnabled: false,        // Optional Spotify Web support
  spotifyBarHidden: false,      // Optional hide floating bar on Spotify Web
  ytBarFloating: false,         // Optional movable floating bar on desktop YouTube
  hotkeyTarget: "youtube",      // Exclusive hotkey target: "youtube" | "spotify"
  companionEnabled: false,      // Optional Windows Background Hotkeys helper
  companionHotkeys: {
    "prev-track": "Alt+F5",
    "toggle-pause": "Alt+F6",
    "next-track": "Alt+F7",
    "toggle-shuffle": "Alt+F8"
  }
};

const COMPANION_HOST = "com.rawshuffle.companion";
let companionPort = null;
let companionConnected = false;
let companionLastError = "";

let lavaBytePool = [];
let lavaFetching = false;

async function getSettings() {
  const stored = await api.storage.local.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function hasSpotifyPermission() {
  try {
    return await api.permissions.contains({ origins: SPOTIFY_ORIGINS });
  } catch (_) {
    return false;
  }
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
        js: ["rng.js", "playlist-search.js", "spotify-content.js"],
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
        .executeScript({ target: { tabId: tab.id }, files: ["rng.js", "playlist-search.js", "spotify-content.js"] })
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
    const res = await fetch(settings.lavaRandUrl, {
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
    return { ok: false, reason: err?.message || `Could not reach ${targetLabel} tab` };
  }
}

api.commands.onCommand.addListener((command) => {
  dispatchControlCommand(command, { hotkeyOnly: true });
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
      if (msg && msg.action) {
        dispatchControlCommand(msg.action, { hotkeyOnly: true });
      } else if (msg && msg.type === "status") {
        companionConnected = true;
      }
    });

    companionPort.onDisconnect.addListener(() => {
      const err = api.runtime.lastError?.message || "Helper not installed or closed";
      companionPort = null;
      companionConnected = false;
      companionLastError = err;
    });

    companionPort.postMessage({
      type: "update-hotkeys",
      hotkeys: settings.companionHotkeys
    });
    return true;
  } catch (err) {
    companionPort = null;
    companionConnected = false;
    companionLastError = err?.message || "Could not connect to Windows helper.";
    return false;
  }
}

function disconnectCompanion() {
  if (companionPort) {
    try {
      companionPort.disconnect();
    } catch (_) {}
  }
  companionPort = null;
  companionConnected = false;
}

async function initBackgroundServices() {
  const settings = await getSettings();
  if (settings.spotifyEnabled) {
    await syncSpotifyScripts(true);
  }
  if (settings.companionEnabled) {
    try {
      const hasPerm = await api.permissions.contains({ permissions: ["nativeMessaging"] });
      if (hasPerm) {
        await connectCompanion();
      }
    } catch (_) {}
  }
}

api.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    api.tabs.create({ url: api.runtime.getURL("onboarding/welcome.html") });
  }
  initBackgroundServices();
});

api.runtime.onStartup?.addListener(() => {
  initBackgroundServices();
});

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg?.type) {
      case "GET_SETTINGS": {
        const settings = await getSettings();
        const spotifyPerm = await hasSpotifyPermission();
        sendResponse({
          settings,
          spotifyPermissionGranted: spotifyPerm,
          lavaPoolSize: lavaBytePool.length,
          companionConnected,
          companionLastError
        });
        break;
      }

      case "UPDATE_SETTINGS": {
        const prev = await getSettings();
        const updated = { ...prev, ...(msg.patch || {}) };
        await api.storage.local.set(updated);

        if (updated.lavaRandEnabled) {
          refillLavaPool(false);
        }

        if ("spotifyEnabled" in (msg.patch || {})) {
          if (!updated.spotifyEnabled && updated.hotkeyTarget === "spotify") {
            updated.hotkeyTarget = "youtube";
            await api.storage.local.set({ hotkeyTarget: "youtube" });
          }
          await syncSpotifyScripts(Boolean(updated.spotifyEnabled));
        }

        if (updated.companionEnabled) {
          const ok = await connectCompanion();
          if (ok && companionPort && msg.patch?.companionHotkeys) {
            companionPort.postMessage({
              type: "update-hotkeys",
              hotkeys: updated.companionHotkeys
            });
          }
        } else {
          disconnectCompanion();
        }

        const broadcastUrls = [...YT_ORIGINS];
        if (await hasSpotifyPermission()) {
          broadcastUrls.push(...SPOTIFY_ORIGINS);
        }
        const mediaTabs = await api.tabs.query({ url: broadcastUrls });
        for (const t of mediaTabs) {
          api.tabs.sendMessage(t.id, { type: "SETTINGS_CHANGED", settings: updated }).catch(() => {});
        }

        sendResponse({
          ok: true,
          settings: updated,
          companionConnected,
          companionLastError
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

      default:
        sendResponse({ ok: false });
    }
  })();

  return true;
});
