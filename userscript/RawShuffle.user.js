// ==UserScript==
// @name         RawShuffle — True Random YouTube Playlist Shuffle
// @namespace    https://github.com/ZEKEyo/RawShuffle
// @version      1.2.1
// @description  True unbiased CSPRNG random shuffle for YouTube & YouTube Music playlists of any size (Desktop & Mobile Safari via Userscripts app).
// @author       Ezekiel Motz (ZEKEyo)
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @match        https://music.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  if (window.__rawshuffleUserscriptLoaded) return;
  window.__rawshuffleUserscriptLoaded = true;

  // 1. Inject Styles
  function injectStyles() {
    if (document.getElementById("rawshuffle-styles")) return;
    const style = document.createElement("style");
    style.id = "rawshuffle-styles";
    style.textContent = "#rawshuffle-bar {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  margin: 8px 0 4px 0;\n  padding: 6px 10px;\n  border-radius: 10px;\n  font-family: \"Roboto\", \"Inter\", system-ui, -apple-system, sans-serif;\n  font-size: 12px;\n  font-weight: 600;\n  transition: all 0.18s ease;\n  box-sizing: border-box;\n  width: 100%;\n}\n\n#rawshuffle-bar.rawshuffle-floating {\n  position: fixed;\n  bottom: 20px;\n  right: 20px;\n  width: auto;\n  z-index: 99999;\n  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);\n}\n\n#rawshuffle-bar.is-active {\n  background: rgba(16, 185, 129, 0.16);\n  border: 1px solid rgba(16, 185, 129, 0.7);\n  color: #a7f3d0;\n}\n\n#rawshuffle-bar.is-inactive {\n  background: rgba(255, 255, 255, 0.08);\n  border: 1px solid rgba(255, 255, 255, 0.18);\n  color: #e5e7eb;\n}\n\n#rawshuffle-bar .rs-btn {\n  display: inline-flex;\n  align-items: center;\n  gap: 7px;\n  background: transparent;\n  border: none;\n  color: inherit;\n  font: inherit;\n  cursor: pointer;\n  padding: 2px 0;\n  text-align: left;\n}\n\n#rawshuffle-bar .rs-check {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  width: 16px;\n  height: 16px;\n  border-radius: 50%;\n  background: #10b981;\n  color: #052e16;\n  font-size: 11px;\n  font-weight: 800;\n  flex-shrink: 0;\n}\n\n#rawshuffle-bar .rs-dot {\n  width: 9px;\n  height: 9px;\n  border-radius: 50%;\n  background: #6b7280;\n  flex-shrink: 0;\n}\n\n#rawshuffle-bar .rs-controls {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n}\n\n#rawshuffle-bar .rs-icon-btn {\n  background: rgba(255, 255, 255, 0.1);\n  border: 1px solid rgba(255, 255, 255, 0.15);\n  color: #ffffff;\n  border-radius: 6px;\n  padding: 3px 7px;\n  font-size: 12px;\n  cursor: pointer;\n  transition: background 0.15s ease;\n}\n\n#rawshuffle-bar .rs-icon-btn:hover {\n  background: rgba(16, 185, 129, 0.4);\n}\n\n#rawshuffle-toast {\n  position: fixed;\n  bottom: 72px;\n  right: 20px;\n  background: #111827;\n  color: #a7f3d0;\n  border: 1px solid #10b981;\n  padding: 10px 14px;\n  border-radius: 10px;\n  font-family: system-ui, sans-serif;\n  font-size: 13px;\n  font-weight: 500;\n  z-index: 100000;\n  opacity: 0;\n  pointer-events: none;\n  transform: translateY(8px);\n  transition: opacity 0.2s ease, transform 0.2s ease;\n}\n\n#rawshuffle-toast.show {\n  opacity: 1;\n  transform: translateY(0);\n}\n\n#rawshuffle-bar.rawshuffle-spotify-floating {\n  bottom: 102px;\n  right: 20px;\n  backdrop-filter: blur(10px);\n  background: rgba(15, 23, 42, 0.92);\n}\n\n#rawshuffle-bar.rawshuffle-spotify-floating.is-active {\n  background: rgba(6, 46, 32, 0.94);\n  border-color: rgba(16, 185, 129, 0.85);\n}\n\n#rawshuffle-bar.rawshuffle-spotify-floating.is-dragging {\n  transition: none !important;\n  cursor: grabbing;\n  user-select: none;\n  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);\n}\n\n#rawshuffle-bar .rs-drag-handle {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  padding: 2px 4px;\n  margin-right: 2px;\n  border-radius: 5px;\n  color: rgba(226, 232, 240, 0.65);\n  cursor: grab;\n  user-select: none;\n  font-size: 13px;\n  letter-spacing: -2px;\n  line-height: 1;\n  touch-action: none;\n}\n\n#rawshuffle-bar .rs-drag-handle:hover {\n  color: #ffffff;\n  background: rgba(255, 255, 255, 0.1);\n}\n\n#rawshuffle-bar .rs-drag-handle:active {\n  cursor: grabbing;\n}\n\n#rawshuffle-bar .rs-icon-btn.rs-hide:hover {\n  background: rgba(239, 68, 68, 0.45);\n}\n\n/* Instant Playlist Search Modal */\n#rawshuffle-search-backdrop {\n  position: fixed;\n  inset: 0;\n  background: rgba(2, 6, 23, 0.68);\n  backdrop-filter: blur(4px);\n  z-index: 2147483646;\n  display: flex;\n  align-items: flex-start;\n  justify-content: center;\n  padding-top: min(14vh, 110px);\n  font-family: \"Inter\", \"Roboto\", system-ui, -apple-system, sans-serif;\n  box-sizing: border-box;\n}\n\n#rawshuffle-search-modal {\n  width: min(540px, calc(100vw - 32px));\n  max-height: 72vh;\n  background: #0f172a;\n  color: #f8fafc;\n  border: 1px solid rgba(16, 185, 129, 0.6);\n  border-radius: 14px;\n  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72);\n  display: flex;\n  flex-direction: column;\n  overflow: hidden;\n  box-sizing: border-box;\n}\n\n.rs-search-header {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  padding: 12px 14px;\n  border-bottom: 1px solid #1e293b;\n  background: #111827;\n}\n\n.rs-search-icon {\n  font-size: 14px;\n  opacity: 0.8;\n  flex-shrink: 0;\n}\n\n.rs-search-input {\n  flex: 1;\n  min-width: 0;\n  background: transparent;\n  border: none;\n  outline: none;\n  color: #f8fafc;\n  font-size: 14px;\n  font-family: inherit;\n}\n\n.rs-search-input::placeholder {\n  color: #64748b;\n}\n\n.rs-search-count {\n  font-size: 11px;\n  font-weight: 600;\n  color: #94a3b8;\n  background: #1e293b;\n  border: 1px solid #334155;\n  border-radius: 999px;\n  padding: 3px 8px;\n  white-space: nowrap;\n  flex-shrink: 0;\n}\n\n.rs-search-close {\n  background: transparent;\n  border: 1px solid transparent;\n  color: #94a3b8;\n  border-radius: 6px;\n  width: 26px;\n  height: 26px;\n  font-size: 13px;\n  cursor: pointer;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  flex-shrink: 0;\n}\n\n.rs-search-close:hover {\n  background: #1e293b;\n  color: #f8fafc;\n}\n\n.rs-search-results {\n  overflow-y: auto;\n  flex: 1;\n  padding: 6px;\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n\n.rs-search-row {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n  width: 100%;\n  text-align: left;\n  background: transparent;\n  border: 1px solid transparent;\n  border-radius: 8px;\n  padding: 8px 10px;\n  color: #e2e8f0;\n  font-family: inherit;\n  font-size: 13px;\n  cursor: pointer;\n  box-sizing: border-box;\n}\n\n.rs-search-row:hover,\n.rs-search-row.is-selected {\n  background: rgba(16, 185, 129, 0.16);\n  border-color: rgba(16, 185, 129, 0.45);\n  color: #ffffff;\n}\n\n.rs-search-row.is-playing .rs-search-num {\n  color: #34d399;\n}\n\n.rs-search-num {\n  font-family: ui-monospace, monospace;\n  font-size: 11.5px;\n  color: #64748b;\n  min-width: 44px;\n  flex-shrink: 0;\n}\n\n.rs-search-title {\n  flex: 1;\n  min-width: 0;\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n\n.rs-search-now {\n  font-size: 10.5px;\n  font-weight: 700;\n  color: #34d399;\n  background: rgba(16, 185, 129, 0.18);\n  border: 1px solid rgba(16, 185, 129, 0.5);\n  border-radius: 999px;\n  padding: 2px 7px;\n  flex-shrink: 0;\n}\n\n.rs-search-empty {\n  padding: 28px 16px;\n  text-align: center;\n  color: #94a3b8;\n  font-size: 13px;\n}\n\n.rs-search-footer {\n  padding: 8px 14px;\n  font-size: 11px;\n  color: #64748b;\n  border-top: 1px solid #1e293b;\n  background: #111827;\n}\n\n.rs-search-text {\n  flex: 1;\n  min-width: 0;\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n\n.rs-search-sub {\n  font-size: 11.5px;\n  color: #94a3b8;\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n\n.rs-search-row.is-selected .rs-search-sub,\n.rs-search-row:hover .rs-search-sub {\n  color: #cbd5e1;\n}\n\n\n/* Mobile browser responsiveness (Firefox Android, Edge/Vivaldi Android, iOS Safari) */\n#rawshuffle-bar.rawshuffle-floating.rawshuffle-mobile {\n  left: 10px;\n  right: 10px;\n  bottom: calc(12px + env(safe-area-inset-bottom, 0px));\n  width: auto;\n  max-width: calc(100vw - 20px);\n  padding: 8px 12px;\n  border-radius: 14px;\n  background: rgba(15, 23, 42, 0.94);\n  backdrop-filter: blur(10px);\n  -webkit-backdrop-filter: blur(10px);\n  font-size: 13px;\n}\n\n#rawshuffle-bar.rawshuffle-floating.rawshuffle-mobile.is-active {\n  background: rgba(6, 46, 32, 0.95);\n  border-color: rgba(16, 185, 129, 0.85);\n}\n\n#rawshuffle-bar.rawshuffle-mobile .rs-label {\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n\n#rawshuffle-bar.rawshuffle-mobile .rs-btn {\n  min-width: 0;\n  flex: 1;\n  min-height: 32px;\n}\n\n#rawshuffle-bar.rawshuffle-mobile .rs-icon-btn {\n  min-width: 36px;\n  min-height: 36px;\n  padding: 6px 9px;\n  font-size: 14px;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  border-radius: 8px;\n}\n\n@media (max-width: 640px) {\n  #rawshuffle-toast {\n    left: 12px;\n    right: 12px;\n    bottom: calc(68px + env(safe-area-inset-bottom, 0px));\n    text-align: center;\n  }\n\n  #rawshuffle-search-backdrop {\n    padding-top: max(16px, env(safe-area-inset-top, 16px));\n  }\n\n  #rawshuffle-search-modal {\n    width: calc(100vw - 20px);\n    max-height: 80vh;\n  }\n\n  /* 16px prevents iOS Safari automatic viewport zoom on input focus */\n  .rs-search-input {\n    font-size: 16px;\n  }\n\n  .rs-search-row {\n    padding: 11px 12px;\n    font-size: 14px;\n  }\n\n  .rs-search-close {\n    width: 34px;\n    height: 34px;\n    font-size: 15px;\n  }\n}\n\n/* Standalone Userscript / iOS App Settings Modal */\n#rawshuffle-settings-backdrop {\n  position: fixed;\n  inset: 0;\n  background: rgba(2, 6, 23, 0.72);\n  backdrop-filter: blur(4px);\n  -webkit-backdrop-filter: blur(4px);\n  z-index: 2147483647;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  padding: 16px;\n  font-family: \"Inter\", \"Roboto\", system-ui, -apple-system, sans-serif;\n  box-sizing: border-box;\n}\n#rawshuffle-settings-modal {\n  width: min(440px, calc(100vw - 24px));\n  background: #0f172a;\n  color: #f8fafc;\n  border: 1px solid rgba(16, 185, 129, 0.65);\n  border-radius: 14px;\n  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.75);\n  overflow: hidden;\n  box-sizing: border-box;\n}\n.rs-settings-body {\n  padding: 12px 14px;\n  display: flex;\n  flex-direction: column;\n  gap: 12px;\n}\n.rs-setting-item {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 12px;\n  cursor: pointer;\n}\n.rs-setting-text {\n  flex: 1;\n  min-width: 0;\n}\n.rs-setting-title {\n  font-size: 14px;\n  font-weight: 600;\n  color: #f8fafc;\n}\n.rs-setting-desc {\n  font-size: 12px;\n  color: #94a3b8;\n  margin-top: 2px;\n  line-height: 1.35;\n}\n.rs-setting-checkbox {\n  width: 22px;\n  height: 22px;\n  accent-color: #10b981;\n  flex-shrink: 0;\n}\n";
    (document.head || document.documentElement).appendChild(style);
  }
  if (document.head || document.documentElement) {
    injectStyles();
  }
  document.addEventListener("DOMContentLoaded", injectStyles, { once: true });

  // 2. LocalStorage-backed Standalone Extension API Shim (zero chrome.* dependency)
  const SETTINGS_KEY = "rawshuffle_standalone_settings_v1";
  const DEFAULT_SETTINGS = {
    enabled: false,
    autoDisableYtShuffle: true,
    reduceRepeats: false,
    lavaRandEnabled: false
  };
  let lavaPool = [];
  let lavaFetching = false;
  const listeners = [];

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch (_) {}
    return { ...DEFAULT_SETTINGS };
  }

  function saveSettings(patch) {
    const next = { ...loadSettings(), ...(patch || {}) };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch (_) {}
    return next;
  }

  async function refillLavaPool() {
    if (lavaFetching || lavaPool.length >= 64) return;
    lavaFetching = true;
    try {
      const res = await fetch("https://csprng.xyz/v1/api?length=32");
      if (res.ok) {
        const data = await res.json();
        if (typeof data?.Data === "string") {
          const bin = atob(data.Data);
          for (let i = 0; i < bin.length; i++) {
            lavaPool.push(bin.charCodeAt(i) & 0xff);
          }
        }
      }
    } catch (_) {}
    lavaFetching = false;
  }

  window.__rawshuffleStandaloneApi = {
    runtime: {
      getURL: (p) => p,
      onMessage: {
        addListener: (fn) => listeners.push(fn)
      },
      sendMessage: async (msg) => {
        if (!msg) return null;
        if (msg.type === "GET_SETTINGS") {
          const s = loadSettings();
          if (s.lavaRandEnabled) refillLavaPool();
          return { settings: s };
        }
        if (msg.type === "UPDATE_SETTINGS") {
          const s = saveSettings(msg.patch);
          if (s.lavaRandEnabled) refillLavaPool();
          return { settings: s };
        }
        if (msg.type === "POP_LAVA_BYTES") {
          const count = Math.min(msg.count || 32, lavaPool.length);
          const bytes = lavaPool.splice(0, count);
          if (lavaPool.length < 32) refillLavaPool();
          return { bytes };
        }
        return { ok: true };
      }
    }
  };
})();

// === RawShuffle Page Bridge (MediaSession & SPA Navigation) ===
/**
 * RawShuffle Page Bridge (runs in YouTube MAIN world at document_start)
 * 1. Triggers YouTube's built-in SPA navigation without reloading the tab.
 * 2. Wraps MediaSession.prototype.setActionHandler so YouTube cannot overwrite
 *    RawShuffle's nexttrack/previoustrack handlers (fixes Chrome Auto Picture-in-Picture
 *    miniplayer buttons, Global Media Controls, and hardware media keys).
 */
(() => {
  if (window.__rawshuffleBridgeReady) return;
  window.__rawshuffleBridgeReady = true;

  let rawshuffleActive = false;
  const INTERCEPTED_ACTIONS = new Set(["nexttrack", "previoustrack"]);
  const nativeHandlers = { nexttrack: null, previoustrack: null };

  const mediaSessionProto =
    typeof MediaSession !== "undefined"
      ? MediaSession.prototype
      : navigator.mediaSession && Object.getPrototypeOf(navigator.mediaSession);
  const origSetActionHandler =
    mediaSessionProto && typeof mediaSessionProto.setActionHandler === "function"
      ? mediaSessionProto.setActionHandler
      : null;

  function createWrappedHandler(action) {
    return function rawshuffleMediaSessionWrapper(details) {
      if (rawshuffleActive) {
        window.postMessage({ type: "RAWSHUFFLE_MEDIA_SESSION_ACTION", action }, "*");
        return;
      }
      const nativeFn = nativeHandlers[action];
      if (typeof nativeFn === "function") {
        return nativeFn.call(this, details);
      }
      const fallbackSelectors =
        action === "nexttrack"
          ? [".ytp-next-button", 'button[aria-label="Next video"]', '.player-controls-middle button[aria-label*="Next" i]']
          : [".ytp-prev-button", 'button[aria-label="Previous video"]', '.player-controls-middle button[aria-label*="Previous" i]'];
      for (const sel of fallbackSelectors) {
        const el = document.querySelector(sel);
        if (el) {
          el.click();
          break;
        }
      }
    };
  }

  const wrappedHandlers = {
    nexttrack: createWrappedHandler("nexttrack"),
    previoustrack: createWrappedHandler("previoustrack")
  };

  if (origSetActionHandler) {
    mediaSessionProto.setActionHandler = function patchedSetActionHandler(action, handler) {
      if (INTERCEPTED_ACTIONS.has(action)) {
        nativeHandlers[action] = typeof handler === "function" ? handler : null;
        if (!handler && !rawshuffleActive) {
          return origSetActionHandler.call(this, action, null);
        }
        return origSetActionHandler.call(this, action, wrappedHandlers[action]);
      }
      return origSetActionHandler.call(this, action, handler);
    };
  }

  function applyMediaSessionState(active) {
    rawshuffleActive = Boolean(active);
    if (!origSetActionHandler || !navigator.mediaSession) return;
    for (const action of INTERCEPTED_ACTIONS) {
      try {
        if (rawshuffleActive) {
          origSetActionHandler.call(navigator.mediaSession, action, wrappedHandlers[action]);
        } else if (nativeHandlers[action]) {
          origSetActionHandler.call(navigator.mediaSession, action, wrappedHandlers[action]);
        }
      } catch (_) {}
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data.type !== "string") return;

    if (data.type === "RAWSHUFFLE_MEDIA_SESSION_STATE") {
      applyMediaSessionState(data.active);
      return;
    }

    if (data.type !== "RAWSHUFFLE_SPA_NAVIGATE") return;

    const { videoId, playlistId, index } = data;
    if (!videoId || !playlistId) return;

    const url = `/watch?v=${encodeURIComponent(videoId)}&list=${encodeURIComponent(playlistId)}&index=${index}`;

    try {
      const ytdApp = document.querySelector("ytd-app");
      if (ytdApp) {
        const endpoint = {
          commandMetadata: {
            webCommandMetadata: {
              url,
              webPageType: "WEB_PAGE_TYPE_WATCH",
              rootVe: 3832
            }
          },
          watchEndpoint: {
            videoId,
            playlistId,
            index: Math.max(0, (index || 1) - 1)
          }
        };

        ytdApp.dispatchEvent(
          new CustomEvent("yt-navigate", {
            bubbles: true,
            composed: true,
            detail: { endpoint }
          })
        );
        return;
      }
    } catch (_) {}

    // Fallback if ytd-app is unavailable (e.g. YouTube Music)
    window.location.assign(`https://${window.location.host}${url}`);
  });
})();


// === RawShuffle CSPRNG Engine ===
/**
 * RawShuffle RNG Engine
 * - Mathematically unbiased integer selection via Web Crypto CSPRNG + rejection sampling.
 * - Optional XOR-mixing with external Cloudflare LavaRand entropy bytes.
 * - Never picks the same track back-to-back (when playlist size > 1).
 * - Optional session repeat reduction (OFF by default).
 */
(() => {
  const MAX_UINT32 = 0x100000000;

  function nextUint32(lavaPool) {
    const localBuf = new Uint32Array(1);
    crypto.getRandomValues(localBuf);
    let val = localBuf[0];

    if (Array.isArray(lavaPool) && lavaPool.length >= 4) {
      const b0 = lavaPool.shift() & 0xff;
      const b1 = lavaPool.shift() & 0xff;
      const b2 = lavaPool.shift() & 0xff;
      const b3 = lavaPool.shift() & 0xff;
      const lavaUint32 = (((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0);
      val = (val ^ lavaUint32) >>> 0;
    }
    return val;
  }

  function randomInt(maxExclusive, lavaPool) {
    if (maxExclusive <= 1) return 0;
    const limit = Math.floor(MAX_UINT32 / maxExclusive) * maxExclusive;
    let r;
    do {
      r = nextUint32(lavaPool);
    } while (r >= limit);
    return r % maxExclusive;
  }

  function randomFloat(lavaPool) {
    const high = nextUint32(lavaPool) >>> 5;
    const low = nextUint32(lavaPool) >>> 6;
    return (high * 67108864 + low) / 9007199254740992;
  }

  function pickNextIndex({
    totalCount,
    currentIndex = -1,
    reduceRepeats = false,
    playCounts = {},
    tracks = [],
    lavaPool = null
  }) {
    if (totalCount <= 0) return { index: -1, entropySource: "Device Random" };
    if (totalCount === 1) return { index: 0, entropySource: "Single Track" };

    const usedLava = Array.isArray(lavaPool) && lavaPool.length >= 4;
    const entropySource = usedLava ? "Lava Lamp + Device" : "True Random";

    const candidates = [];
    for (let i = 0; i < totalCount; i++) {
      if (i !== currentIndex) candidates.push(i);
    }

    if (!reduceRepeats) {
      const chosenPos = randomInt(candidates.length, lavaPool);
      return { index: candidates[chosenPos], entropySource };
    }

    const DECAY = 0.25;
    let totalWeight = 0;
    const weights = new Float64Array(candidates.length);

    for (let i = 0; i < candidates.length; i++) {
      const idx = candidates[i];
      const vid = tracks[idx]?.videoId || String(idx);
      const plays = playCounts[vid] || 0;
      const w = Math.pow(DECAY, plays);
      weights[i] = w;
      totalWeight += w;
    }

    let threshold = randomFloat(lavaPool) * totalWeight;
    for (let i = 0; i < candidates.length; i++) {
      threshold -= weights[i];
      if (threshold <= 0) {
        return { index: candidates[i], entropySource };
      }
    }

    return { index: candidates[candidates.length - 1], entropySource };
  }

  window.RawShuffleRNG = {
    randomInt,
    randomFloat,
    pickNextIndex
  };
})();


// === RawShuffle Instant Playlist Search ===
/**
 * RawShuffle Instant Playlist Search Overlay
 * - Shared across YouTube and Spotify Web content scripts.
 * - Searches 100% of loaded playlist tracks in memory across title, artist,
 *   YouTube channel/uploader, album, and #trackNumber.
 * - Full keyboard navigation (ArrowUp/ArrowDown/Enter/Escape) with key isolation so
 *   YouTube/Spotify page shortcuts never fire while typing.
 * - Zero innerHTML usage (safe DOM construction only).
 */
(() => {
  if (window.RawShuffleSearch) return;

  const MAX_VISIBLE = 80;
  let activeOverlay = null;
  let activeKeyHandler = null;

  function normalizeText(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  function formatNum(n) {
    return typeof n === "number" ? n.toLocaleString() : String(n);
  }

  function close() {
    if (activeKeyHandler) {
      window.removeEventListener("keydown", activeKeyHandler, true);
      activeKeyHandler = null;
    }
    if (activeOverlay) {
      activeOverlay.remove();
      activeOverlay = null;
    }
  }

  function isOpen() {
    return Boolean(activeOverlay && document.body.contains(activeOverlay));
  }

  function scoreTrack(entry, queryNorm, terms, numQuery) {
    if (numQuery !== null) {
      const posStr = String(entry.displayIndex);
      if (posStr === numQuery) return 1000;
      if (posStr.startsWith(numQuery)) return 700;
      if (posStr.includes(numQuery)) return 400;
      return -1;
    }

    if (!queryNorm) return 1;

    for (const term of terms) {
      if (!entry.haystack.includes(term)) return -1;
    }

    if (entry.titleNorm === queryNorm || entry.artistNorm === queryNorm) return 1000;
    if (entry.titleNorm.startsWith(queryNorm)) return 900;
    if (entry.artistNorm && entry.artistNorm.startsWith(queryNorm)) return 860;
    if (entry.titleNorm.includes(queryNorm)) return 750;
    if (entry.artistNorm && entry.artistNorm.includes(queryNorm)) return 720;
    if (entry.haystack.includes(queryNorm)) return 550;
    return 350;
  }

  function open({ platform = "Playlist", tracks = [], currentIndex = -1, onSelect }) {
    close();

    if (!Array.isArray(tracks) || tracks.length === 0) {
      return false;
    }

    const indexed = tracks.map((t, i) => {
      const displayIndex = i + 1;
      const rawTitle = t?.name || t?.title || "Untitled Track";
      const artist = (t?.artist || "").trim();
      const channel = (t?.channel || "").trim();
      const album = (t?.album || "").trim();

      // Clean subtitle: prefer artist/channel, avoid repeating if already in rawTitle verbatim
      const subtitle = artist || channel || "";
      const titleNorm = normalizeText(rawTitle);
      const artistNorm = normalizeText(`${artist} ${channel}`);
      const haystack = normalizeText(
        `${displayIndex} #${displayIndex} ${rawTitle} ${t?.title || ""} ${artist} ${channel} ${album}`
      );

      return {
        idx: i,
        displayIndex,
        displayTitle: rawTitle,
        subtitle,
        titleNorm,
        artistNorm,
        haystack
      };
    });

    const backdrop = document.createElement("div");
    backdrop.id = "rawshuffle-search-backdrop";

    const modal = document.createElement("div");
    modal.id = "rawshuffle-search-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-label", "Search playlist tracks");

    const header = document.createElement("div");
    header.className = "rs-search-header";

    const searchIcon = document.createElement("span");
    searchIcon.className = "rs-search-icon";
    searchIcon.setAttribute("aria-hidden", "true");
    searchIcon.textContent = "🔍";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "rs-search-input";
    input.placeholder = `Search ${formatNum(tracks.length)} songs by title, artist, channel, or #number…`;
    input.autocomplete = "off";
    input.spellcheck = false;

    const countBadge = document.createElement("span");
    countBadge.className = "rs-search-count";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "rs-search-close";
    closeBtn.title = "Close search (Esc)";
    closeBtn.textContent = "✕";

    header.appendChild(searchIcon);
    header.appendChild(input);
    header.appendChild(countBadge);
    header.appendChild(closeBtn);

    const listEl = document.createElement("div");
    listEl.className = "rs-search-results";
    listEl.setAttribute("role", "listbox");

    const footerEl = document.createElement("div");
    footerEl.className = "rs-search-footer";

    modal.appendChild(header);
    modal.appendChild(listEl);
    modal.appendChild(footerEl);
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
    activeOverlay = backdrop;

    let visibleMatches = [];
    let selectedPos = 0;

    function selectTrack(trackIdx) {
      close();
      if (typeof onSelect === "function") {
        onSelect(trackIdx);
      }
    }

    function updateHighlight() {
      const rows = listEl.querySelectorAll(".rs-search-row");
      rows.forEach((row, i) => {
        const active = i === selectedPos;
        row.classList.toggle("is-selected", active);
        if (active) {
          row.scrollIntoView({ block: "nearest" });
        }
      });
    }

    function renderResults() {
      const raw = input.value || "";
      const trimmed = raw.trim();
      const numMatch = trimmed.match(/^#(\d+)$/);
      const numQuery = numMatch ? numMatch[1] : null;
      const queryNorm = normalizeText(trimmed);
      const terms = queryNorm ? queryNorm.split(/\s+/).filter(Boolean) : [];

      let matches;
      if (!trimmed) {
        matches = indexed.map((entry) => ({ entry, score: 1 }));
      } else {
        matches = [];
        for (const entry of indexed) {
          const s = scoreTrack(entry, queryNorm, terms, numQuery);
          if (s >= 0) matches.push({ entry, score: s });
        }
        matches.sort((a, b) => b.score - a.score || a.entry.idx - b.entry.idx);
      }

      const totalMatched = matches.length;
      visibleMatches = matches.slice(0, MAX_VISIBLE);
      selectedPos = 0;

      countBadge.textContent = trimmed
        ? `${formatNum(totalMatched)} match${totalMatched === 1 ? "" : "es"}`
        : `${formatNum(tracks.length)} songs`;

      listEl.textContent = "";

      if (visibleMatches.length === 0) {
        const empty = document.createElement("div");
        empty.className = "rs-search-empty";
        empty.textContent = `No songs matching "${trimmed}" in this playlist.`;
        listEl.appendChild(empty);
      } else {
        const frag = document.createDocumentFragment();
        visibleMatches.forEach(({ entry }, pos) => {
          const row = document.createElement("button");
          row.type = "button";
          row.className = "rs-search-row";
          if (pos === 0) row.classList.add("is-selected");
          if (entry.idx === currentIndex) row.classList.add("is-playing");
          row.setAttribute("role", "option");

          const numSpan = document.createElement("span");
          numSpan.className = "rs-search-num";
          numSpan.textContent = `#${formatNum(entry.displayIndex)}`;

          const textWrap = document.createElement("span");
          textWrap.className = "rs-search-text";

          const titleSpan = document.createElement("span");
          titleSpan.className = "rs-search-title";
          titleSpan.textContent = entry.displayTitle;
          textWrap.appendChild(titleSpan);

          if (entry.subtitle) {
            const subSpan = document.createElement("span");
            subSpan.className = "rs-search-sub";
            subSpan.textContent = entry.subtitle;
            textWrap.appendChild(subSpan);
          }

          row.appendChild(numSpan);
          row.appendChild(textWrap);

          if (entry.idx === currentIndex) {
            const playingPill = document.createElement("span");
            playingPill.className = "rs-search-now";
            playingPill.textContent = "Playing";
            row.appendChild(playingPill);
          }

          row.addEventListener("mouseenter", () => {
            selectedPos = pos;
            updateHighlight();
          });

          row.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            selectTrack(entry.idx);
          });

          frag.appendChild(row);
        });
        listEl.appendChild(frag);
      }

      if (totalMatched > MAX_VISIBLE) {
        footerEl.textContent = `Showing top ${MAX_VISIBLE} of ${formatNum(totalMatched)} matches · ↑↓ to navigate · Enter to play · Esc to close`;
      } else {
        footerEl.textContent = "↑↓ to navigate · Enter to jump straight to song · Esc to close";
      }
    }

    activeKeyHandler = (e) => {
      if (!isOpen()) return;

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        close();
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (visibleMatches.length > 0) {
          selectedPos = (selectedPos + 1) % visibleMatches.length;
          updateHighlight();
        }
        return;
      }

      if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (visibleMatches.length > 0) {
          selectedPos = (selectedPos - 1 + visibleMatches.length) % visibleMatches.length;
          updateHighlight();
        }
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (visibleMatches[selectedPos]) {
          selectTrack(visibleMatches[selectedPos].entry.idx);
        }
        return;
      }

      e.stopPropagation();
    };

    window.addEventListener("keydown", activeKeyHandler, true);
    input.addEventListener("keyup", (e) => e.stopPropagation());
    input.addEventListener("keypress", (e) => e.stopPropagation());
    input.addEventListener("input", renderResults);

    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      close();
    });

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close();
    });

    renderResults();
    setTimeout(() => input.focus(), 10);
    return true;
  }

  window.RawShuffleSearch = {
    open,
    close,
    isOpen
  };
})();


// === RawShuffle YouTube Controller ===
(() => {
  const boot = () => {
(() => {
  const api = window.__rawshuffleStandaloneApi;

  const SESSION_KEY_PREFIX = "rawshuffle_state_v6_";
  const AUTOPLAY_FLAG_KEY = "rawshuffle_force_autoplay";
  const isMobileYouTube = window.location.hostname === "m.youtube.com";

  let settings = {
    enabled: false,
    autoDisableYtShuffle: true,
    reduceRepeats: false,
    lavaRandEnabled: false
  };

  let currentPlaylistId = null;
  let playlistTracks = [];
  let isIndexing = false;
  let indexError = "";
  let historyStack = [];
  let historyPointer = -1;
  let playCounts = {};
  let lastEntropySource = "True Random";
  let lavaLocalPool = [];
  let ytShuffleBlockedCount = 0;
  let isNavigating = false;
  let attachedVideo = null;

  // Inject main-world SPA navigation bridge once
  function injectPageBridge() {
    // Inline page-bridge already runs in main world for Userscript / WKWebView builds
  }

  function syncMediaSessionState() {
    const active = Boolean(settings.enabled && getPlaylistIdFromUrl());
    window.postMessage({ type: "RAWSHUFFLE_MEDIA_SESSION_STATE", active }, "*");
  }

  function getPlaylistIdFromUrl(urlStr = window.location.href) {
    try {
      const u = new URL(urlStr);
      return u.searchParams.get("list");
    } catch {
      return null;
    }
  }

  function getVideoIdFromUrl(urlStr = window.location.href) {
    try {
      const u = new URL(urlStr);
      return u.searchParams.get("v");
    } catch {
      return null;
    }
  }

  function getCurrentTrackIndex() {
    const vid = getVideoIdFromUrl();
    if (!vid || !playlistTracks.length) return -1;
    const urlIdx = parseInt(new URL(window.location.href).searchParams.get("index") || "", 10);
    if (!Number.isNaN(urlIdx) && playlistTracks[urlIdx - 1]?.videoId === vid) {
      return urlIdx - 1;
    }
    return playlistTracks.findIndex((t) => t.videoId === vid);
  }

  function saveSessionState(playlistId) {
    if (!playlistId) return;
    try {
      const payload = {
        ts: Date.now(),
        tracks: playlistTracks,
        historyStack: historyStack.slice(-400),
        historyPointer,
        playCounts,
        lastEntropySource
      };
      sessionStorage.setItem(SESSION_KEY_PREFIX + playlistId, JSON.stringify(payload));
    } catch (_) {}
  }

  function loadSessionState(playlistId) {
    if (!playlistId) return false;
    try {
      const raw = sessionStorage.getItem(SESSION_KEY_PREFIX + playlistId);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (Array.isArray(data.tracks) && data.tracks.length > 0 && Date.now() - data.ts < 30 * 60 * 1000) {
        playlistTracks = data.tracks;
        historyStack = Array.isArray(data.historyStack) ? data.historyStack : [];
        historyPointer = typeof data.historyPointer === "number" ? data.historyPointer : historyStack.length - 1;
        playCounts = data.playCounts || {};
        lastEntropySource = data.lastEntropySource || "True Random";
        return true;
      }
    } catch (_) {}
    return false;
  }

  // -------------------------------------------------------------------------
  // Full 2,472+ Playlist Indexer (Supports all modern YouTube continuation formats)
  // -------------------------------------------------------------------------
  function decodeJsSingleQuotedJson(html, quoteIdx) {
    // Mobile YouTube (m.youtube.com) frequently embeds ytInitialData as a single-quoted
    // hex-escaped string literal: var ytInitialData = '\x7b\x22...\x7d';
    let out = "";
    let i = quoteIdx + 1;
    while (i < html.length) {
      const ch = html[i];
      if (ch === "'") {
        try {
          return JSON.parse(out);
        } catch {
          return null;
        }
      }
      if (ch === "\\") {
        const nxt = html[i + 1];
        if (nxt === "x" && i + 3 < html.length) {
          const code = parseInt(html.slice(i + 2, i + 4), 16);
          if (!Number.isNaN(code)) {
            out += String.fromCharCode(code);
            i += 4;
            continue;
          }
        } else if (nxt === "u" && i + 5 < html.length) {
          const code = parseInt(html.slice(i + 2, i + 6), 16);
          if (!Number.isNaN(code)) {
            out += String.fromCharCode(code);
            i += 6;
            continue;
          }
        } else if (nxt === "'" || nxt === '"' || nxt === "\\") {
          out += nxt;
          i += 2;
          continue;
        } else if (nxt === "n") {
          out += "\n";
          i += 2;
          continue;
        } else if (nxt === "r") {
          out += "\r";
          i += 2;
          continue;
        } else if (nxt === "t") {
          out += "\t";
          i += 2;
          continue;
        }
      }
      out += ch;
      i++;
    }
    return null;
  }

  function extractJsonAfterMarker(html, marker) {
    const idx = html.indexOf(marker);
    if (idx === -1) return null;

    // Skip whitespace after marker
    let p = idx + marker.length;
    while (p < html.length && /\s/.test(html[p])) p++;

    // Handle mobile YouTube single-quoted hex-escaped payload
    if (html[p] === "'") {
      const parsed = decodeJsSingleQuotedJson(html, p);
      if (parsed) return parsed;
    }

    let start = html.indexOf("{", idx);
    if (start === -1) return null;

    let depth = 0;
    let inStr = false;
    let escaped = false;
    for (let i = start; i < html.length; i++) {
      const ch = html[i];
      if (inStr) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inStr = false;
        }
      } else {
        if (ch === '"') inStr = true;
        else if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(html.slice(start, i + 1));
            } catch {
              return null;
            }
          }
        }
      }
    }
    return null;
  }

  function getCookie(name) {
    const m = document.cookie.match(new RegExp("(?:^|; )" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : null;
  }

  async function computeSapisidHash() {
    const sapisid = getCookie("SAPISID") || getCookie("__Secure-3PAPISID");
    if (!sapisid || !crypto?.subtle) return null;
    const ts = Math.floor(Date.now() / 1000);
    const origin = window.location.origin;
    const msg = `${ts} ${sapisid} ${origin}`;
    const hashBuf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(msg));
    const hashHex = Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return `SAPISIDHASH ${ts}_${hashHex}`;
  }

  function extractContinuationTokens(obj, outSet) {
    if (!obj || typeof obj !== "object") return;
    if (Array.isArray(obj)) {
      for (const el of obj) extractContinuationTokens(el, outSet);
      return;
    }
    if (obj.continuationCommand && typeof obj.continuationCommand.token === "string") {
      outSet.add(obj.continuationCommand.token);
    }
    if (obj.nextContinuationData && typeof obj.nextContinuationData.continuation === "string") {
      outSet.add(obj.nextContinuationData.continuation);
    }
    if (obj.reloadContinuationData && typeof obj.reloadContinuationData.continuation === "string") {
      outSet.add(obj.reloadContinuationData.continuation);
    }
    for (const k of Object.keys(obj)) {
      extractContinuationTokens(obj[k], outSet);
    }
  }

  function findFirstVideoInItem(obj) {
    if (!obj || typeof obj !== "object") return null;
    if (Array.isArray(obj)) {
      for (const el of obj) {
        const res = findFirstVideoInItem(el);
        if (res) return res;
      }
      return null;
    }
    if (obj.watchEndpoint && typeof obj.watchEndpoint.videoId === "string") {
      return obj.watchEndpoint.videoId;
    }
    if (typeof obj.contentId === "string" && /^[a-zA-Z0-9_-]{11}$/.test(obj.contentId)) {
      return obj.contentId;
    }
    if (typeof obj.videoId === "string" && /^[a-zA-Z0-9_-]{11}$/.test(obj.videoId)) {
      return obj.videoId;
    }
    for (const k of Object.keys(obj)) {
      if (k === "menu" || k === "thumbnail" || k === "trackingParams") continue;
      const res = findFirstVideoInItem(obj[k]);
      if (res) return res;
    }
    return null;
  }

  function findFirstTitleInItem(obj) {
    if (!obj || typeof obj !== "object") return null;
    if (obj.title?.runs) return obj.title.runs.map((x) => x.text).join("");
    if (typeof obj.title?.simpleText === "string") return obj.title.simpleText;
    if (typeof obj.title?.content === "string") return obj.title.content;
    if (typeof obj.lockupMetadataViewModel?.title?.content === "string") {
      return obj.lockupMetadataViewModel.title.content;
    }
    for (const k of Object.keys(obj)) {
      if (k === "menu" || k === "thumbnail" || k === "trackingParams") continue;
      const res = findFirstTitleInItem(obj[k]);
      if (res) return res;
    }
    return null;
  }

  function cleanYouTubeArtistName(rawChannel) {
    const raw = String(rawChannel || "").trim();
    if (!raw) return "";
    return raw.replace(/\s*-\s*Topic$/i, "").trim();
  }

  function extractTextNode(node) {
    if (!node) return "";
    if (typeof node === "string") return node.trim();
    if (Array.isArray(node.runs)) return node.runs.map((x) => x.text || "").join("").trim();
    if (typeof node.simpleText === "string") return node.simpleText.trim();
    if (typeof node.content === "string") return node.content.trim();
    return "";
  }

  function findFirstChannelInItem(obj) {
    if (!obj || typeof obj !== "object") return "";
    for (const field of ["shortBylineText", "longBylineText", "ownerText", "channelName"]) {
      if (obj[field]) {
        const txt = extractTextNode(obj[field]);
        if (txt) return txt;
      }
    }
    const rows = obj.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows;
    if (Array.isArray(rows) && rows.length > 0) {
      const firstPart = rows[0]?.metadataParts?.[0]?.text;
      const txt = extractTextNode(firstPart);
      if (txt) return txt;
    }
    for (const k of Object.keys(obj)) {
      if (k === "menu" || k === "thumbnail" || k === "trackingParams" || k === "title") continue;
      const res = findFirstChannelInItem(obj[k]);
      if (res) return res;
    }
    return "";
  }

  function collectPlaylistItemsAndContinuation(node, itemsOut, contOutSet) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const el of node) collectPlaylistItemsAndContinuation(el, itemsOut, contOutSet);
      return;
    }

    // 1. Classic playlistVideoRenderer / playlistPanelVideoRenderer (desktop & mobile)
    const r = node.playlistVideoRenderer || node.playlistPanelVideoRenderer;
    if (r && r.videoId) {
      const title =
        r.title?.runs?.map((x) => x.text).join("") ||
        r.title?.simpleText ||
        "Untitled";
      const channel =
        extractTextNode(r.shortBylineText) ||
        extractTextNode(r.longBylineText) ||
        extractTextNode(r.ownerText) ||
        "";
      itemsOut.push({
        videoId: r.videoId,
        index: itemsOut.length + 1,
        title,
        artist: cleanYouTubeArtistName(channel),
        channel
      });
      return;
    }

    // 2. Modern YouTube lockupViewModel (2025/2026 playlist continuation format)
    const lv = node.lockupViewModel;
    if (lv) {
      const vid = findFirstVideoInItem(lv);
      if (vid) {
        const channel = findFirstChannelInItem(lv);
        itemsOut.push({
          videoId: vid,
          index: itemsOut.length + 1,
          title: findFirstTitleInItem(lv) || "Untitled",
          artist: cleanYouTubeArtistName(channel),
          channel
        });
        return;
      }
    }

    // 3. Direct appendContinuationItemsAction -> continuationItems array (catches any item renderer)
    if (Array.isArray(node.continuationItems)) {
      for (const item of node.continuationItems) {
        if (!item || typeof item !== "object") continue;
        if (item.continuationItemRenderer) {
          extractContinuationTokens(item.continuationItemRenderer, contOutSet);
          continue;
        }
        if (item.playlistVideoRenderer?.videoId) {
          collectPlaylistItemsAndContinuation(item, itemsOut, contOutSet);
          continue;
        }
        const vid = findFirstVideoInItem(item);
        if (vid) {
          const channel = findFirstChannelInItem(item);
          itemsOut.push({
            videoId: vid,
            index: itemsOut.length + 1,
            title: findFirstTitleInItem(item) || "Untitled",
            artist: cleanYouTubeArtistName(channel),
            channel
          });
        } else {
          collectPlaylistItemsAndContinuation(item, itemsOut, contOutSet);
        }
      }
      return;
    }

    // 4. Continuation inside a continuationItemRenderer
    if (node.continuationItemRenderer) {
      extractContinuationTokens(node.continuationItemRenderer, contOutSet);
      return;
    }

    // 5. Legacy / alternate continuations array
    if (Array.isArray(node.continuations)) {
      extractContinuationTokens(node.continuations, contOutSet);
    }

    if (node.continuationCommand && typeof node.continuationCommand.token === "string") {
      contOutSet.add(node.continuationCommand.token);
    }
    if (node.nextContinuationData && typeof node.nextContinuationData.continuation === "string") {
      contOutSet.add(node.nextContinuationData.continuation);
    }

    for (const key of Object.keys(node)) {
      if (
        key === "sidebar" ||
        key === "header" ||
        key === "microformat" ||
        key === "topbar" ||
        key === "responseContext" ||
        key === "frameworkUpdates"
      ) {
        continue;
      }
      collectPlaylistItemsAndContinuation(node[key], itemsOut, contOutSet);
    }
  }

  async function indexFullPlaylist(playlistId, forceRefresh = false) {
    if (!playlistId) return [];
    if (isIndexing) return playlistTracks;
    if (!forceRefresh && currentPlaylistId === playlistId && playlistTracks.length > 0) {
      return playlistTracks;
    }
    if (!forceRefresh && loadSessionState(playlistId)) {
      currentPlaylistId = playlistId;
      renderUI();
      return playlistTracks;
    }

    isIndexing = true;
    indexError = "";
    currentPlaylistId = playlistId;
    renderUI();

    try {
      const apiOrigin = isMobileYouTube ? "https://m.youtube.com" : "https://www.youtube.com";
      const resp = await fetch(`${apiOrigin}/playlist?list=${encodeURIComponent(playlistId)}`, {
        credentials: "include"
      });
      if (!resp.ok) throw new Error(`Could not load playlist (${resp.status})`);
      const html = await resp.text();

      const initialData =
        extractJsonAfterMarker(html, "var ytInitialData =") ||
        extractJsonAfterMarker(html, 'window["ytInitialData"] =') ||
        extractJsonAfterMarker(html, "ytInitialData =");

      if (!initialData) throw new Error("Could not read playlist data");

      const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
      const clientVerMatch = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/);
      const clientNameIdMatch = html.match(/"INNERTUBE_CONTEXT_CLIENT_NAME":(\d+)/);
      const visitorMatch = html.match(/"VISITOR_DATA":"([^"]+)"/);

      const apiKey = apiKeyMatch ? apiKeyMatch[1] : null;
      const clientVersion = clientVerMatch ? clientVerMatch[1] : "2.20261201.00.00";
      const clientNameId = clientNameIdMatch ? clientNameIdMatch[1] : isMobileYouTube ? "2" : "1";
      const clientNameStr = clientNameId === "2" ? "MWEB" : "WEB";
      const visitorData = visitorMatch ? visitorMatch[1] : undefined;

      const items = [];
      const initialConts = new Set();
      collectPlaylistItemsAndContinuation(initialData, items, initialConts);

      const queue = Array.from(initialConts);
      const seenTokens = new Set();
      const authHeader = await computeSapisidHash();
      let safetyPages = 0;

      // Supports up to ~15,000 tracks (150 pages x 100 tracks)
      while (queue.length > 0 && apiKey && safetyPages < 150) {
        const token = queue.shift();
        if (!token || seenTokens.has(token)) continue;
        seenTokens.add(token);
        safetyPages++;

        const baseHeaders = {
          "Content-Type": "application/json",
          "X-YouTube-Client-Name": clientNameId,
          "X-YouTube-Client-Version": clientVersion,
          "X-Origin": window.location.origin,
          "X-Goog-AuthUser": "0"
        };
        if (visitorData) baseHeaders["X-Goog-Visitor-Id"] = visitorData;

        const reqBody = JSON.stringify({
          context: {
            client: {
              clientName: clientNameStr,
              clientVersion,
              ...(visitorData ? { visitorData } : {})
            }
          },
          continuation: token
        });

        const reqUrl = `${apiOrigin}/youtubei/v1/browse?key=${encodeURIComponent(apiKey)}`;
        let pageRes = await fetch(reqUrl, {
          method: "POST",
          credentials: "include",
          headers: authHeader ? { ...baseHeaders, Authorization: authHeader } : baseHeaders,
          body: reqBody
        });

        // If YouTube rejects SAPISIDHASH on a public/unlisted playlist, retry without Authorization
        if ((pageRes.status === 401 || pageRes.status === 403) && authHeader) {
          pageRes = await fetch(reqUrl, {
            method: "POST",
            credentials: "include",
            headers: baseHeaders,
            body: reqBody
          });
        }

        if (!pageRes.ok) break;
        const pageJson = await pageRes.json();
        const nextConts = new Set();
        collectPlaylistItemsAndContinuation(pageJson, items, nextConts);
        for (const t of nextConts) {
          if (!seenTokens.has(t)) queue.push(t);
        }
        console.debug(`[RawShuffle] Page ${safetyPages}: ${items.length} tracks total, ${queue.length} token(s) queued`);
        renderUI(items.length);
      }

      if (items.length === 0) {
        const domNodes = document.querySelectorAll(
          'ytd-playlist-panel-video-renderer a#wc-endpoint, ytm-playlist-panel-video-renderer a[href*="watch?v="], ytm-playlist-video-renderer a[href*="watch?v="]'
        );
        const seenDomIds = new Set();
        domNodes.forEach((a) => {
          const v = getVideoIdFromUrl(a.href);
          if (v && !seenDomIds.has(v)) {
            seenDomIds.add(v);
            const card = a.closest(
              "ytd-playlist-panel-video-renderer, ytm-playlist-panel-video-renderer, ytm-playlist-video-renderer"
            );
            const rawByline =
              a.querySelector("#byline")?.textContent?.trim() ||
              card?.querySelector("#byline, .compact-media-item-byline, .ytm-badge-and-byline-item-byline")?.textContent?.trim() ||
              "";
            const rawTitle =
              a.querySelector("#video-title")?.textContent?.trim() ||
              card?.querySelector("h4, .compact-media-item-headline, .media-item-headline")?.textContent?.trim() ||
              a.getAttribute("aria-label") ||
              "Track";
            items.push({
              videoId: v,
              index: items.length + 1,
              title: rawTitle,
              artist: cleanYouTubeArtistName(rawByline),
              channel: rawByline
            });
          }
        });
      }

      if (items.length === 0) {
        throw new Error("No videos found in this playlist");
      }

      playlistTracks = items;
      const curIdx = getCurrentTrackIndex();
      if (curIdx >= 0 && historyStack.length === 0) {
        historyStack = [curIdx];
        historyPointer = 0;
        const vid = playlistTracks[curIdx].videoId;
        playCounts[vid] = (playCounts[vid] || 0) + 1;
      }

      saveSessionState(playlistId);
      return playlistTracks;
    } catch (err) {
      indexError = err?.message || "Indexing error";
      console.warn("[RawShuffle] Indexer error:", err);
      return [];
    } finally {
      isIndexing = false;
      renderUI();
    }
  }

  async function topUpLavaPoolIfNeeded() {
    if (!settings.lavaRandEnabled) return;
    if (lavaLocalPool.length >= 16) return;
    try {
      const res = await api.runtime.sendMessage({ type: "POP_LAVA_BYTES", count: 32 });
      if (res && Array.isArray(res.bytes) && res.bytes.length > 0) {
        lavaLocalPool.push(...res.bytes);
      }
    } catch (_) {}
  }

  // -------------------------------------------------------------------------
  // History Synchronization (captures manual song picks alongside shuffles)
  // -------------------------------------------------------------------------
  function recordTrackInHistory(trackIdx, incrementPlayCount = true) {
    if (typeof trackIdx !== "number" || trackIdx < 0 || !playlistTracks[trackIdx]) return false;
    if (historyPointer >= 0 && historyStack[historyPointer] === trackIdx) return false;

    if (historyPointer < historyStack.length - 1) {
      historyStack = historyStack.slice(0, historyPointer + 1);
    }
    historyStack.push(trackIdx);
    if (historyStack.length > 400) {
      historyStack = historyStack.slice(-400);
    }
    historyPointer = historyStack.length - 1;

    if (incrementPlayCount) {
      const vid = playlistTracks[trackIdx].videoId;
      playCounts[vid] = (playCounts[vid] || 0) + 1;
    }
    saveSessionState(currentPlaylistId);
    return true;
  }

  function syncManualTrackToHistory() {
    if (isNavigating || !currentPlaylistId || !playlistTracks.length) return false;
    const curIdx = getCurrentTrackIndex();
    if (curIdx < 0) return false;
    return recordTrackInHistory(curIdx, true);
  }

  // -------------------------------------------------------------------------
  // Instant SPA Track Switching + Autoplay Guarantee
  // -------------------------------------------------------------------------
  function jumpToTrackIndex(targetIdx, pushHistory = true) {
    if (!playlistTracks[targetIdx] || !currentPlaylistId) return;
    if (isNavigating) return;
    isNavigating = true;

    const track = playlistTracks[targetIdx];
    if (pushHistory) {
      if (historyPointer < historyStack.length - 1) {
        historyStack = historyStack.slice(0, historyPointer + 1);
      }
      historyStack.push(targetIdx);
      if (historyStack.length > 400) {
        historyStack = historyStack.slice(-400);
      }
      historyPointer = historyStack.length - 1;
    }

    playCounts[track.videoId] = (playCounts[track.videoId] || 0) + 1;
    saveSessionState(currentPlaylistId);

    try {
      sessionStorage.setItem(AUTOPLAY_FLAG_KEY, String(Date.now()));
    } catch (_) {}

    const prevHref = window.location.href;
    const fallbackUrl = `${window.location.origin}/watch?v=${encodeURIComponent(track.videoId)}&list=${encodeURIComponent(currentPlaylistId)}&index=${track.index}`;

    // Try YouTube's native in-page SPA navigation first via postMessage (works in Firefox & Chrome!)
    injectPageBridge();
    window.postMessage(
      {
        type: "RAWSHUFFLE_SPA_NAVIGATE",
        videoId: track.videoId,
        playlistId: currentPlaylistId,
        index: track.index
      },
      window.location.origin
    );

    // Safety fallback: if SPA navigation didn't update the URL within 900ms, navigate directly
    setTimeout(() => {
      if (window.location.href === prevHref) {
        window.location.assign(fallbackUrl);
      } else {
        isNavigating = false;
      }
    }, 900);
    setTimeout(() => {
      isNavigating = false;
    }, 2500);
  }

  async function playNextRandomTrack() {
    if (isNavigating) return;
    const pid = getPlaylistIdFromUrl();
    if (!pid) return;
    if (playlistTracks.length === 0 || currentPlaylistId !== pid) {
      await indexFullPlaylist(pid);
    }
    if (playlistTracks.length === 0) return;

    // Ensure any manually selected song is recorded before stepping/shuffling
    syncManualTrackToHistory();

    if (historyPointer >= 0 && historyPointer < historyStack.length - 1) {
      historyPointer++;
      jumpToTrackIndex(historyStack[historyPointer], false);
      return;
    }

    // Top up LavaRand buffer in background so track switching has 0ms async delay
    topUpLavaPoolIfNeeded();
    const currentIndex = getCurrentTrackIndex();
    const { index, entropySource } = window.RawShuffleRNG.pickNextIndex({
      totalCount: playlistTracks.length,
      currentIndex,
      reduceRepeats: Boolean(settings.reduceRepeats),
      playCounts,
      tracks: playlistTracks,
      lavaPool: settings.lavaRandEnabled ? lavaLocalPool : null
    });

    lastEntropySource = entropySource;
    if (index >= 0) {
      jumpToTrackIndex(index, true);
    }
  }

  function playPrevShuffledTrack() {
    if (isNavigating) return;
    syncManualTrackToHistory();
    if (historyPointer > 0) {
      historyPointer--;
      const prevIdx = historyStack[historyPointer];
      jumpToTrackIndex(prevIdx, false);
      return;
    }
    const video = document.querySelector("video.html5-main-video");
    if (video) {
      video.currentTime = 0;
      video.play().catch(() => {});
    }
  }

  function togglePlayPause() {
    const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }

  function enforceAutoplayIfFlagged() {
    try {
      const ts = parseInt(sessionStorage.getItem(AUTOPLAY_FLAG_KEY) || "0", 10);
      if (!ts || Date.now() - ts > 15000) return;
      sessionStorage.removeItem(AUTOPLAY_FLAG_KEY);
    } catch {
      return;
    }

    let attempts = 0;
    let showedBlockedHint = false;
    const tryPlay = () => {
      attempts++;
      const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
      if (video) {
        if (video.paused) {
          video.play().catch((err) => {
            if (err?.name === "NotAllowedError" && !showedBlockedHint) {
              showedBlockedHint = true;
              showToast("Browser paused autoplay — press Play once (future skips will autoplay automatically).");
            } else {
              const playBtn = document.querySelector(".ytp-play-button");
              if (playBtn && video.paused) playBtn.click();
            }
          });
        }
        if (!video.paused) return;
      }
      if (attempts < 16) {
        setTimeout(tryPlay, 250);
      }
    };
    setTimeout(tryPlay, 200);
  }

  // -------------------------------------------------------------------------
  // Auto-Disable YouTube's Built-in Shuffle (ON by default, optional toggle)
  // -------------------------------------------------------------------------
  function killYouTubeNativeShuffle() {
    if (!settings.enabled || !settings.autoDisableYtShuffle || !getPlaylistIdFromUrl()) return;

    const selectors = [
      'ytd-playlist-panel-renderer button[aria-label*="Shuffle"]',
      'ytd-playlist-panel-renderer button[aria-label*="shuffle"]',
      '#playlist-action-menu button[aria-label*="Shuffle"]',
      'yt-icon-button[aria-label*="Shuffle"] button',
      'ytm-playlist-panel-renderer button[aria-label*="Shuffle" i]',
      'ytm-playlist-controls button[aria-label*="Shuffle" i]'
    ];

    for (const sel of selectors) {
      const btns = document.querySelectorAll(sel);
      btns.forEach((btn) => {
        const pressed = btn.getAttribute("aria-pressed") === "true";
        const activeClass = btn.classList.contains("style-default-active");
        if (pressed || activeClass) {
          btn.click();
          ytShuffleBlockedCount++;
          showToast("RawShuffle turned off YouTube's built-in shuffle.");
        }
      });
    }
  }

  function triggerEndOfTrackShuffle(video) {
    if (!settings.enabled || isNavigating || !getPlaylistIdFromUrl() || video.loop) return;
    // Pause immediately so YouTube's native ended handler never fires sequential auto-advance
    try {
      video.pause();
    } catch (_) {}
    playNextRandomTrack();
  }

  function attachVideoListeners() {
    const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
    if (!video || video === attachedVideo) return;
    attachedVideo = video;

    video.addEventListener(
      "ended",
      (e) => {
        if (settings.enabled && getPlaylistIdFromUrl() && !video.loop) {
          e.stopImmediatePropagation();
          triggerEndOfTrackShuffle(video);
        }
      },
      true
    );

    // 1.1s threshold safely beats background-tab timeupdate throttling (~1s) and YouTube's auto-advance
    video.addEventListener("timeupdate", () => {
      if (!settings.enabled || isNavigating || !getPlaylistIdFromUrl() || video.loop) return;
      if (video.duration && video.duration > 3 && !video.paused) {
        if (video.duration - video.currentTime <= 1.1) {
          triggerEndOfTrackShuffle(video);
        }
      }
    });
  }

  function interceptYouTubePlayerButtons() {
    document.addEventListener(
      "click",
      (e) => {
        if (!settings.enabled || !getPlaylistIdFromUrl()) return;
        const nextBtn = e.target.closest?.(
          '.ytp-next-button, button[aria-label="Next video"], .player-controls-middle button[aria-label*="Next" i]'
        );
        if (nextBtn) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          playNextRandomTrack();
          return;
        }
        const prevBtn = e.target.closest?.(
          '.ytp-prev-button, button[aria-label="Previous video"], .player-controls-middle button[aria-label*="Previous" i]'
        );
        if (prevBtn) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          playPrevShuffledTrack();
        }
      },
      true
    );

    // Listen for Media Session next/prev actions intercepted by page-bridge.js
    // (covers Chrome Auto Picture-in-Picture miniplayer, Global Media Controls, and media keys)
    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.type !== "RAWSHUFFLE_MEDIA_SESSION_ACTION") return;
      if (!settings.enabled || !getPlaylistIdFromUrl()) return;
      if (data.action === "nexttrack") {
        playNextRandomTrack();
      } else if (data.action === "previoustrack") {
        playPrevShuffledTrack();
      }
    });
  }

  function showToast(message) {
    let toast = document.getElementById("rawshuffle-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "rawshuffle-toast";
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => toast.classList.remove("show"), 3600);
  }

  async function toggleRawShuffle() {
    const newEnabled = !settings.enabled;
    settings.enabled = newEnabled;
    await api.runtime.sendMessage({
      type: "UPDATE_SETTINGS",
      patch: { enabled: newEnabled }
    });

    const pid = getPlaylistIdFromUrl();
    api.runtime.sendMessage({ type: "SET_TAB_BADGE", active: newEnabled && Boolean(pid) }).catch(() => {});

    if (newEnabled && pid) {
      killYouTubeNativeShuffle();
      await indexFullPlaylist(pid);
      if (window.location.pathname === "/playlist" && playlistTracks.length > 0) {
        playNextRandomTrack();
      }
    }
    renderUI();
  }

  function formatNumber(n) {
    return typeof n === "number" ? n.toLocaleString() : String(n);
  }

  async function openPlaylistSearch() {
    const pid = getPlaylistIdFromUrl();
    if (!pid) {
      showToast("Open a YouTube playlist to search songs.");
      return;
    }
    if (playlistTracks.length === 0 || currentPlaylistId !== pid) {
      await indexFullPlaylist(pid);
    }
    if (!playlistTracks.length || !window.RawShuffleSearch) {
      showToast("Playlist tracks are still loading…");
      return;
    }
    window.RawShuffleSearch.open({
      platform: "YouTube Playlist",
      tracks: playlistTracks,
      currentIndex: getCurrentTrackIndex(),
      onSelect: (targetIdx) => {
        const chosen = playlistTracks[targetIdx];
        if (!chosen) return;
        syncManualTrackToHistory();
        jumpToTrackIndex(targetIdx, true);
        showToast(`🔍 #${formatNumber(targetIdx + 1)} / ${formatNumber(playlistTracks.length)} · ${chosen.title}`);
      }
    });
  }


  // -------------------------------------------------------------------------
  // In-Page Settings Modal (for iOS Safari Userscripts & LiveContainer App)
  // -------------------------------------------------------------------------
  function openStandaloneSettings() {
    const existing = document.getElementById("rawshuffle-settings-backdrop");
    if (existing) {
      existing.remove();
      return;
    }

    const backdrop = document.createElement("div");
    backdrop.id = "rawshuffle-settings-backdrop";
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.remove();
    });

    const modal = document.createElement("div");
    modal.id = "rawshuffle-settings-modal";

    const header = document.createElement("div");
    header.className = "rs-search-header";
    const title = document.createElement("div");
    title.style.cssText = "flex:1;font-weight:700;font-size:15px;color:#34d399;";
    title.textContent = "RawShuffle Settings";
    const closeBtn = document.createElement("button");
    closeBtn.className = "rs-search-close";
    closeBtn.textContent = "✕";
    closeBtn.addEventListener("click", () => backdrop.remove());
    header.appendChild(title);
    header.appendChild(closeBtn);
    modal.appendChild(header);

    const body = document.createElement("div");
    body.className = "rs-settings-body";

    const rows = [
      {
        key: "enabled",
        title: "Enable RawShuffle",
        desc: "Use true unbiased CSPRNG shuffling across the entire playlist."
      },
      {
        key: "autoDisableYtShuffle",
        title: "Auto-Disable YouTube Shuffle",
        desc: "Turns off YouTube's built-in shuffle button so it can't hijack playback."
      },
      {
        key: "reduceRepeats",
        title: "Reduce Session Repeats",
        desc: "Makes tracks you already heard this session much less likely to repeat."
      },
      {
        key: "lavaRandEnabled",
        title: "Lava Lamp Randomness",
        desc: "XOR-mixes extra Cloudflare LavaRand entropy with device CSPRNG (instant offline fallback)."
      }
    ];

    rows.forEach((item) => {
      const row = document.createElement("label");
      row.className = "rs-setting-item";

      const txt = document.createElement("div");
      txt.className = "rs-setting-text";
      const t = document.createElement("div");
      t.className = "rs-setting-title";
      t.textContent = item.title;
      const d = document.createElement("div");
      d.className = "rs-setting-desc";
      d.textContent = item.desc;
      txt.appendChild(t);
      txt.appendChild(d);

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "rs-setting-checkbox";
      cb.checked = Boolean(settings[item.key]);
      cb.addEventListener("change", async () => {
        const patch = { [item.key]: cb.checked };
        settings = { ...settings, ...patch };
        await api.runtime.sendMessage({ type: "UPDATE_SETTINGS", patch }).catch(() => {});
        if (item.key === "enabled" && cb.checked) {
          killYouTubeNativeShuffle();
          const pid = getPlaylistIdFromUrl();
          if (pid && playlistTracks.length === 0) indexFullPlaylist(pid);
        }
        renderUI();
      });

      row.appendChild(txt);
      row.appendChild(cb);
      body.appendChild(row);
    });

    const footer = document.createElement("div");
    footer.className = "rs-search-footer";
    footer.textContent = `RawShuffle v1.2.1 · ${lastEntropySource} · ${formatNumber(playlistTracks.length)} tracks loaded`;

    modal.appendChild(body);
    modal.appendChild(footer);
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
  }

  function renderUI(indexingProgress = null) {
    syncMediaSessionState();
    const pid = getPlaylistIdFromUrl();
    let bar = document.getElementById("rawshuffle-bar");

    if (!pid) {
      if (bar) bar.remove();
      api.runtime.sendMessage({ type: "SET_TAB_BADGE", active: false }).catch(() => {});
      return;
    }

    api.runtime.sendMessage({ type: "SET_TAB_BADGE", active: Boolean(settings.enabled) }).catch(() => {});

    const panelHeader =
      document.querySelector("ytd-playlist-panel-renderer #header-contents") ||
      document.querySelector("ytd-playlist-header-renderer .metadata-action-bar");

    if (!bar) {
      bar = document.createElement("div");
      bar.id = "rawshuffle-bar";
    }

    if (panelHeader && bar.parentElement !== panelHeader) {
      bar.classList.remove("rawshuffle-floating");
      panelHeader.appendChild(bar);
    } else if (!panelHeader && bar.parentElement !== document.body) {
      bar.classList.add("rawshuffle-floating");
      document.body.appendChild(bar);
    }

    const total = playlistTracks.length;
    const curIdx = getCurrentTrackIndex();
    const posText =
      curIdx >= 0 && total > 0
        ? `#${formatNumber(curIdx + 1)} / ${formatNumber(total)}`
        : total > 0
        ? `${formatNumber(total)} tracks`
        : "Loading playlist…";

    const mobileCls = isMobileYouTube || window.innerWidth <= 640 ? "rawshuffle-mobile " : "";
    bar.className = `${bar.classList.contains("rawshuffle-floating") ? "rawshuffle-floating " : ""}${mobileCls}${settings.enabled ? "is-active" : "is-inactive"}`;

    let statusLabel = "";
    if (isIndexing) {
      statusLabel = indexingProgress
        ? `Loading playlist (${formatNumber(indexingProgress)} songs found)…`
        : "Loading full playlist…";
    } else if (indexError) {
      statusLabel = `Could not load playlist: ${indexError}`;
    } else if (settings.enabled) {
      statusLabel = isMobileYouTube || window.innerWidth <= 480 ? `RawShuffle · ${posText}` : `RawShuffle is Active · ${posText}`;
    } else {
      statusLabel = `RawShuffle is Off · ${total > 0 ? `${formatNumber(total)} songs ready` : "Click to turn on"}`;
    }

    bar.textContent = "";

    const toggleBtn = document.createElement("button");
    toggleBtn.className = "rs-btn rs-toggle";
    toggleBtn.title = "Turn RawShuffle On or Off";

    const iconSpan = document.createElement("span");
    iconSpan.setAttribute("aria-hidden", "true");
    if (settings.enabled) {
      iconSpan.className = "rs-check";
      iconSpan.textContent = "✓";
    } else {
      iconSpan.className = "rs-dot";
    }

    const labelSpan = document.createElement("span");
    labelSpan.className = "rs-label";
    labelSpan.textContent = statusLabel;

    toggleBtn.appendChild(iconSpan);
    toggleBtn.appendChild(labelSpan);
    bar.appendChild(toggleBtn);

    {
      const controlsDiv = document.createElement("div");
      controlsDiv.className = "rs-controls";

      if (total > 0) {
        const searchBtn = document.createElement("button");
        searchBtn.className = "rs-icon-btn rs-search";
        searchBtn.title = "Search Songs in Playlist";
        searchBtn.textContent = "🔍";
        controlsDiv.appendChild(searchBtn);
      }

      if (settings.enabled) {
        const prevBtn = document.createElement("button");
        prevBtn.className = "rs-icon-btn rs-prev";
        prevBtn.title = "Previous Shuffled Song";
        prevBtn.textContent = "⏮";

        const nextBtn = document.createElement("button");
        nextBtn.className = "rs-icon-btn rs-next";
        nextBtn.title = "Next Random Song";
        nextBtn.textContent = "⏭";

        const refreshBtn = document.createElement("button");
        refreshBtn.className = "rs-icon-btn rs-refresh";
        refreshBtn.title = "Reload Full Playlist List";
        refreshBtn.textContent = "↻";

        controlsDiv.appendChild(prevBtn);
        controlsDiv.appendChild(nextBtn);
        controlsDiv.appendChild(refreshBtn);
      }

      const settingsBtn = document.createElement("button");
      settingsBtn.className = "rs-icon-btn rs-settings";
      settingsBtn.title = "RawShuffle Settings";
      settingsBtn.textContent = "⚙";
      controlsDiv.appendChild(settingsBtn);

      bar.appendChild(controlsDiv);
    }

    bar.querySelector(".rs-toggle")?.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleRawShuffle();
    });
    bar.querySelector(".rs-search")?.addEventListener("click", (e) => {
      e.stopPropagation();
      openPlaylistSearch();
    });
    bar.querySelector(".rs-prev")?.addEventListener("click", (e) => {
      e.stopPropagation();
      playPrevShuffledTrack();
    });
    bar.querySelector(".rs-next")?.addEventListener("click", (e) => {
      e.stopPropagation();
      playNextRandomTrack();
    });
    bar.querySelector(".rs-refresh")?.addEventListener("click", (e) => {
      e.stopPropagation();
      indexFullPlaylist(pid, true);
    });
    bar.querySelector(".rs-settings")?.addEventListener("click", (e) => {
      e.stopPropagation();
      openStandaloneSettings();
    });
  }

  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "SETTINGS_CHANGED") {
      settings = { ...settings, ...msg.settings };
      if (settings.enabled) {
        killYouTubeNativeShuffle();
        const pid = getPlaylistIdFromUrl();
        if (pid && playlistTracks.length === 0) indexFullPlaylist(pid);
      }
      renderUI();
      sendResponse({ ok: true });
      return;
    }

    if (msg?.type === "RAWSHUFFLE_COMMAND") {
      switch (msg.command) {
        case "prev-track":
          playPrevShuffledTrack();
          break;
        case "toggle-pause":
          togglePlayPause();
          break;
        case "next-track":
          if (settings.enabled && getPlaylistIdFromUrl()) {
            playNextRandomTrack();
          } else {
            document.querySelector(".ytp-next-button")?.click();
          }
          break;
        case "toggle-shuffle":
          toggleRawShuffle();
          break;
        case "open-search":
          openPlaylistSearch();
          break;
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg?.type === "GET_PAGE_STATUS") {
      const pid = getPlaylistIdFromUrl();
      const curIdx = getCurrentTrackIndex();
      sendResponse({
        ready: true,
        playlistId: pid,
        enabled: settings.enabled,
        isIndexing,
        totalTracks: playlistTracks.length,
        currentIndex: curIdx >= 0 ? curIdx + 1 : null,
        currentTitle: curIdx >= 0 ? playlistTracks[curIdx]?.title : null,
        uniquePlayedCount: Object.keys(playCounts).length,
        lastEntropySource,
        ytShuffleBlockedCount
      });
    }
  });

  async function handlePageChange() {
    isNavigating = false;
    const pid = getPlaylistIdFromUrl();

    if (pid) {
      if (pid !== currentPlaylistId) {
        playlistTracks = [];
        historyStack = [];
        historyPointer = -1;
        playCounts = {};
      }
      await indexFullPlaylist(pid, false);
      syncManualTrackToHistory();
      if (settings.enabled) {
        killYouTubeNativeShuffle();
      }
    } else {
      currentPlaylistId = null;
      playlistTracks = [];
    }

    attachVideoListeners();
    enforceAutoplayIfFlagged();
    renderUI();
  }

  async function init() {
    injectPageBridge();
    const res = await api.runtime.sendMessage({ type: "GET_SETTINGS" }).catch(() => null);
    if (res?.settings) {
      settings = { ...settings, ...res.settings };
    }

    interceptYouTubePlayerButtons();
    await handlePageChange();

    window.addEventListener("yt-navigate-finish", () => handlePageChange());

    // Fast 500ms URL watcher catches manual track clicks immediately (including YouTube Music)
    let lastObservedUrl = window.location.href;
    let lastObservedVid = getVideoIdFromUrl();
    setInterval(() => {
      const curUrl = window.location.href;
      const curVid = getVideoIdFromUrl(curUrl);
      if (curUrl !== lastObservedUrl || curVid !== lastObservedVid) {
        const pid = getPlaylistIdFromUrl(curUrl);
        lastObservedUrl = curUrl;
        lastObservedVid = curVid;
        isNavigating = false;
        if (pid && pid !== currentPlaylistId) {
          handlePageChange();
        } else {
          syncManualTrackToHistory();
          attachVideoListeners();
          renderUI();
        }
      }
    }, 500);

    setInterval(() => {
      attachVideoListeners();
      syncMediaSessionState();
      if (syncManualTrackToHistory()) {
        renderUI();
      }
      if (settings.enabled && getPlaylistIdFromUrl()) {
        killYouTubeNativeShuffle();
      }
      if (getPlaylistIdFromUrl() && !document.getElementById("rawshuffle-bar")) {
        renderUI();
      }
    }, 1500);

    // 300ms end-of-track watchdog so YouTube's sequential auto-advance never wins
    setInterval(() => {
      if (!settings.enabled || isNavigating || !getPlaylistIdFromUrl()) return;
      const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
      if (!video || video.loop) return;
      if (video.ended || (video.duration > 3 && !video.paused && video.duration - video.currentTime <= 1.2)) {
        triggerEndOfTrackShuffle(video);
      }
    }, 300);
  }

  window.__rawshuffleMobileControl = {
    openSearch: () => openPlaylistSearch(),
    openSettings: () => openStandaloneSettings(),
    toggle: () => toggleRawShuffle(),
    next: () => playNextRandomTrack(),
    prev: () => playPrevShuffledTrack()
  };

  init();
})();

  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
