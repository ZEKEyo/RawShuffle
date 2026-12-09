const api = typeof browser !== "undefined" ? browser : chrome;

const DEFAULT_SETTINGS = {
  enabled: false,
  autoDisableYtShuffle: true,   // ON by default, user can turn off
  reduceRepeats: false,         // OFF by default
  lavaRandEnabled: false,       // Optional Cloudflare LavaRand boost
  lavaRandUrl: "https://csprng.xyz/v1/api",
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

    await api.action.setIcon({ tabId, path: iconPaths });
    await api.action.setBadgeText({ tabId, text: active ? "ON" : "" });
    if (active) {
      await api.action.setBadgeBackgroundColor({ tabId, color: "#10b981" });
    }
  } catch (_) {}
}

async function findYouTubeTab() {
  const tabs = await api.tabs.query({
    url: ["https://www.youtube.com/*", "https://music.youtube.com/*"]
  });
  if (!tabs.length) return null;

  const watchTabs = tabs.filter((t) => t.url && (t.url.includes("/watch") || t.url.includes("list=")));
  const audibleWatch = watchTabs.find((t) => t.audible);
  if (audibleWatch) return audibleWatch;

  const activeWatch = watchTabs.find((t) => t.active);
  if (activeWatch) return activeWatch;

  if (watchTabs.length) return watchTabs[0];

  const audibleAny = tabs.find((t) => t.audible);
  return audibleAny || tabs[0];
}

async function dispatchControlCommand(command) {
  const tab = await findYouTubeTab();
  if (!tab || !tab.id) return { ok: false, reason: "No YouTube tab found" };

  try {
    const res = await api.tabs.sendMessage(tab.id, { type: "RAWSHUFFLE_COMMAND", command });
    return { ok: true, res };
  } catch (err) {
    return { ok: false, reason: err?.message || "Could not reach YouTube tab" };
  }
}

api.commands.onCommand.addListener((command) => {
  dispatchControlCommand(command);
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
        dispatchControlCommand(msg.action);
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

async function initCompanionIfEnabled() {
  const settings = await getSettings();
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
  initCompanionIfEnabled();
});

api.runtime.onStartup?.addListener(() => {
  initCompanionIfEnabled();
});

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg?.type) {
      case "GET_SETTINGS": {
        const settings = await getSettings();
        sendResponse({
          settings,
          lavaPoolSize: lavaBytePool.length,
          companionConnected,
          companionLastError
        });
        break;
      }

      case "UPDATE_SETTINGS": {
        const updated = { ...(await getSettings()), ...(msg.patch || {}) };
        await api.storage.local.set(updated);

        if (updated.lavaRandEnabled) {
          refillLavaPool(false);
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

        const ytTabs = await api.tabs.query({
          url: ["https://www.youtube.com/*", "https://music.youtube.com/*"]
        });
        for (const t of ytTabs) {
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
        const res = await dispatchControlCommand(msg.command);
        sendResponse(res);
        break;
      }

      case "GET_ACTIVE_STATUS": {
        const tab = await findYouTubeTab();
        if (!tab?.id) {
          sendResponse({ hasYouTubeTab: false });
          break;
        }
        try {
          const status = await api.tabs.sendMessage(tab.id, { type: "GET_PAGE_STATUS" });
          sendResponse({ hasYouTubeTab: true, tabId: tab.id, ...status });
        } catch (_) {
          sendResponse({ hasYouTubeTab: true, tabId: tab.id, ready: false });
        }
        break;
      }

      default:
        sendResponse({ ok: false });
    }
  })();

  return true;
});
