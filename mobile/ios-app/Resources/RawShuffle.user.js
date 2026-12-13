// ==UserScript==
// @name         RawShuffle — True Random YouTube, YT Music & Spotify Shuffle
// @namespace    https://github.com/ZEKEyo/RawShuffle
// @version      1.4.2
// @description  True unbiased CSPRNG random shuffle for YouTube & YouTube Music playlists of any size (Safari YT Music autoplay & SPA sync, Play/Pause bar, PiP).
// @author       Ezekiel Motz (ZEKEyo)
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @match        https://music.youtube.com/*
// @match        https://open.spotify.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  if (window.__rawshuffleUserscriptLoaded) return;
  window.__rawshuffleUserscriptLoaded = true;

  // 0. Background Visibility Blocker (runs at document-start before YouTube registers pause listeners)
  (() => {
    try {
      Object.defineProperty(document, "hidden", { get: () => false, configurable: true });
      Object.defineProperty(document, "webkitHidden", { get: () => false, configurable: true });
      Object.defineProperty(document, "visibilityState", { get: () => "visible", configurable: true });
      const stopVis = (e) => {
        window.__rsLastBgEventAt = Date.now();
        e.stopImmediatePropagation();
        if (!window.__rsUserPaused) {
          const tryBgResume = () => {
            try { window.__rawshuffleMobileControl?.resumeIfSystemPaused(); } catch (_) {}
          };
          setTimeout(tryBgResume, 80);
          setTimeout(tryBgResume, 300);
          setTimeout(tryBgResume, 720);
        }
      };
      document.addEventListener("visibilitychange", stopVis, true);
      document.addEventListener("webkitvisibilitychange", stopVis, true);
      window.addEventListener("visibilitychange", stopVis, true);
      window.addEventListener("webkitvisibilitychange", stopVis, true);
      window.addEventListener("pagehide", stopVis, true);
      document.addEventListener("freeze", stopVis, true);
    } catch (_) {}
  })();

  function injectStyles() {
    if (document.getElementById("rawshuffle-styles")) return;
    const style = document.createElement("style");
    style.id = "rawshuffle-styles";
    style.textContent = "#rawshuffle-bar {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  margin: 8px 0 4px 0;\n  padding: 6px 10px;\n  border-radius: 10px;\n  font-family: \"Roboto\", \"Inter\", system-ui, -apple-system, sans-serif;\n  font-size: 12px;\n  font-weight: 600;\n  transition: all 0.18s ease;\n  box-sizing: border-box;\n  width: 100%;\n}\n\n#rawshuffle-bar.rawshuffle-floating {\n  position: fixed;\n  bottom: 20px;\n  right: 20px;\n  width: auto;\n  z-index: 99999;\n  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);\n}\n\n#rawshuffle-bar.is-active {\n  background: rgba(16, 185, 129, 0.16);\n  border: 1px solid rgba(16, 185, 129, 0.7);\n  color: #a7f3d0;\n}\n\n#rawshuffle-bar.is-inactive {\n  background: rgba(255, 255, 255, 0.08);\n  border: 1px solid rgba(255, 255, 255, 0.18);\n  color: #e5e7eb;\n}\n\n#rawshuffle-bar .rs-btn {\n  display: inline-flex;\n  align-items: center;\n  gap: 7px;\n  background: transparent;\n  border: none;\n  color: inherit;\n  font: inherit;\n  cursor: pointer;\n  padding: 2px 0;\n  text-align: left;\n}\n\n#rawshuffle-bar .rs-check {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  width: 16px;\n  height: 16px;\n  border-radius: 50%;\n  background: #10b981;\n  color: #052e16;\n  font-size: 11px;\n  font-weight: 800;\n  flex-shrink: 0;\n}\n\n#rawshuffle-bar .rs-dot {\n  width: 9px;\n  height: 9px;\n  border-radius: 50%;\n  background: #6b7280;\n  flex-shrink: 0;\n}\n\n#rawshuffle-bar .rs-controls {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n}\n\n#rawshuffle-bar .rs-icon-btn {\n  background: rgba(255, 255, 255, 0.1);\n  border: 1px solid rgba(255, 255, 255, 0.15);\n  color: #ffffff;\n  border-radius: 6px;\n  padding: 3px 7px;\n  font-size: 12px;\n  cursor: pointer;\n  transition: background 0.15s ease;\n}\n\n#rawshuffle-bar .rs-icon-btn:hover {\n  background: rgba(16, 185, 129, 0.4);\n}\n\n#rawshuffle-toast {\n  position: fixed;\n  bottom: 72px;\n  right: 20px;\n  background: #111827;\n  color: #a7f3d0;\n  border: 1px solid #10b981;\n  padding: 10px 14px;\n  border-radius: 10px;\n  font-family: system-ui, sans-serif;\n  font-size: 13px;\n  font-weight: 500;\n  z-index: 100000;\n  opacity: 0;\n  pointer-events: none;\n  transform: translateY(8px);\n  transition: opacity 0.2s ease, transform 0.2s ease;\n}\n\n#rawshuffle-toast.show {\n  opacity: 1;\n  transform: translateY(0);\n}\n\n#rawshuffle-bar.rawshuffle-spotify-floating {\n  bottom: 102px;\n  right: 20px;\n  backdrop-filter: blur(10px);\n  background: rgba(15, 23, 42, 0.92);\n}\n\n#rawshuffle-bar.rawshuffle-spotify-floating.is-active {\n  background: rgba(6, 46, 32, 0.94);\n  border-color: rgba(16, 185, 129, 0.85);\n}\n\n#rawshuffle-bar.rawshuffle-spotify-floating.is-dragging {\n  transition: none !important;\n  cursor: grabbing;\n  user-select: none;\n  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);\n}\n\n#rawshuffle-bar .rs-drag-handle {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  padding: 2px 4px;\n  margin-right: 2px;\n  border-radius: 5px;\n  color: rgba(226, 232, 240, 0.65);\n  cursor: grab;\n  user-select: none;\n  font-size: 13px;\n  letter-spacing: -2px;\n  line-height: 1;\n  touch-action: none;\n}\n\n#rawshuffle-bar .rs-drag-handle:hover {\n  color: #ffffff;\n  background: rgba(255, 255, 255, 0.1);\n}\n\n#rawshuffle-bar .rs-drag-handle:active {\n  cursor: grabbing;\n}\n\n#rawshuffle-bar .rs-icon-btn.rs-hide:hover {\n  background: rgba(239, 68, 68, 0.45);\n}\n\n/* Instant Playlist Search Modal */\n#rawshuffle-search-backdrop {\n  position: fixed;\n  inset: 0;\n  background: rgba(2, 6, 23, 0.68);\n  backdrop-filter: blur(4px);\n  z-index: 2147483646;\n  display: flex;\n  align-items: flex-start;\n  justify-content: center;\n  padding-top: min(14vh, 110px);\n  font-family: \"Inter\", \"Roboto\", system-ui, -apple-system, sans-serif;\n  box-sizing: border-box;\n}\n\n#rawshuffle-search-modal {\n  width: min(540px, calc(100vw - 32px));\n  max-height: 72vh;\n  background: #0f172a;\n  color: #f8fafc;\n  border: 1px solid rgba(16, 185, 129, 0.6);\n  border-radius: 14px;\n  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72);\n  display: flex;\n  flex-direction: column;\n  overflow: hidden;\n  box-sizing: border-box;\n}\n\n.rs-search-header {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  padding: 12px 14px;\n  border-bottom: 1px solid #1e293b;\n  background: #111827;\n}\n\n.rs-search-icon {\n  font-size: 14px;\n  opacity: 0.8;\n  flex-shrink: 0;\n}\n\n.rs-search-input {\n  flex: 1;\n  min-width: 0;\n  background: transparent;\n  border: none;\n  outline: none;\n  color: #f8fafc;\n  font-size: 14px;\n  font-family: inherit;\n}\n\n.rs-search-input::placeholder {\n  color: #64748b;\n}\n\n.rs-search-count {\n  font-size: 11px;\n  font-weight: 600;\n  color: #94a3b8;\n  background: #1e293b;\n  border: 1px solid #334155;\n  border-radius: 999px;\n  padding: 3px 8px;\n  white-space: nowrap;\n  flex-shrink: 0;\n}\n\n.rs-search-close {\n  background: transparent;\n  border: 1px solid transparent;\n  color: #94a3b8;\n  border-radius: 6px;\n  width: 26px;\n  height: 26px;\n  font-size: 13px;\n  cursor: pointer;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  flex-shrink: 0;\n}\n\n.rs-search-close:hover {\n  background: #1e293b;\n  color: #f8fafc;\n}\n\n.rs-search-results {\n  overflow-y: auto;\n  flex: 1;\n  padding: 6px;\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n\n.rs-search-row {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n  width: 100%;\n  text-align: left;\n  background: transparent;\n  border: 1px solid transparent;\n  border-radius: 8px;\n  padding: 8px 10px;\n  color: #e2e8f0;\n  font-family: inherit;\n  font-size: 13px;\n  cursor: pointer;\n  box-sizing: border-box;\n}\n\n.rs-search-row:hover,\n.rs-search-row.is-selected {\n  background: rgba(16, 185, 129, 0.16);\n  border-color: rgba(16, 185, 129, 0.45);\n  color: #ffffff;\n}\n\n.rs-search-row.is-playing .rs-search-num {\n  color: #34d399;\n}\n\n.rs-search-num {\n  font-family: ui-monospace, monospace;\n  font-size: 11.5px;\n  color: #64748b;\n  min-width: 44px;\n  flex-shrink: 0;\n}\n\n.rs-search-title {\n  flex: 1;\n  min-width: 0;\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n\n.rs-search-now {\n  font-size: 10.5px;\n  font-weight: 700;\n  color: #34d399;\n  background: rgba(16, 185, 129, 0.18);\n  border: 1px solid rgba(16, 185, 129, 0.5);\n  border-radius: 999px;\n  padding: 2px 7px;\n  flex-shrink: 0;\n}\n\n.rs-search-empty {\n  padding: 28px 16px;\n  text-align: center;\n  color: #94a3b8;\n  font-size: 13px;\n}\n\n.rs-search-footer {\n  padding: 8px 14px;\n  font-size: 11px;\n  color: #64748b;\n  border-top: 1px solid #1e293b;\n  background: #111827;\n}\n\n.rs-search-text {\n  flex: 1;\n  min-width: 0;\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n\n.rs-search-sub {\n  font-size: 11.5px;\n  color: #94a3b8;\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n\n.rs-search-row.is-selected .rs-search-sub,\n.rs-search-row:hover .rs-search-sub {\n  color: #cbd5e1;\n}\n\n\n/* Floating Movable Bar for YouTube Music & Optional Desktop YouTube */\n#rawshuffle-bar.rawshuffle-ytmusic-floating,\n#rawshuffle-bar.rawshuffle-yt-floating {\n  position: fixed;\n  bottom: 92px;\n  right: 18px;\n  width: auto;\n  max-width: calc(100vw - 24px);\n  z-index: 2147483000;\n  padding: 7px 11px;\n  border-radius: 12px;\n  backdrop-filter: blur(10px);\n  -webkit-backdrop-filter: blur(10px);\n  background: rgba(15, 23, 42, 0.94);\n  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);\n}\n\n#rawshuffle-bar.rawshuffle-yt-floating {\n  bottom: 24px;\n}\n\n#rawshuffle-bar.rawshuffle-ytmusic-floating.is-active,\n#rawshuffle-bar.rawshuffle-yt-floating.is-active {\n  background: rgba(6, 46, 32, 0.95);\n  border-color: rgba(16, 185, 129, 0.88);\n}\n\n#rawshuffle-bar.rawshuffle-floating.is-dragging {\n  transition: none !important;\n  cursor: grabbing;\n  user-select: none;\n  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.72);\n}\n\n#rawshuffle-bar.rawshuffle-collapsed {\n  padding: 5px 9px !important;\n  gap: 5px !important;\n  border-radius: 999px !important;\n}\n\n#rawshuffle-bar .rs-icon-btn.rs-collapse:hover {\n  background: rgba(239, 68, 68, 0.42);\n}\n\n/* Mobile & LiveContainer Responsive Movable Bar (always shows track # + crisp buttons) */\n#rawshuffle-bar.rawshuffle-floating.rawshuffle-mobile {\n  position: fixed;\n  right: 10px;\n  left: auto;\n  bottom: calc(64px + env(safe-area-inset-bottom, 0px));\n  width: fit-content;\n  max-width: calc(100vw - 16px);\n  z-index: 2147483000;\n  padding: 6px 8px;\n  gap: 5px;\n  border-radius: 14px;\n  background: rgba(15, 23, 42, 0.95);\n  backdrop-filter: blur(10px);\n  -webkit-backdrop-filter: blur(10px);\n  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.6);\n  font-size: 12px;\n}\n\n#rawshuffle-bar.rawshuffle-floating.rawshuffle-mobile.is-active {\n  background: rgba(6, 46, 32, 0.96);\n  border-color: rgba(16, 185, 129, 0.9);\n}\n\n#rawshuffle-bar.rawshuffle-mobile .rs-drag-handle {\n  padding: 4px 3px;\n  margin-right: 0;\n  font-size: 14px;\n  min-width: 18px;\n  min-height: 28px;\n  touch-action: none;\n}\n\n#rawshuffle-bar.rawshuffle-mobile .rs-btn {\n  gap: 5px;\n  min-height: 30px;\n  flex-shrink: 0;\n}\n\n#rawshuffle-bar.rawshuffle-mobile .rs-pos-compact {\n  white-space: nowrap;\n  flex-shrink: 0;\n  font-variant-numeric: tabular-nums;\n  font-size: 12px;\n  font-weight: 700;\n}\n\n#rawshuffle-bar.rawshuffle-mobile .rs-controls {\n  gap: 3px;\n  flex-shrink: 0;\n}\n\n#rawshuffle-bar.rawshuffle-mobile .rs-icon-btn {\n  min-width: 27px;\n  min-height: 29px;\n  padding: 3px 4px;\n  font-size: 12px;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  border-radius: 8px;\n  flex-shrink: 0;\n}\n\n@media (max-width: 640px) {\n  #rawshuffle-toast {\n    left: 12px;\n    right: 12px;\n    bottom: calc(114px + env(safe-area-inset-bottom, 0px));\n    text-align: center;\n  }\n\n  #rawshuffle-search-backdrop {\n    padding-top: max(16px, env(safe-area-inset-top, 16px));\n  }\n\n  #rawshuffle-search-modal {\n    width: calc(100vw - 20px);\n    max-height: 80vh;\n  }\n\n  /* 16px prevents iOS Safari automatic viewport zoom on input focus */\n  .rs-search-input {\n    font-size: 16px;\n  }\n\n  .rs-search-row {\n    padding: 11px 12px;\n    font-size: 14px;\n  }\n\n  .rs-search-close {\n    width: 34px;\n    height: 34px;\n    font-size: 15px;\n  }\n}\n\n/* Standalone Userscript / iOS App / Android App Settings Modal */\n#rawshuffle-settings-backdrop {\n  position: fixed;\n  inset: 0;\n  background: rgba(2, 6, 23, 0.72);\n  backdrop-filter: blur(4px);\n  -webkit-backdrop-filter: blur(4px);\n  z-index: 2147483647;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  padding: 16px;\n  font-family: \"Inter\", \"Roboto\", system-ui, -apple-system, sans-serif;\n  box-sizing: border-box;\n}\n#rawshuffle-settings-modal {\n  width: min(440px, calc(100vw - 24px));\n  background: #0f172a;\n  color: #f8fafc;\n  border: 1px solid rgba(16, 185, 129, 0.65);\n  border-radius: 14px;\n  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.75);\n  overflow: hidden;\n  box-sizing: border-box;\n}\n.rs-settings-body {\n  padding: 12px 14px;\n  display: flex;\n  flex-direction: column;\n  gap: 12px;\n}\n.rs-setting-item {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 12px;\n  cursor: pointer;\n}\n.rs-setting-text { flex: 1; min-width: 0; }\n.rs-setting-title { font-size: 14px; font-weight: 600; color: #f8fafc; }\n.rs-setting-desc { font-size: 12px; color: #94a3b8; margin-top: 2px; line-height: 1.35; }\n.rs-setting-checkbox { width: 22px; height: 22px; accent-color: #10b981; flex-shrink: 0; }\n.rs-settings-actions {\n  display: flex;\n  gap: 6px;\n  padding-top: 6px;\n  border-top: 1px solid #1e293b;\n}\n.rs-action-btn {\n  flex: 1;\n  background: #1e293b;\n  color: #e2e8f0;\n  border: 1px solid #334155;\n  border-radius: 8px;\n  padding: 9px 8px;\n  font-size: 12px;\n  font-weight: 600;\n  cursor: pointer;\n  white-space: nowrap;\n}\n.rs-action-pip {\n  background: rgba(16, 185, 129, 0.2);\n  border-color: rgba(16, 185, 129, 0.6);\n  color: #6ee7b7;\n}\n#rawshuffle-bar.rawshuffle-spotify-app-zoom {\n  transform: scale(1.55);\n  transform-origin: bottom right;\n  bottom: 126px;\n  right: 16px;\n}\n#rawshuffle-settings-backdrop.rawshuffle-app-zoom #rawshuffle-settings-modal {\n  transform: scale(1.38);\n  transform-origin: center;\n}\n.rs-ios-sp-note {\n  font-size: 11.5px;\n  line-height: 1.4;\n  color: #fcd34d;\n  background: rgba(245, 158, 11, 0.12);\n  border: 1px solid rgba(245, 158, 11, 0.38);\n  border-radius: 8px;\n  padding: 8px 10px;\n}\n";
    (document.head || document.documentElement).appendChild(style);
  }
  if (document.head || document.documentElement) injectStyles();
  document.addEventListener("DOMContentLoaded", injectStyles, { once: true });

  const SETTINGS_KEY = "rawshuffle_standalone_settings_v1";
  const DEFAULT_SETTINGS = {
    enabled: false,
    autoDisableYtShuffle: true,
    reduceRepeats: false,
    lavaRandEnabled: false,
    ytBarFloating: false,
    spotifyEnabled: true,
    spotifyBarHidden: false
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
      onMessage: { addListener: (fn) => listeners.push(fn) },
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

// === RawShuffle CSPRNG Engine (Shared) ===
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


// === RawShuffle Instant Playlist Search (Shared) ===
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


// === RawShuffle Universal Keyboard & Mouse Hotkeys (Shared) ===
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


// === RawShuffle Page Bridge (YouTube & YT Music) ===
if (window.location.hostname === "www.youtube.com" || window.location.hostname === "m.youtube.com" || window.location.hostname === "music.youtube.com") {
/**
 * RawShuffle Page Bridge (runs in YouTube / YT Music MAIN world at document_start)
 * 1. Triggers clean native SPA navigation on YouTube & YouTube Music. On music.youtube.com,
 *    uses a unique RDAMVM<videoId> watchEndpoint so ytmusic-app ALWAYS refreshes player-page
 *    metadata, album artwork, ambient color, lyrics, and Song/Video counterpart controls
 *    instead of freezing on a stale playlist queue item.
 * 2. Preserves the user's explicit Song vs Video preference across skips:
 *    - When Video is selected, plays Video if available (with Video highlighted), gracefully
 *      shows Song (with Song highlighted & thumbnail) on audio-only tracks, and automatically
 *      resumes Video on the next track that has one.
 *    - When Song is explicitly selected, stays on Song until Video is explicitly pressed.
 * 3. Guarantees Song/Video toggle highlight accuracy and provides a zero-black-screen
 *    thumbnail fallback whenever audio is playing with no video stream and missing cover art.
 * 4. Exposes synchronous window.__rawshuffleDirectNavigate so Safari keeps autoplay unlocked.
 * 5. Hooks MediaSession.prototype.setActionHandler AND player.nextVideo/previousVideo.
 */
(() => {
  if (window.__rawshuffleBridgeReady) return;
  window.__rawshuffleBridgeReady = true;

  const AV_PREF_KEY = "rawshuffle_ytm_av_pref_v1";

  let rawshuffleActive = false;
  let suppressBeforeUnloadUntil = 0;
  let navAttemptToken = 0;
  let lastReportedVideoId = null;
  let lastInterceptedPlayerSkipAt = 0;
  let ytmCoalesceTimer = null;
  let lastYtmDispatchAt = 0;
  let ytmNavInFlight = false;
  let lastYtmTarget = null; // { videoId, playlistId, index, title, artist, thumbnail, musicVideoType, dispatchedAt }
  const recentSkippedTitles = [];
  let driftMismatchStreak = 0;
  let lastAutoHealedKey = "";
  let popstateRecoveryTimer = null;
  let userTouchedYtmTabAt = 0;
  let userTouchedAvToggleAt = 0;
  let lastDesyncResyncAt = 0;
  let avCounterpartSwapWindowUntil = 0;
  let avCounterpartSourceVid = null;
  let preferredAvMode = null; // "video" | "song" | null
  let activeAvObserver = null;
  let avVerifiedForToken = -1;
  let avSwitchAttemptsForToken = 0;
  let avLastSwitchAttemptAt = 0;
  let userManualSeekAt = 0;
  let startZeroGuard = null; // { token, targetVid, beforeVid, startedAt, expiresAt, seeksDone }

  try {
    const savedPref = sessionStorage.getItem(AV_PREF_KEY);
    if (savedPref === "video" || savedPref === "song") {
      preferredAvMode = savedPref;
    }
  } catch (_) {}

  function setPreferredAvMode(mode) {
    if (mode !== "video" && mode !== "song") return;
    preferredAvMode = mode;
    try {
      sessionStorage.setItem(AV_PREF_KEY, mode);
    } catch (_) {}
  }

  const INTERCEPTED_ACTIONS = new Set(["nexttrack", "previoustrack"]);
  const nativeHandlers = { nexttrack: null, previoustrack: null };

  // Capture-phase beforeunload guard registered at document_start
  window.addEventListener(
    "beforeunload",
    (e) => {
      if (Date.now() < suppressBeforeUnloadUntil) {
        e.stopImmediatePropagation();
      }
    },
    true
  );

  function getLivePlayer() {
    try {
      const mp = document.getElementById("movie_player");
      if (mp && (typeof mp.getVideoData === "function" || typeof mp.playVideo === "function")) {
        return mp;
      }
      const ytmPlayer = document.querySelector("ytmusic-player");
      if (ytmPlayer?.playerApi && typeof ytmPlayer.playerApi.getVideoData === "function") {
        return ytmPlayer.playerApi;
      }
      const ytdPlayer = document.querySelector("ytd-player");
      const p = ytdPlayer && typeof ytdPlayer.getPlayer === "function" ? ytdPlayer.getPlayer() : null;
      if (p && typeof p.getVideoData === "function") return p;
    } catch (_) {}
    return null;
  }

  function getLivePlayerData() {
    try {
      const p = getLivePlayer();
      const vd = p && typeof p.getVideoData === "function" ? p.getVideoData() : null;
      if (vd && typeof vd === "object") return vd;
      const ytmPlayer = document.querySelector("ytmusic-player");
      const respDetails = ytmPlayer?.getPlayerResponse?.()?.videoDetails;
      if (respDetails && typeof respDetails === "object") {
        return {
          video_id: respDetails.videoId,
          title: respDetails.title,
          author: respDetails.author
        };
      }
    } catch (_) {}
    return null;
  }

  function getLivePlayerVideoId() {
    try {
      const vd = getLivePlayerData();
      if (vd && typeof vd.video_id === "string" && vd.video_id.length === 11) {
        return vd.video_id;
      }
      const p = getLivePlayer();
      if (p && typeof p.getVideoUrl === "function") {
        const u = new URL(p.getVideoUrl());
        const v = u.searchParams.get("v");
        if (v && v.length === 11) return v;
      }
    } catch (_) {}
    return null;
  }

  function getLivePlayerState() {
    try {
      const p = getLivePlayer();
      if (p && typeof p.getPlayerState === "function") {
        return p.getPlayerState(); // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
      }
    } catch (_) {}
    return null;
  }

  function normalizeTitle(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  function titlesMatchLoose(a, b) {
    const na = normalizeTitle(a);
    const nb = normalizeTitle(b);
    if (!na || !nb) return false;
    return na === nb || na.includes(nb) || nb.includes(na);
  }

  function rememberSkippedTitle(t) {
    const norm = normalizeTitle(t);
    if (!norm) return;
    const existing = recentSkippedTitles.indexOf(norm);
    if (existing >= 0) recentSkippedTitles.splice(existing, 1);
    recentSkippedTitles.push(norm);
    if (recentSkippedTitles.length > 6) recentSkippedTitles.shift();
  }

  function isRecentlySkippedTitle(curTitle, expectedTitle) {
    const curNorm = normalizeTitle(curTitle);
    const expNorm = normalizeTitle(expectedTitle);
    if (!curNorm) return false;
    if (expNorm && titlesMatchLoose(curNorm, expNorm)) return false;
    return recentSkippedTitles.some((oldNorm) => oldNorm === curNorm);
  }

  function getDisplayedTrackTitle() {
    try {
      if (window.location.hostname === "music.youtube.com") {
        const selectors = [
          "ytmusic-player-page .song-title",
          "ytmusic-player-page .title.ytmusic-player-page",
          "ytmusic-player-page #song-title",
          "ytmusic-player-page yt-formatted-string.title",
          "ytmusic-player-controls yt-formatted-string.title",
          "ytmusic-player-controls .title",
          "ytmusic-player-bar yt-formatted-string.title",
          "ytmusic-player-bar .content-info-wrapper .title",
          "ytmusic-player-bar .title",
          "ytmusic-player-page h2.title",
          "ytmusic-player-page [class*='song-title']"
        ];
        let firstNonEmpty = "";
        for (const sel of selectors) {
          const el = document.querySelector(sel);
          const t = el?.textContent?.trim();
          if (!t) continue;
          if (!firstNonEmpty) firstNonEmpty = t;
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) return t;
        }
        return firstNonEmpty;
      }
      if (window.location.hostname === "m.youtube.com") {
        return (
          document.querySelector("h2.slim-video-information-title, .slim-video-metadata-header h2, ytm-slim-video-metadata-section-renderer h2")?.textContent?.trim() ||
          document.title ||
          ""
        );
      }
      return document.querySelector("ytd-watch-metadata h1, #title h1")?.textContent?.trim() || document.title || "";
    } catch (_) {
      return "";
    }
  }

  // Non-destructive in-place metadata patcher for rare frozen title text
  function syncStuckYtmMetadataUi(targetTitle, targetArtist) {
    try {
      if (window.location.hostname !== "music.youtube.com") return false;
      const vd = getLivePlayerData();
      const realTitle = (targetTitle || vd?.title || "").trim();
      const realArtist = (targetArtist || vd?.author || "").replace(/\s*-\s*Topic$/i, "").trim();
      if (!realTitle) return false;

      const applyText = (el, text) => {
        if (!el || !text) return;
        const cur = (el.textContent || "").trim();
        if (titlesMatchLoose(cur, text)) return;
        try {
          if ("text" in el && el.tagName?.toLowerCase() === "yt-formatted-string") {
            el.text = { runs: [{ text }] };
          }
        } catch (_) {}
        if ((el.textContent || "").trim() !== text) {
          el.textContent = text;
        }
      };

      const titleSelectors = [
        "ytmusic-player-page .song-title",
        "ytmusic-player-page .title.ytmusic-player-page",
        "ytmusic-player-page #song-title",
        "ytmusic-player-page yt-formatted-string.title",
        "ytmusic-player-bar yt-formatted-string.title",
        "ytmusic-player-bar .content-info-wrapper .title"
      ];
      titleSelectors.forEach((sel) => {
        document.querySelectorAll(sel).forEach((el) => {
          if (el.closest("ytmusic-player-queue-item, ytmusic-responsive-list-item-renderer")) return;
          applyText(el, realTitle);
        });
      });

      if (realArtist) {
        const artistSelectors = [
          "ytmusic-player-page .byline.ytmusic-player-page",
          "ytmusic-player-page .subtitle.ytmusic-player-page",
          "ytmusic-player-page yt-formatted-string.byline",
          "ytmusic-player-bar .byline.ytmusic-player-bar",
          "ytmusic-player-bar yt-formatted-string.byline"
        ];
        artistSelectors.forEach((sel) => {
          document.querySelectorAll(sel).forEach((el) => {
            if (el.closest("ytmusic-player-queue-item, ytmusic-responsive-list-item-renderer")) return;
            const cur = (el.textContent || "").trim();
            if (!cur || !titlesMatchLoose(cur, realArtist)) {
              applyText(el, realArtist);
            }
          });
        });
      }

      try {
        document.title = `${realTitle} - YouTube Music`;
      } catch (_) {}

      try {
        if (navigator.mediaSession && typeof MediaMetadata !== "undefined") {
          const prevMeta = navigator.mediaSession.metadata;
          navigator.mediaSession.metadata = new MediaMetadata({
            title: realTitle,
            artist: realArtist || prevMeta?.artist || "YouTube Music",
            album: prevMeta?.album || "",
            artwork: prevMeta?.artwork || []
          });
        }
      } catch (_) {}
      return true;
    } catch (_) {
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // YouTube Music Song / Video Toggle & Fallback Artwork Helpers
  // ---------------------------------------------------------------------------
  function getYtmAvToggleState() {
    try {
      const allToggles = Array.from(document.querySelectorAll("ytmusic-av-toggle"));
      const toggle = allToggles.find((t) => {
        const r = t.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }) || allToggles[0] || null;
      if (!toggle) {
        return {
          exists: false,
          toggle: null,
          mode: null,
          rawPlaybackMode: "",
          toggleDisabled: true,
          canSwitchToVideo: false,
          canSwitchToSong: false,
          videoBtn: null,
          songBtn: null
        };
      }

      const rawPlaybackMode = String(toggle.getAttribute("playback-mode") || toggle.playbackMode || "").toUpperCase();
      const toggleDisabled =
        toggle.hasAttribute("toggle-disabled") ||
        toggle.getAttribute("aria-disabled") === "true" ||
        Boolean(toggle.toggleDisabled);

      const videoBtn =
        toggle.querySelector(".video-button") ||
        toggle.querySelector('button[aria-label="Video" i], [role="button"][aria-label="Video" i]');
      const songBtn =
        toggle.querySelector(".song-button") ||
        toggle.querySelector('button[aria-label="Song" i], [role="button"][aria-label="Song" i]');

      const isBtnDisabled = (btn) => {
        if (!btn) return true;
        return (
          btn.disabled === true ||
          btn.hasAttribute("disabled") ||
          btn.getAttribute("aria-disabled") === "true" ||
          btn.classList.contains("disabled")
        );
      };

      const isBtnActive = (btn) => {
        if (!btn) return false;
        return (
          btn.getAttribute("aria-pressed") === "true" ||
          btn.getAttribute("aria-selected") === "true" ||
          btn.hasAttribute("checked") ||
          btn.hasAttribute("selected") ||
          btn.classList.contains("selected") ||
          btn.classList.contains("iron-selected")
        );
      };

      let mode = null;
      if (rawPlaybackMode.includes("OMV") || rawPlaybackMode.includes("VIDEO")) {
        mode = "video";
      } else if (rawPlaybackMode.includes("ATV") || rawPlaybackMode.includes("SONG")) {
        mode = "song";
      } else if (isBtnActive(videoBtn)) {
        mode = "video";
      } else if (isBtnActive(songBtn)) {
        mode = "song";
      }

      const canSwitchToVideo = Boolean(
        !toggleDisabled &&
        videoBtn &&
        !isBtnDisabled(videoBtn) &&
        videoBtn.getBoundingClientRect().width > 0
      );

      const canSwitchToSong = Boolean(
        !toggleDisabled &&
        songBtn &&
        !isBtnDisabled(songBtn) &&
        songBtn.getBoundingClientRect().width > 0
      );

      return {
        exists: true,
        toggle,
        mode,
        rawPlaybackMode,
        toggleDisabled,
        canSwitchToVideo,
        canSwitchToSong,
        videoBtn,
        songBtn
      };
    } catch (_) {
      return {
        exists: false,
        toggle: null,
        mode: null,
        rawPlaybackMode: "",
        toggleDisabled: true,
        canSwitchToVideo: false,
        canSwitchToSong: false,
        videoBtn: null,
        songBtn: null
      };
    }
  }

  function detectAvToggleButtonKind(path) {
    let insideToggle = false;
    let kind = null;
    for (const n of path) {
      if (!n || n.nodeType !== 1) continue;
      const tag = (n.tagName || "").toLowerCase();
      if (tag === "ytmusic-av-toggle") {
        insideToggle = true;
      }
      const cls = n.classList;
      const aria = (n.getAttribute?.("aria-label") || "").trim().toLowerCase();
      const txt = (n.textContent || "").trim().toLowerCase();
      if (!kind) {
        if (cls?.contains("video-button") || aria === "video" || txt === "video") {
          kind = "video";
        } else if (cls?.contains("song-button") || aria === "song" || txt === "song") {
          kind = "song";
        }
      }
    }
    if (insideToggle && kind) return kind;
    if (insideToggle) return "unknown";
    return null;
  }

  // Ensures <ytmusic-av-toggle> ALWAYS shows the active highlight pill (Song or Video)
  // without ever falsely writing OMV_PREFERRED while a new track is still hydrating!
  function ensureAvToggleHighlight() {
    try {
      if (window.location.hostname !== "music.youtube.com") return;
      if (ytmNavInFlight || Date.now() - lastYtmDispatchAt < 1400) return;
      const av = getYtmAvToggleState();
      if (!av.exists || !av.toggle) return;

      const curTitle = getDisplayedTrackTitle();
      if (!curTitle && av.toggleDisabled) return;

      const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
      const hasWidescreenVideo = Boolean(
        video && video.videoWidth > 0 && video.videoHeight > 0 && (video.videoWidth / video.videoHeight) > 1.15
      );
      const attr = String(av.toggle.getAttribute("playback-mode") || "").toUpperCase();

      if (attr !== "OMV_PREFERRED" && attr !== "ATV_PREFERRED") {
        // Only infer missing attribute when toggle is genuinely settled
        const inferred = hasWidescreenVideo ? "OMV_PREFERRED" : "ATV_PREFERRED";
        av.toggle.setAttribute("playback-mode", inferred);
        try {
          if ("playbackMode" in av.toggle) av.toggle.playbackMode = inferred;
        } catch (_) {}
      } else if (hasWidescreenVideo && attr === "ATV_PREFERRED" && av.toggleDisabled) {
        // Pure UGC video track whose toggle is disabled should highlight Video
        av.toggle.setAttribute("playback-mode", "OMV_PREFERRED");
      }
    } catch (_) {}
  }

  function clickAvToggleButtonRobust(btn, attemptNum) {
    if (!btn) return;
    try {
      btn.click();
    } catch (_) {}
    if (attemptNum >= 2) {
      // Secondary Polymer-friendly composed click + nested button fallback if simple .click() was dropped
      try {
        btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
      } catch (_) {}
      try {
        const inner = btn.querySelector("button, [role='button'], span, div");
        if (inner && inner !== btn) inner.click();
      } catch (_) {}
    }
  }

  function clearFallbackArtwork() {
    try {
      const existing = document.getElementById("rawshuffle-fallback-art");
      if (existing) existing.remove();
    } catch (_) {}
  }

  function hasVisibleNativeArtworkOrVideo() {
    try {
      const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
      if (video && video.videoWidth > 0 && video.videoHeight > 0) {
        const vr = video.getBoundingClientRect();
        if (vr.width > 40 && vr.height > 40) return true;
      }
      const imgs = document.querySelectorAll(
        "ytmusic-player #song-image img, ytmusic-player yt-img-shadow img, #song-image img"
      );
      for (const img of imgs) {
        if (img.id === "rawshuffle-fallback-art") continue;
        if (!img.complete || img.naturalWidth <= 0) continue;
        const r = img.getBoundingClientRect();
        if (r.width <= 40 || r.height <= 40) continue;
        const cs = window.getComputedStyle(img);
        if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity || "1") < 0.2) {
          continue;
        }
        return true;
      }
    } catch (_) {}
    return false;
  }

  // Zero-Black-Screen Fallback: if a track is playing with no video stream and YT Music
  // failed to paint its cover thumbnail, display the track's thumbnail cleanly inside ytmusic-player.
  function ensureVisibleArtworkFallback(fallbackThumbUrl, curVid) {
    try {
      if (window.location.hostname !== "music.youtube.com") return;
      if (hasVisibleNativeArtworkOrVideo()) {
        clearFallbackArtwork();
        return;
      }
      const playerHost = document.querySelector("ytmusic-player");
      if (!playerHost) return;
      const pr = playerHost.getBoundingClientRect();
      if (pr.width < 60 || pr.height < 60) return;

      const thumbUrl =
        fallbackThumbUrl ||
        (curVid && curVid.length === 11 ? `https://i.ytimg.com/vi/${curVid}/hqdefault.jpg` : "");
      if (!thumbUrl) return;

      let img = document.getElementById("rawshuffle-fallback-art");
      if (!img) {
        img = document.createElement("img");
        img.id = "rawshuffle-fallback-art";
        img.alt = "Track artwork";
        img.style.cssText =
          "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:8px;z-index:2;pointer-events:none;background:#0f172a;";
        const cs = window.getComputedStyle(playerHost);
        if (cs.position === "static") playerHost.style.position = "relative";
        playerHost.appendChild(img);
      }
      if (img.src !== thumbUrl) {
        img.src = thumbUrl;
      }
    } catch (_) {}
  }

  function getYtmPlayerPageTabs() {
    try {
      const page = document.querySelector("ytmusic-player-page");
      if (!page) return null;
      return (
        page.querySelector("tp-yt-paper-tabs#tabs") ||
        page.querySelector("tp-yt-paper-tabs") ||
        page.querySelector("#tabs")
      );
    } catch (_) {
      return null;
    }
  }

  function getYtmSelectedTabIndex() {
    try {
      const tabs = getYtmPlayerPageTabs();
      if (!tabs) return 0;
      const sel = Number(tabs.selected);
      if (Number.isFinite(sel) && sel >= 0) return sel;
      const tabEls = Array.from(tabs.querySelectorAll("tp-yt-paper-tab"));
      const idx = tabEls.findIndex((t) => t.classList.contains("iron-selected") || t.getAttribute("aria-selected") === "true");
      return idx >= 0 ? idx : 0;
    } catch (_) {
      return 0;
    }
  }

  function selectYtmPlayerPageTab(targetIdx) {
    try {
      const tabs = getYtmPlayerPageTabs();
      if (!tabs) return false;
      const tabEls = Array.from(tabs.querySelectorAll("tp-yt-paper-tab"));
      const target = tabEls[targetIdx];
      if (!target) return false;
      if (target.hasAttribute("disabled") || target.getAttribute("aria-disabled") === "true") {
        return false;
      }
      if (getYtmSelectedTabIndex() === targetIdx) return true;
      target.click();
      return true;
    } catch (_) {
      return false;
    }
  }

  // Wrap player.nextVideo / player.previousVideo so YT Music's internal player bar & Polymer tap handlers
  // cannot bypass RawShuffle and advance sequentially
  function hookLivePlayerMethods() {
    try {
      const p = getLivePlayer();
      if (!p || p.__rawshufflePlayerHooked) return;
      p.__rawshufflePlayerHooked = true;

      if (typeof p.nextVideo === "function") {
        const origNext = p.nextVideo.bind(p);
        p.nextVideo = function rawshuffleNextVideo(...args) {
          if (rawshuffleActive) {
            const now = Date.now();
            if (now - lastInterceptedPlayerSkipAt > 300) {
              lastInterceptedPlayerSkipAt = now;
              window.postMessage({ type: "RAWSHUFFLE_MEDIA_SESSION_ACTION", action: "nexttrack" }, "*");
            }
            return;
          }
          return origNext(...args);
        };
      }

      if (typeof p.previousVideo === "function") {
        const origPrev = p.previousVideo.bind(p);
        p.previousVideo = function rawshufflePrevVideo(...args) {
          if (rawshuffleActive) {
            const now = Date.now();
            if (now - lastInterceptedPlayerSkipAt > 300) {
              lastInterceptedPlayerSkipAt = now;
              window.postMessage({ type: "RAWSHUFFLE_MEDIA_SESSION_ACTION", action: "previoustrack" }, "*");
            }
            return;
          }
          return origPrev(...args);
        };
      }
    } catch (_) {}
  }

  function forceUnmutePlayer() {
    try {
      const p = getLivePlayer();
      if (p) {
        if (typeof p.unMute === "function") p.unMute();
        if (typeof p.getVolume === "function" && typeof p.setVolume === "function") {
          const vol = p.getVolume();
          if (typeof vol === "number" && vol <= 0) p.setVolume(100);
        }
      }
    } catch (_) {}

    try {
      const videos = document.querySelectorAll("video");
      videos.forEach((video) => {
        if (video.muted) video.muted = false;
        if (video.volume === 0) video.volume = 1.0;
        if (video.hasAttribute("disablepictureinpicture")) {
          video.removeAttribute("disablepictureinpicture");
        }
        try {
          if (video.disablePictureInPicture) video.disablePictureInPicture = false;
        } catch (_) {}
      });
    } catch (_) {}

    try {
      const unmuteSelectors = [
        "button.ytp-unmute",
        ".ytp-unmute",
        ".ytp-unmute-inner",
        'button[aria-label="Unmute"]',
        'button[aria-label="Tap to unmute"]',
        'button[aria-label*="Unmute" i]',
        ".ytm-mute-button"
      ];
      for (const sel of unmuteSelectors) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          el.click();
          break;
        }
      }
    } catch (_) {}
  }

  function forcePlayUnmuted() {
    if (window.__rsUserPaused) return;
    forceUnmutePlayer();
    const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
    const state = getLivePlayerState();
    if (state === 1 && video && !video.paused) return;
    if (state === 3 && (!video || !video.paused || video.readyState < 2)) return;
    try {
      const p = getLivePlayer();
      if (p && typeof p.playVideo === "function") {
        p.playVideo();
      }
    } catch (_) {}
    try {
      if (video && video.paused) {
        const pr = video.play();
        if (pr && typeof pr.catch === "function") pr.catch(() => {});
      }
    } catch (_) {}
  }

  function forceSeekToZero() {
    try {
      const p = getLivePlayer();
      if (p && typeof p.seekTo === "function") {
        p.seekTo(0, true);
      }
    } catch (_) {}
    try {
      const v = document.querySelector("video.html5-main-video") || document.querySelector("video");
      if (v && Number.isFinite(v.currentTime) && v.currentTime > 0.25) {
        v.currentTime = 0;
      }
    } catch (_) {}
  }

  let bridgeWatchedVideo = null;

  function ensureBridgeVideoZeroListeners() {
    try {
      const v = document.querySelector("video.html5-main-video") || document.querySelector("video");
      if (!v) return;
      if (v === bridgeWatchedVideo && document.contains(bridgeWatchedVideo)) return;
      bridgeWatchedVideo = v;
      const onMediaTick = () => {
        if (startZeroGuard) {
          enforceStartZeroIfNeeded();
        }
      };
      ["loadedmetadata", "loadeddata", "canplay", "playing", "seeked", "timeupdate"].forEach((evt) => {
        v.addEventListener(evt, onMediaTick, true);
      });
    } catch (_) {}
  }

  function getCurrentPlaybackSeconds() {
    const v = document.querySelector("video.html5-main-video") || document.querySelector("video");
    const p = getLivePlayer();
    try {
      if (v && Number.isFinite(v.currentTime) && v.readyState >= 1) return v.currentTime;
      if (p && typeof p.getCurrentTime === "function") {
        const t = Number(p.getCurrentTime());
        if (Number.isFinite(t)) return t;
      }
      if (v && Number.isFinite(v.currentTime)) return v.currentTime;
    } catch (_) {}
    return 0;
  }

  function armStartZeroGuard(token, targetVid, beforeVid) {
    const now = Date.now();
    startZeroGuard = {
      token,
      targetVid,
      beforeVid: beforeVid || null,
      startedAt: now,
      swapStartedAt: 0,
      timeBeforeSwap: 0,
      expiresAt: now + 8500,
      seeksDone: 0,
      lastSeekAt: 0
    };
    ensureBridgeVideoZeroListeners();
  }

  // Called whenever RawShuffle AUTOMATICALLY switches Song <-> Video on a freshly skipped track:
  // refreshes the 0:00 guard window so if the OMV Video counterpart has a saved mid-song resume
  // offset (e.g. 0:49 from earlier in the session), it snaps cleanly back to 0:00 when loaded!
  function extendStartZeroGuardForAutoSwap(token, targetVid) {
    const now = Date.now();
    if (userManualSeekAt > lastYtmDispatchAt || userTouchedAvToggleAt > lastYtmDispatchAt) {
      return;
    }
    const curSec = getCurrentPlaybackSeconds();
    const safeBeforeSwap = curSec > 0 && curSec < 6 ? curSec : 0;
    if (startZeroGuard && startZeroGuard.token === token) {
      startZeroGuard.swapStartedAt = now;
      startZeroGuard.timeBeforeSwap = safeBeforeSwap;
      startZeroGuard.expiresAt = Math.max(startZeroGuard.expiresAt, now + 7500);
      startZeroGuard.seeksDone = 0;
    } else {
      startZeroGuard = {
        token,
        targetVid: targetVid || getLivePlayerVideoId() || "",
        beforeVid: null,
        startedAt: lastYtmDispatchAt || now,
        swapStartedAt: now,
        timeBeforeSwap: safeBeforeSwap,
        expiresAt: now + 7500,
        seeksDone: 0,
        lastSeekAt: 0
      };
    }
    ensureBridgeVideoZeroListeners();

    const checkDelays = [280, 750, 1350, 2100, 3000, 4200];
    checkDelays.forEach((d) => {
      setTimeout(() => {
        if (token !== navAttemptToken) return;
        enforceStartZeroIfNeeded();
      }, d);
    });
  }

  // Snaps watch-history / cached mid-song timestamps back to 0:00 after a RawShuffle skip
  // (including after automatic Song -> Video counterpart swaps), while NEVER restarting a track
  // that played legitimately from 0:00 and staying hands-off on manual scrubs or manual Song/Video taps!
  function enforceStartZeroIfNeeded() {
    if (!startZeroGuard) return false;
    const g = startZeroGuard;
    const now = Date.now();
    if (g.token !== navAttemptToken || now > g.expiresAt || g.seeksDone >= 6) {
      startZeroGuard = null;
      return false;
    }
    if (userManualSeekAt > g.startedAt || userTouchedAvToggleAt > g.startedAt) {
      startZeroGuard = null;
      return false;
    }
    if (now - g.lastSeekAt < 140) return false;

    ensureBridgeVideoZeroListeners();
    const curVid = getLivePlayerVideoId();
    const onNewTrack =
      Boolean(g.swapStartedAt) ||
      (curVid && curVid === g.targetVid) ||
      (curVid && g.beforeVid && curVid !== g.beforeVid) ||
      (g.targetVid && window.location.href.includes(`v=${g.targetVid}`)) ||
      now - g.startedAt >= 1200;
    if (!onNewTrack) return false;

    const v = document.querySelector("video.html5-main-video") || document.querySelector("video");
    const p = getLivePlayer();
    const curTime = getCurrentPlaybackSeconds();
    const hasMetadata = Boolean((v && v.readyState >= 1) || (p && typeof p.getDuration === "function" && (p.getDuration() || 0) > 0));
    if (!hasMetadata) return false;

    // Compute maximum legitimate timestamp achievable by normal playback from 0:00 since skip/swap:
    // - Legit playback from 0:00 stays well below maxLegitTime (zero false restarts!)
    // - Any resumed watch-history / cached OMV offset (e.g. 0:49, 0:15, 0:06) exceeds it and snaps to 0:00!
    const elapsedSinceNav = Math.max(0, (now - g.startedAt) / 1000);
    let maxLegitTime = Math.max(2.2, elapsedSinceNav + 1.8);
    if (g.swapStartedAt > 0) {
      const elapsedSinceSwap = Math.max(0, (now - g.swapStartedAt) / 1000);
      const swapCeiling = Math.max(2.2, g.timeBeforeSwap + elapsedSinceSwap + 1.8);
      maxLegitTime = Math.min(maxLegitTime, swapCeiling);
    }

    if (curTime > maxLegitTime) {
      g.seeksDone++;
      g.lastSeekAt = now;
      forceSeekToZero();
      return true;
    }
    return false;
  }

  // Detect manual scrubbing or seek hotkeys so startZeroGuard never fights user seeks
  function isSeekControlEvent(e) {
    const path = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
    for (const n of path) {
      if (!n || n.nodeType !== 1) continue;
      const tag = (n.tagName || "").toLowerCase();
      const id = (n.id || "").toLowerCase();
      const cls = n.classList;
      if (
        tag === "tp-yt-paper-slider" ||
        id === "progress-bar" ||
        id === "sliderbar" ||
        cls?.contains("ytp-progress-bar") ||
        cls?.contains("ytp-progress-bar-container") ||
        cls?.contains("progress-bar") ||
        cls?.contains("ytp-scrubber-button") ||
        n.getAttribute?.("role") === "slider" ||
        (tag === "input" && n.type === "range")
      ) {
        return true;
      }
    }
    return false;
  }

  ["pointerdown", "touchstart", "mousedown"].forEach((evtName) => {
    window.addEventListener(
      evtName,
      (e) => {
        if (!e.isTrusted) return;
        if (isSeekControlEvent(e)) {
          userManualSeekAt = Date.now();
          startZeroGuard = null;
        }
      },
      true
    );
  });

  window.addEventListener(
    "keydown",
    (e) => {
      if (!e.isTrusted) return;
      const tag = (e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || e.target?.isContentEditable) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "j" || e.key === "l" || /^[0-9]$/.test(e.key)) {
        userManualSeekAt = Date.now();
        startZeroGuard = null;
      }
    },
    true
  );

  function reportPlayerState(force = false) {
    hookLivePlayerMethods();
    const vid = getLivePlayerVideoId();
    if (!force && vid === lastReportedVideoId) return;
    lastReportedVideoId = vid;
    const sourceVideoId =
      vid && avCounterpartSourceVid && Date.now() < avCounterpartSwapWindowUntil && vid !== avCounterpartSourceVid
        ? avCounterpartSourceVid
        : null;
    try {
      window.postMessage(
        {
          type: "RAWSHUFFLE_PLAYER_STATE",
          videoId: vid,
          sourceVideoId
        },
        window.location.origin
      );
    } catch (_) {}
  }

  setInterval(() => reportPlayerState(false), 450);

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
          ? [
              ".ytp-next-button",
              "ytmusic-player-bar .next-button",
              'ytmusic-player-bar [aria-label*="Next" i]',
              'button[aria-label="Next video"]',
              '.player-controls-middle button[aria-label*="Next" i]'
            ]
          : [
              ".ytp-prev-button",
              "ytmusic-player-bar .previous-button",
              'ytmusic-player-bar [aria-label*="Previous" i]',
              'button[aria-label="Previous video"]',
              '.player-controls-middle button[aria-label*="Previous" i]'
            ];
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
      if ((action === "pause" || action === "play") && typeof handler === "function") {
        const observedHandler = function rawshuffleObservedPlayPause(details) {
          try {
            if (action === "pause") {
              window.__rsUserPaused = true;
              window.__rsLastUserPauseAt = Date.now();
            } else if (action === "play") {
              window.__rsUserPaused = false;
            }
          } catch (_) {}
          return handler.call(this, details);
        };
        return origSetActionHandler.call(this, action, observedHandler);
      }
      return origSetActionHandler.call(this, action, handler);
    };
  }

  function applyMediaSessionState(active) {
    rawshuffleActive = Boolean(active);
    hookLivePlayerMethods();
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

  setInterval(() => {
    if (rawshuffleActive) {
      applyMediaSessionState(true);
    }
  }, 2000);

  function readLiveYtCfg() {
    try {
      const d = (window.ytcfg && window.ytcfg.data_) || null;
      if (!d) return null;
      const ctx = d.INNERTUBE_CONTEXT || {};
      return {
        apiKey: d.INNERTUBE_API_KEY || null,
        clientVersion: d.INNERTUBE_CLIENT_VERSION || ctx.client?.clientVersion || null,
        clientNameId:
          d.INNERTUBE_CONTEXT_CLIENT_NAME != null ? String(d.INNERTUBE_CONTEXT_CLIENT_NAME) : null,
        clientNameStr: d.INNERTUBE_CLIENT_NAME || ctx.client?.clientName || null,
        visitorData: d.VISITOR_DATA || ctx.client?.visitorData || null,
        sessionIndex: d.SESSION_INDEX != null ? String(d.SESSION_INDEX) : null,
        delegatedSessionId: d.DELEGATED_SESSION_ID || null,
        datasyncId: d.DATASYNC_ID || null,
        userSessionId: d.USER_SESSION_ID || null,
        loggedIn: Boolean(d.LOGGED_IN),
        hl: ctx.client?.hl || d.HL || undefined,
        gl: ctx.client?.gl || d.GL || undefined
      };
    } catch (_) {
      return null;
    }
  }

  function safeLocationNavigate(fullUrl) {
    suppressBeforeUnloadUntil = Date.now() + 5000;
    try {
      window.onbeforeunload = null;
    } catch (_) {}
    window.location.assign(fullUrl);
  }

  function notifyNavDone(videoId, requestedVideoId = null) {
    const tokenAtDone = navAttemptToken;
    const safeWake = () => {
      if (tokenAtDone !== navAttemptToken || window.__rsUserPaused) return;
      enforceStartZeroIfNeeded();
      forcePlayUnmuted();
    };
    safeWake();
    setTimeout(safeWake, 250);
    setTimeout(safeWake, 650);
    setTimeout(safeWake, 1200);
    setTimeout(safeWake, 1900);
    reportPlayerState(true);
    try {
      window.postMessage(
        {
          type: "RAWSHUFFLE_SPA_NAV_DONE",
          videoId,
          requestedVideoId: requestedVideoId || videoId
        },
        window.location.origin
      );
    } catch (_) {}
  }

  function buildWatchEndpoint({
    videoId,
    playlistId,
    index,
    musicVideoType = "",
    playlistSetVideoId = "",
    watchParams = "",
    useFreshMix = false
  }) {
    const effectiveList = useFreshMix ? `RDAMVM${videoId}` : playlistId;
    const url = useFreshMix
      ? `/watch?v=${encodeURIComponent(videoId)}&list=${encodeURIComponent(effectiveList)}`
      : `/watch?v=${encodeURIComponent(videoId)}&list=${encodeURIComponent(effectiveList)}&index=${index}`;

    const watchEndpoint = {
      videoId,
      playlistId: effectiveList
    };
    if (!useFreshMix) {
      watchEndpoint.index = Math.max(0, (index || 1) - 1);
      if (playlistSetVideoId) watchEndpoint.playlistSetVideoId = playlistSetVideoId;
      if (watchParams) watchEndpoint.params = watchParams;
    }
    // When user explicitly prefers Video, do NOT force MUSIC_VIDEO_TYPE_ATV on the server!
    const omitForcedAtv = preferredAvMode === "video" && musicVideoType === "MUSIC_VIDEO_TYPE_ATV";
    if (musicVideoType && !omitForcedAtv) {
      watchEndpoint.watchEndpointMusicSupportedConfigs = {
        watchEndpointMusicConfig: {
          musicVideoType
        }
      };
    }
    return {
      url,
      endpoint: {
        commandMetadata: {
          webCommandMetadata: {
            url,
            webPageType: "WEB_PAGE_TYPE_WATCH",
            rootVe: 3832
          }
        },
        watchEndpoint
      }
    };
  }

  function dispatchPolymerNavigate(appEl, endpoint, preferNavigateMethod = false) {
    if (preferNavigateMethod) {
      try {
        if (typeof appEl.navigate === "function") {
          appEl.navigate(endpoint);
          return true;
        }
      } catch (_) {}
    }
    try {
      if (typeof appEl.fire === "function") {
        appEl.fire("yt-navigate", { endpoint });
        return true;
      }
    } catch (_) {}
    try {
      appEl.dispatchEvent(
        new CustomEvent("yt-navigate", {
          bubbles: true,
          composed: true,
          detail: { endpoint }
        })
      );
      return true;
    } catch (_) {}
    try {
      if (typeof appEl.navigate === "function") {
        appEl.navigate(endpoint);
        return true;
      }
    } catch (_) {}
    return false;
  }

  function triggerMobileInPageLink(url, videoId) {
    try {
      const existing = document.querySelector(`a[href*="/watch?v=${CSS.escape(videoId)}"]`);
      if (existing) {
        existing.click();
        return true;
      }
    } catch (_) {}

    try {
      const host = document.querySelector("ytm-app") || document.body;
      if (!host) return false;
      const a = document.createElement("a");
      a.href = url;
      a.className = "compact-media-item-metadata-content";
      a.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0;";
      host.appendChild(a);
      a.click();
      setTimeout(() => a.remove(), 50);
      return true;
    } catch (_) {
      return false;
    }
  }

  function executeYtmNavigation(ytmApp, payload, myToken) {
    const {
      videoId,
      playlistId,
      index,
      title: expectedTitle,
      artist: expectedArtist,
      thumbnail: expectedThumb,
      musicVideoType = "",
      playlistSetVideoId = "",
      watchParams = ""
    } = payload;

    // Use a unique RDAMVM<videoId> mix on YouTube Music (except private user uploads) so
    // ytmusic-app ALWAYS performs a full fresh watchNext update for title, artwork, ambient glow,
    // lyrics, and Song/Video counterpart controls — eliminating the frozen-player / black-box bug!
    const isPrivateUpload = musicVideoType === "MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK";
    const primaryNav = buildWatchEndpoint({
      videoId,
      playlistId,
      index,
      musicVideoType,
      playlistSetVideoId,
      watchParams,
      useFreshMix: !isPrivateUpload
    });
    const playlistFallbackNav = buildWatchEndpoint({
      videoId,
      playlistId,
      index,
      musicVideoType,
      playlistSetVideoId,
      watchParams,
      useFreshMix: false
    });
    const fullUrl = `${window.location.origin}${playlistFallbackNav.url}`;

    const beforeHref = window.location.href;
    const beforeVid = getLivePlayerVideoId();
    const beforeTitle = getDisplayedTrackTitle();
    const beforeNorm = normalizeTitle(beforeTitle);
    const expectedNorm = normalizeTitle(expectedTitle);
    const navStartedAt = Date.now();
    lastYtmDispatchAt = navStartedAt;
    ytmNavInFlight = true;
    driftMismatchStreak = 0;
    armStartZeroGuard(myToken, videoId, beforeVid);
    clearFallbackArtwork();
    rememberSkippedTitle(beforeTitle);

    // If user hasn't explicitly clicked Song or Video yet, seed preference from the current toggle
    if (!preferredAvMode) {
      const curAv = getYtmAvToggleState();
      if (curAv.mode === "video" || curAv.mode === "song") {
        setPreferredAvMode(curAv.mode);
      }
    }

    lastYtmTarget = {
      videoId,
      playlistId,
      index,
      title: expectedTitle || "",
      artist: expectedArtist || "",
      thumbnail: expectedThumb || "",
      musicVideoType,
      dispatchedAt: navStartedAt
    };

    // 1. If on Lyrics/Comments/Related tab, step to Up Next before yt-navigate so Polymer binds fresh tabs
    const savedTabIdx = getYtmSelectedTabIndex();
    if (savedTabIdx > 0) {
      selectYtmPlayerPageTab(0);
    }

    // 2. Unlock audio synchronously inside user gesture before dispatching SPA transition
    forceUnmutePlayer();
    try {
      const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
      if (video && video.paused) {
        const pr = video.play();
        if (pr && typeof pr.catch === "function") pr.catch(() => {});
      }
    } catch (_) {}

    // 3. Dispatch ONE clean yt-navigate with unique RDAMVM<videoId> endpoint
    dispatchPolymerNavigate(ytmApp, primaryNav.endpoint, false);

    const restoreLyricsTabIfAppropriate = () => {
      if (savedTabIdx <= 0) return;
      if (userTouchedYtmTabAt > navStartedAt) return;
      setTimeout(() => {
        if (myToken !== navAttemptToken) return;
        if (userTouchedYtmTabAt > navStartedAt) return;
        selectYtmPlayerPageTab(savedTabIdx);
      }, 420);
    };

    // 4. Explicit Song/Video Preference Enforcer + MutationObserver + Highlight & Artwork Guarantee:
    //    NEVER exits early while <ytmusic-av-toggle> is still toggle-disabled from an earlier
    //    audio-only track or mid-hydration! Watches the toggle attributes directly so the instant
    //    YouTube Music enables Video/Song for the new track, it switches immediately.
    const disconnectAvObserver = () => {
      if (activeAvObserver) {
        try { activeAvObserver.disconnect(); } catch (_) {}
        activeAvObserver = null;
      }
    };

    let avEnforcerStarted = false;
    const applyPreferredAvMode = () => {
      if (avEnforcerStarted) return;
      avEnforcerStarted = true;
      disconnectAvObserver();
      const wantMode = preferredAvMode;
      let attempts = 0;
      let settled = false;
      const startedApplyAt = Date.now();

      const finish = (verified = false) => {
        if (settled) return;
        settled = true;
        disconnectAvObserver();
        if (verified) avVerifiedForToken = myToken;
        const curVidNow = getLivePlayerVideoId() || videoId;
        ensureAvToggleHighlight();
        setTimeout(() => {
          if (myToken !== navAttemptToken) return;
          ensureAvToggleHighlight();
          if (!window.__rsUserPaused) forcePlayUnmuted();
          ensureVisibleArtworkFallback(expectedThumb, getLivePlayerVideoId() || curVidNow);
        }, verified ? 850 : 500);
      };

      const triggerCounterpartClick = (btn) => {
        if (avSwitchAttemptsForToken >= 4) return;
        const now = Date.now();
        if (now - avLastSwitchAttemptAt < 1050) return;
        avSwitchAttemptsForToken++;
        avLastSwitchAttemptAt = now;
        avCounterpartSourceVid = videoId;
        avCounterpartSwapWindowUntil = now + 6000;
        extendStartZeroGuardForAutoSwap(myToken, videoId);
        clickAvToggleButtonRobust(btn, avSwitchAttemptsForToken);

        // Wake autoplay & verify the toggle ACTUALLY transitioned (NEVER mark verified until mode matches!)
        setTimeout(() => {
          if (myToken !== navAttemptToken) return;
          ensureAvToggleHighlight();
          enforceStartZeroIfNeeded();
          if (!window.__rsUserPaused) forcePlayUnmuted();
          reportPlayerState(true);
        }, 280);
        setTimeout(() => {
          if (myToken !== navAttemptToken || userTouchedAvToggleAt > navStartedAt) return;
          const postAv = getYtmAvToggleState();
          if (wantMode === "video" && postAv.mode === "video") {
            finish(true);
            return;
          }
          if (wantMode === "song" && postAv.mode === "song") {
            finish(true);
            return;
          }
          // Polymer dropped the click while hydrating — keep watching & retry after cooldown!
          if (!settled && avSwitchAttemptsForToken < 4) {
            setTimeout(() => checkNow(false), 550);
          }
        }, 720);
      };

      const checkNow = (fromObserver = false) => {
        if (settled || myToken !== navAttemptToken) {
          disconnectAvObserver();
          return;
        }
        if (userTouchedAvToggleAt > navStartedAt) {
          finish(true);
          return;
        }
        if (!fromObserver) attempts++;

        const av = getYtmAvToggleState();
        const elapsedSinceApply = Date.now() - startedApplyAt;
        const elapsedSinceNav = Date.now() - navStartedAt;

        if (av.exists) {
          // Attach a live MutationObserver once so we catch toggle-disabled removal with 0ms delay!
          if (!activeAvObserver && av.toggle && typeof MutationObserver !== "undefined") {
            try {
              activeAvObserver = new MutationObserver(() => {
                if (!settled && myToken === navAttemptToken) {
                  checkNow(true);
                }
              });
              activeAvObserver.observe(av.toggle, {
                attributes: true,
                subtree: true,
                attributeFilter: ["toggle-disabled", "disabled", "aria-disabled", "playback-mode", "aria-pressed", "class"]
              });
            } catch (_) {}
          }

          if (wantMode === "video") {
            // Only treat av.mode === "video" as verified AFTER >= 850ms post-nav (or after we clicked),
            // so leftover OMV_PREFERRED from the previous track NEVER causes an early false finish!
            if (av.mode === "video" && !av.toggleDisabled && (elapsedSinceNav >= 850 || avSwitchAttemptsForToken > 0)) {
              finish(true);
              return;
            }
            if (av.canSwitchToVideo && av.videoBtn && av.mode !== "video") {
              triggerCounterpartClick(av.videoBtn);
              return;
            }
            if (av.toggleDisabled) {
              if (elapsedSinceApply < 4200 && attempts < 18) {
                if (!fromObserver) setTimeout(() => checkNow(false), 240);
                return;
              }
              // Confirmed audio-only (or video-only): keep preferredAvMode intact, leave unverified so late guard can still catch slow networks
              finish(false);
              return;
            }
          } else if (wantMode === "song") {
            if (av.mode === "song" && !av.toggleDisabled && (elapsedSinceNav >= 850 || avSwitchAttemptsForToken > 0)) {
              finish(true);
              return;
            }
            if (av.canSwitchToSong && av.songBtn && av.mode !== "song") {
              triggerCounterpartClick(av.songBtn);
              return;
            }
            if (av.toggleDisabled) {
              if (elapsedSinceApply < 4200 && attempts < 18) {
                if (!fromObserver) setTimeout(() => checkNow(false), 240);
                return;
              }
              finish(false);
              return;
            }
          } else {
            finish(false);
            return;
          }
        }

        if (!fromObserver) {
          if (elapsedSinceApply < 4200 && attempts < 18) {
            setTimeout(() => checkNow(false), 240);
          } else {
            finish(false);
          }
        }
      };

      setTimeout(() => checkNow(false), 120);
    };

    // 5. Poll cleanly until track arrival & UI metadata settle
    let elapsedMs = 0;
    let retriedFallbackOnce = false;

    const pollYtm = () => {
      if (myToken !== navAttemptToken) return;
      elapsedMs += 260;

      const curHref = window.location.href;
      const curVid = getLivePlayerVideoId();
      const state = getLivePlayerState();
      const curTitle = getDisplayedTrackTitle();
      const curNorm = normalizeTitle(curTitle);
      const vdTitle = getLivePlayerData()?.title || "";
      const videoEl = document.querySelector("video.html5-main-video") || document.querySelector("video");
      const isActivelyPlaying = Boolean(videoEl && !videoEl.paused && !videoEl.ended && videoEl.readyState >= 2);

      const urlMatchesTarget = curHref.includes(`v=${videoId}`);
      const urlChanged = curHref !== beforeHref;

      const domMatchesExpected = Boolean(expectedNorm && curNorm && titlesMatchLoose(curTitle, expectedTitle));
      const domMatchesPlayer = Boolean(vdTitle && curNorm && titlesMatchLoose(curTitle, vdTitle));
      const playerVdMatchesExpected = Boolean(expectedNorm && vdTitle && titlesMatchLoose(vdTitle, expectedTitle));

      const isStuckOnRecentOldTitle = isRecentlySkippedTitle(curTitle, expectedTitle);
      const isStuckOnBeforeTitle = Boolean(
        beforeNorm && curNorm && curNorm === beforeNorm && (!expectedNorm || !titlesMatchLoose(expectedTitle, beforeTitle))
      );
      const isStuckOnOldTitle = isStuckOnBeforeTitle || isStuckOnRecentOldTitle;
      const titleChangedFromBefore = Boolean(beforeNorm && curNorm && curNorm !== beforeNorm && !isStuckOnRecentOldTitle);

      const domTitleSynced = expectedNorm
        ? (domMatchesExpected || (domMatchesPlayer && !isStuckOnOldTitle))
        : (domMatchesPlayer || titleChangedFromBefore || (!beforeNorm && Boolean(curNorm)));

      const playerMatchesExactId = Boolean(curVid && curVid === videoId);
      const playerSwitchedToNewId = Boolean(curVid && beforeVid && curVid !== beforeVid);
      const arrivedAtTarget =
        playerMatchesExactId ||
        urlMatchesTarget ||
        domMatchesExpected ||
        (playerSwitchedToNewId && (playerVdMatchesExpected || titleChangedFromBefore || !isStuckOnOldTitle));

      if (arrivedAtTarget) {
        enforceStartZeroIfNeeded();
        if (!window.__rsUserPaused && (state === -1 || state === 2 || state === 5 || state === null)) {
          forcePlayUnmuted();
        }
        // Start watching <ytmusic-av-toggle> immediately once the new track is actively playing,
        // without stalling 2.8s for title-DOM confirmation!
        if (isActivelyPlaying && elapsedMs >= 750 && !avEnforcerStarted) {
          applyPreferredAvMode();
        }
        if ((domTitleSynced && !isStuckOnOldTitle) || (isActivelyPlaying && elapsedMs >= 1300)) {
          ytmNavInFlight = false;
          notifyNavDone(curVid || videoId, videoId);
          applyPreferredAvMode();
          restoreLyricsTabIfAppropriate();
          return;
        }
        if (elapsedMs >= 2600) {
          ytmNavInFlight = false;
          if (!domTitleSynced || isStuckOnOldTitle) {
            syncStuckYtmMetadataUi(expectedTitle || vdTitle, expectedArtist || getLivePlayerData()?.author || "");
          }
          notifyNavDone(curVid || videoId, videoId);
          applyPreferredAvMode();
          restoreLyricsTabIfAppropriate();
          return;
        }
        setTimeout(pollYtm, 260);
        return;
      }

      // If RDAMVM didn't trigger arrival within 2.4s (e.g. restricted track), retry ONCE with playlist endpoint
      if (!retriedFallbackOnce && !urlChanged && elapsedMs >= (state === 3 ? 3000 : 2400)) {
        retriedFallbackOnce = true;
        selectYtmPlayerPageTab(0);
        dispatchPolymerNavigate(ytmApp, playlistFallbackNav.endpoint, true);
        setTimeout(pollYtm, 380);
        return;
      }

      if (elapsedMs >= 5200) {
        ytmNavInFlight = false;
        if (urlChanged || playerSwitchedToNewId || titleChangedFromBefore || isActivelyPlaying) {
          if (!domTitleSynced || isStuckOnOldTitle) {
            syncStuckYtmMetadataUi(expectedTitle || vdTitle, expectedArtist || getLivePlayerData()?.author || "");
          }
          notifyNavDone(curVid || videoId, videoId);
          applyPreferredAvMode();
          restoreLyricsTabIfAppropriate();
          return;
        }
        safeLocationNavigate(fullUrl);
        return;
      }

      setTimeout(pollYtm, 280);
    };

    setTimeout(pollYtm, 280);
  }

  function performNavigation(payload) {
    const { videoId, playlistId, index } = payload;
    const myToken = ++navAttemptToken;
    const isMusic = window.location.hostname === "music.youtube.com";
    const isMobile = window.location.hostname === "m.youtube.com";
    const { url, endpoint } = buildWatchEndpoint({ videoId, playlistId, index });
    const fullUrl = `${window.location.origin}${url}`;
    const beforeHref = window.location.href;

    if (ytmCoalesceTimer) {
      clearTimeout(ytmCoalesceTimer);
      ytmCoalesceTimer = null;
    }
    if (activeAvObserver) {
      try { activeAvObserver.disconnect(); } catch (_) {}
      activeAvObserver = null;
    }
    avSwitchAttemptsForToken = 0;
    avLastSwitchAttemptAt = 0;
    avVerifiedForToken = -1;

    forceUnmutePlayer();

    if (isMusic) {
      const ytmApp = document.querySelector("ytmusic-app");
      if (!ytmApp) {
        safeLocationNavigate(fullUrl);
        return;
      }
      if (lastYtmTarget?.title && lastYtmTarget.videoId !== videoId) {
        rememberSkippedTitle(lastYtmTarget.title);
      }
      const msSinceLast = Date.now() - lastYtmDispatchAt;
      const shouldCoalesce = (ytmNavInFlight && msSinceLast < 1400) || msSinceLast < 850;
      if (shouldCoalesce) {
        ytmCoalesceTimer = setTimeout(() => {
          ytmCoalesceTimer = null;
          if (myToken !== navAttemptToken) return;
          executeYtmNavigation(ytmApp, payload, myToken);
        }, 320);
      } else {
        executeYtmNavigation(ytmApp, payload, myToken);
      }
      return;
    }

    if (isMobile) {
      armStartZeroGuard(myToken, videoId, getLivePlayerVideoId());
      const ytmMobileApp = document.querySelector("ytm-app");
      if (ytmMobileApp) {
        dispatchPolymerNavigate(ytmMobileApp, endpoint, false);
      }

      setTimeout(() => {
        if (myToken !== navAttemptToken) return;
        if (!window.location.href.includes(`v=${videoId}`)) {
          triggerMobileInPageLink(url, videoId);
        }
      }, 140);

      setTimeout(() => {
        if (myToken !== navAttemptToken) return;
        const urlChangedToTarget = window.location.href.includes(`v=${videoId}`);
        const curVid = getLivePlayerVideoId();
        if (urlChangedToTarget || curVid === videoId) {
          notifyNavDone(videoId);
        } else {
          safeLocationNavigate(fullUrl);
        }
      }, 1050);
      return;
    }

    armStartZeroGuard(myToken, videoId, getLivePlayerVideoId());
    const ytdApp = document.querySelector("ytd-app");
    if (!ytdApp) {
      safeLocationNavigate(fullUrl);
      return;
    }

    dispatchPolymerNavigate(ytdApp, endpoint, false);

    setTimeout(() => {
      if (myToken !== navAttemptToken) return;
      const curVid = getLivePlayerVideoId();
      if (curVid === videoId || window.location.href !== beforeHref) {
        notifyNavDone(videoId);
      } else {
        safeLocationNavigate(fullUrl);
      }
    }, 950);
  }

  // Capture explicit user taps on Song / Video toggle & player-page tabs!
  if (window.location.hostname === "music.youtube.com") {
    window.addEventListener(
      "click",
      (e) => {
        if (!e.isTrusted) return;
        const path = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
        const toggleKind = detectAvToggleButtonKind(path);
        if (toggleKind) {
          userTouchedAvToggleAt = Date.now();
          startZeroGuard = null;
          driftMismatchStreak = 0;
          avVerifiedForToken = navAttemptToken;
          if (activeAvObserver) {
            try { activeAvObserver.disconnect(); } catch (_) {}
            activeAvObserver = null;
          }
          clearFallbackArtwork();
          if (toggleKind === "video" || toggleKind === "song") {
            setPreferredAvMode(toggleKind);
          }
          // Track counterpart videoId swap so #X/total stays anchored to the same playlist index!
          avCounterpartSourceVid = lastYtmTarget?.videoId || getLivePlayerVideoId();
          avCounterpartSwapWindowUntil = Date.now() + 5000;
          setTimeout(() => {
            ensureAvToggleHighlight();
            if (!window.__rsUserPaused) forcePlayUnmuted();
            reportPlayerState(true);
          }, 420);
          setTimeout(() => {
            ensureAvToggleHighlight();
            ensureVisibleArtworkFallback(lastYtmTarget?.thumbnail || "", getLivePlayerVideoId());
          }, 1250);
          return;
        }
        const inPlayerPage = path.some((n) => {
          const tag = n?.tagName?.toLowerCase?.() || "";
          return tag === "ytmusic-player-page" || tag === "tp-yt-paper-tab" || tag === "ytmusic-player-bar";
        });
        if (!inPlayerPage) return;
        userTouchedYtmTabAt = Date.now();
      },
      true
    );
  }

  // Lightweight Non-Destructive Guard on YouTube Music:
  // - Removes fallback artwork the instant real video frames or real cover art appear
  // - Keeps Song/Video highlight pill visibly synced
  // - Patches frozen text in-place ONLY if stuck on a recently skipped track (never navigates/reloads!)
  if (window.location.hostname === "music.youtube.com") {
    setInterval(() => {
      if (startZeroGuard) {
        enforceStartZeroIfNeeded();
      }
      if (hasVisibleNativeArtworkOrVideo()) {
        clearFallbackArtwork();
      }
      if (!rawshuffleActive) {
        driftMismatchStreak = 0;
        return;
      }
      if (ytmCoalesceTimer || ytmNavInFlight) {
        driftMismatchStreak = 0;
        return;
      }
      ensureAvToggleHighlight();

      // Persistent Ground-Truth AV Enforcer (up to 15s post-skip, max 4 spaced attempts):
      // Catches slow cellular hydration, rapid skips, or dropped early Polymer clicks —
      // and ONLY stops once the toggle genuinely reflects preferredAvMode!
      const msSinceDispatch = Date.now() - lastYtmDispatchAt;
      if (
        preferredAvMode &&
        avVerifiedForToken !== navAttemptToken &&
        msSinceDispatch >= 1100 &&
        msSinceDispatch <= 15000 &&
        userTouchedAvToggleAt < lastYtmDispatchAt
      ) {
        const avLate = getYtmAvToggleState();
        if (avLate.exists && !avLate.toggleDisabled) {
          if (preferredAvMode === "video") {
            if (avLate.mode === "video") {
              avVerifiedForToken = navAttemptToken;
            } else if (
              avLate.canSwitchToVideo &&
              avLate.videoBtn &&
              avSwitchAttemptsForToken < 4 &&
              Date.now() - avLastSwitchAttemptAt >= 1150
            ) {
              avSwitchAttemptsForToken++;
              avLastSwitchAttemptAt = Date.now();
              avCounterpartSourceVid = lastYtmTarget?.videoId || getLivePlayerVideoId();
              avCounterpartSwapWindowUntil = Date.now() + 6000;
              extendStartZeroGuardForAutoSwap(navAttemptToken, avCounterpartSourceVid);
              clickAvToggleButtonRobust(avLate.videoBtn, avSwitchAttemptsForToken);
              setTimeout(() => {
                ensureAvToggleHighlight();
                if (!window.__rsUserPaused) forcePlayUnmuted();
                reportPlayerState(true);
              }, 350);
              return;
            }
          } else if (preferredAvMode === "song") {
            if (avLate.mode === "song") {
              avVerifiedForToken = navAttemptToken;
            } else if (
              avLate.canSwitchToSong &&
              avLate.songBtn &&
              avSwitchAttemptsForToken < 4 &&
              Date.now() - avLastSwitchAttemptAt >= 1150
            ) {
              avSwitchAttemptsForToken++;
              avLastSwitchAttemptAt = Date.now();
              avCounterpartSourceVid = lastYtmTarget?.videoId || getLivePlayerVideoId();
              avCounterpartSwapWindowUntil = Date.now() + 6000;
              extendStartZeroGuardForAutoSwap(navAttemptToken, avCounterpartSourceVid);
              clickAvToggleButtonRobust(avLate.songBtn, avSwitchAttemptsForToken);
              setTimeout(() => {
                ensureAvToggleHighlight();
                if (!window.__rsUserPaused) forcePlayUnmuted();
                reportPlayerState(true);
              }, 350);
              return;
            }
          }
        }
      }

      if (msSinceDispatch < 2400) {
        driftMismatchStreak = 0;
        return;
      }
      if (Date.now() - userTouchedAvToggleAt < 6000) {
        driftMismatchStreak = 0;
        return;
      }

      const vd = getLivePlayerData();
      const curVid = vd?.video_id;
      const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
      if (curVid && video && !video.paused && video.readyState >= 2) {
        ensureVisibleArtworkFallback(lastYtmTarget?.thumbnail || "", curVid);
      }

      if (Date.now() - lastDesyncResyncAt < 4500) return;

      const vdTitle = (vd?.title || "").trim();
      const barTitle = getDisplayedTrackTitle();
      if (!curVid || curVid.length !== 11 || !vdTitle || !barTitle) {
        driftMismatchStreak = 0;
        return;
      }

      const matchesPlayer = titlesMatchLoose(barTitle, vdTitle);
      const recentTarget = lastYtmTarget && (Date.now() - lastYtmTarget.dispatchedAt < 15000) ? lastYtmTarget : null;
      const matchesTarget = recentTarget?.title ? titlesMatchLoose(barTitle, recentTarget.title) : false;

      if (matchesPlayer || matchesTarget) {
        driftMismatchStreak = 0;
        return;
      }

      if (!isRecentlySkippedTitle(barTitle, vdTitle)) {
        driftMismatchStreak = 0;
        return;
      }

      driftMismatchStreak++;
      if (driftMismatchStreak < 2) return;

      const healKey = `${curVid}|${normalizeTitle(barTitle)}`;
      if (lastAutoHealedKey === healKey) return;
      lastAutoHealedKey = healKey;
      driftMismatchStreak = 0;
      lastDesyncResyncAt = Date.now();

      syncStuckYtmMetadataUi(
        recentTarget?.title || vdTitle,
        recentTarget?.artist || vd?.author || ""
      );
    }, 900);
  }

  // Recover playback if toggling fullscreen right around a skip causes Safari/YT Music to pause
  if (window.location.hostname === "music.youtube.com") {
    const onFullscreenToggle = () => {
      if (window.__rsUserPaused) return;
      if (Date.now() - lastYtmDispatchAt < 10000) {
        setTimeout(forcePlayUnmuted, 180);
        setTimeout(forcePlayUnmuted, 650);
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenToggle, true);
    document.addEventListener("webkitfullscreenchange", onFullscreenToggle, true);
  }

  // Browser Back / Forward (popstate) recovery on YouTube Music
  window.addEventListener("popstate", () => {
    if (window.location.hostname !== "music.youtube.com") return;
    if (Date.now() - userTouchedAvToggleAt < 4000 || ytmNavInFlight || Date.now() - lastYtmDispatchAt < 3500) {
      return;
    }
    if (popstateRecoveryTimer) clearTimeout(popstateRecoveryTimer);
    popstateRecoveryTimer = setTimeout(() => {
      popstateRecoveryTimer = null;
      if (Date.now() - userTouchedAvToggleAt < 4000 || ytmNavInFlight) return;
      try {
        const u = new URL(window.location.href);
        if (u.pathname !== "/watch") return;
        const urlVid = u.searchParams.get("v");
        const urlList = u.searchParams.get("list");
        const urlIdx = parseInt(u.searchParams.get("index") || "1", 10) || 1;
        if (!urlVid || urlVid.length !== 11 || !urlList) return;
        const curVid = getLivePlayerVideoId();
        const state = getLivePlayerState();
        if (curVid && curVid !== urlVid && state !== 3) {
          const ytmApp = document.querySelector("ytmusic-app");
          if (ytmApp) {
            selectYtmPlayerPageTab(0);
            const { endpoint } = buildWatchEndpoint({
              videoId: urlVid,
              playlistId: urlList,
              index: urlIdx,
              useFreshMix: !urlList.startsWith("RDAMVM")
            });
            dispatchPolymerNavigate(ytmApp, endpoint, false);
            setTimeout(forcePlayUnmuted, 450);
          }
        }
      } catch (_) {}
    }, 550);
  });

  // Expose synchronous direct navigation for same-world Userscript / iOS / Android builds
  window.__rawshuffleDirectNavigate = performNavigation;

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data.type !== "string") return;

    if (data.type === "RAWSHUFFLE_MEDIA_SESSION_STATE") {
      applyMediaSessionState(data.active);
      return;
    }

    if (data.type === "RAWSHUFFLE_FORCE_UNMUTE") {
      forceUnmutePlayer();
      return;
    }

    if (data.type === "RAWSHUFFLE_FORCE_PLAY") {
      forcePlayUnmuted();
      return;
    }

    if (data.type === "RAWSHUFFLE_SEEK_ZERO") {
      if (!enforceStartZeroIfNeeded()) {
        // Direct request from content.js when already verified on target track
        if (Date.now() - userManualSeekAt > 1500 && Date.now() - userTouchedAvToggleAt > 1500) {
          forceSeekToZero();
        }
      }
      return;
    }

    if (data.type === "RAWSHUFFLE_GET_YTCFG") {
      window.postMessage(
        {
          type: "RAWSHUFFLE_YTCFG_DATA",
          requestId: data.requestId,
          cfg: readLiveYtCfg()
        },
        window.location.origin
      );
      return;
    }

    if (data.type === "RAWSHUFFLE_GET_PLAYER_STATE") {
      reportPlayerState(true);
      return;
    }

    if (data.type === "RAWSHUFFLE_SPA_NAVIGATE") {
      if (!data.videoId || !data.playlistId) return;
      performNavigation(data);
    }
  });
})();

}

// === RawShuffle Spotify Web Bridge ===
if (window.location.hostname === "open.spotify.com") {
/**
 * RawShuffle Spotify Web Bridge (runs in MAIN world on open.spotify.com at document_start)
 * - Captures Spotify Web's live session Bearer token, client-token, Pathfinder query
 *   templates (both fetch(url, init) and fetch(new Request(...))), and Connect State
 *   spclient host/device IDs directly from page traffic.
 * - Dynamically replays captured Pathfinder playlist queries (GET or POST) to index
 *   the entire playlist with title, artist, and album metadata.
 * - Wraps MediaSession.prototype.setActionHandler so Chrome PiP / Global Media Controls
 *   follow RawShuffle while active.
 */
(() => {
  if (window.__rawshuffleSpotifyBridgeReady) return;
  window.__rawshuffleSpotifyBridgeReady = true;

  const session = {
    bearer: null,
    clientToken: null,
    appVersion: null,
    spclientBase: null,
    selfDeviceId: null,
    activeDeviceId: null,
    pathfinderUrl: "https://api-partner.spotify.com/pathfinder/v2/query",
    opTemplates: {}, // { opName: { hash, variables, url, method, isPlaylistOp } }
    lastApiDiag: "",
    lastPlayDiag: "",
    capturedAt: 0
  };

  // Passive cache: key -> { tracks: Map<trackId, track>, totalCount: number }
  const passivePlaylistCache = new Map();

  function getPassiveEntry(key) {
    let entry = passivePlaylistCache.get(key);
    if (!entry) {
      entry = { tracks: new Map(), totalCount: 0 };
      passivePlaylistCache.set(key, entry);
    }
    return entry;
  }

  // Expose lightweight debug snapshot on window for console inspection
  window.__rawshuffleSpotifyDebug = () => ({
    hasBearer: Boolean(session.bearer),
    hasClientToken: Boolean(session.clientToken),
    spclientBase: session.spclientBase,
    selfDeviceId: session.selfDeviceId,
    activeDeviceId: session.activeDeviceId,
    lastApiDiag: session.lastApiDiag,
    lastPlayDiag: session.lastPlayDiag,
    pipWindowOpen: Boolean(window.documentPictureInPicture?.window),
    pipWindowHooked: Boolean(window.documentPictureInPicture?.window?.__rawshufflePipHooked),
    capturedOps: Object.entries(session.opTemplates).map(([k, v]) => ({
      op: k,
      method: v.method,
      isPlaylistOp: Boolean(v.isPlaylistOp),
      hasOffset: "offset" in (v.variables || {})
    })),
    passivePlaylists: Object.fromEntries(
      Array.from(passivePlaylistCache.entries()).map(([k, v]) => [
        k,
        { count: v.tracks.size, totalCount: v.totalCount }
      ])
    )
  });

  // Persistent MediaSession interceptor (Chrome PiP / Global Media Controls / media keys)
  let spRawshuffleActive = false;
  const SP_MS_ACTIONS = new Set(["nexttrack", "previoustrack"]);
  const spNativeMediaHandlers = { nexttrack: null, previoustrack: null };
  const spMsProto =
    typeof MediaSession !== "undefined"
      ? MediaSession.prototype
      : navigator.mediaSession && Object.getPrototypeOf(navigator.mediaSession);
  const spOrigSetActionHandler =
    spMsProto && typeof spMsProto.setActionHandler === "function"
      ? spMsProto.setActionHandler
      : null;

  function makeSpMediaWrapper(action) {
    return function rawshuffleSpotifyMediaWrapper(details) {
      if (spRawshuffleActive) {
        window.postMessage({ _fromBridge: true, type: "RAWSHUFFLE_SP_MEDIA_SESSION_ACTION", action }, "*");
        return;
      }
      const nativeFn = spNativeMediaHandlers[action];
      if (typeof nativeFn === "function") {
        return nativeFn.call(this, details);
      }
      const sel =
        action === "nexttrack"
          ? 'button[data-testid="control-button-skip-forward"]'
          : 'button[data-testid="control-button-skip-back"]';
      document.querySelector(sel)?.click();
    };
  }

  const spWrappedMediaHandlers = {
    nexttrack: makeSpMediaWrapper("nexttrack"),
    previoustrack: makeSpMediaWrapper("previoustrack")
  };

  if (spOrigSetActionHandler) {
    spMsProto.setActionHandler = function patchedSpotifySetActionHandler(action, handler) {
      if (SP_MS_ACTIONS.has(action)) {
        spNativeMediaHandlers[action] = typeof handler === "function" ? handler : null;
        if (!handler && !spRawshuffleActive) {
          return spOrigSetActionHandler.call(this, action, null);
        }
        return spOrigSetActionHandler.call(this, action, spWrappedMediaHandlers[action]);
      }
      return spOrigSetActionHandler.call(this, action, handler);
    };
  }

  function hookDocumentPiPWindow(pipWin) {
    if (!pipWin || pipWin.__rawshufflePipHooked) return;
    try {
      pipWin.__rawshufflePipHooked = true;

      const handlePipClick = (e) => {
        if (!spRawshuffleActive) return;
        const target = e.target;
        if (!target || typeof target.closest !== "function") return;
        const btn = target.closest("button");
        if (!btn) return;

        const testId = (btn.getAttribute("data-testid") || "").toLowerCase();
        const aria = (btn.getAttribute("aria-label") || "").toLowerCase();

        const isNext =
          testId === "control-button-skip-forward" ||
          testId.includes("skip-forward") ||
          /\bnext\b/.test(aria);
        const isPrev =
          testId === "control-button-skip-back" ||
          testId.includes("skip-back") ||
          /\bprevious\b/.test(aria);

        if (isNext) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          window.postMessage(
            { _fromBridge: true, type: "RAWSHUFFLE_SP_MEDIA_SESSION_ACTION", action: "nexttrack" },
            "*"
          );
        } else if (isPrev) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          window.postMessage(
            { _fromBridge: true, type: "RAWSHUFFLE_SP_MEDIA_SESSION_ACTION", action: "previoustrack" },
            "*"
          );
        }
      };

      if (pipWin.document) {
        pipWin.document.addEventListener("click", handlePipClick, true);
      }
      pipWin.addEventListener("click", handlePipClick, true);

      // Also hook MediaSession inside the PiP window if present
      const pipMsProto =
        pipWin.MediaSession?.prototype ||
        (pipWin.navigator?.mediaSession && Object.getPrototypeOf(pipWin.navigator.mediaSession));
      const pipOrigSet =
        pipMsProto && typeof pipMsProto.setActionHandler === "function"
          ? pipMsProto.setActionHandler
          : null;
      if (pipOrigSet) {
        pipMsProto.setActionHandler = function patchedPipSetActionHandler(action, handler) {
          if (SP_MS_ACTIONS.has(action)) {
            spNativeMediaHandlers[action] = typeof handler === "function" ? handler : null;
            if (!handler && !spRawshuffleActive) {
              return pipOrigSet.call(this, action, null);
            }
            return pipOrigSet.call(this, action, spWrappedMediaHandlers[action]);
          }
          return pipOrigSet.call(this, action, handler);
        };
        if (spRawshuffleActive && pipWin.navigator?.mediaSession) {
          for (const action of SP_MS_ACTIONS) {
            try {
              pipOrigSet.call(pipWin.navigator.mediaSession, action, spWrappedMediaHandlers[action]);
            } catch (_) {}
          }
        }
      }
    } catch (_) {}
  }

  function initDocumentPiPHook() {
    try {
      const dpip = window.documentPictureInPicture;
      if (!dpip) return;

      if (dpip.window) {
        hookDocumentPiPWindow(dpip.window);
      }

      if (typeof dpip.addEventListener === "function") {
        dpip.addEventListener("enter", (ev) => {
          if (ev?.window) hookDocumentPiPWindow(ev.window);
        });
      }

      if (typeof dpip.requestWindow === "function" && !dpip.__rawshuffleWrapped) {
        dpip.__rawshuffleWrapped = true;
        const origRequestWindow = dpip.requestWindow.bind(dpip);
        dpip.requestWindow = function rawshuffleRequestWindow(...args) {
          const p = origRequestWindow(...args);
          if (p && typeof p.then === "function") {
            p.then((win) => hookDocumentPiPWindow(win)).catch(() => {});
          }
          return p;
        };
      }
    } catch (_) {}
  }

  initDocumentPiPHook();

  function applySpMediaSessionState(active) {
    spRawshuffleActive = Boolean(active);
    if (window.documentPictureInPicture?.window) {
      hookDocumentPiPWindow(window.documentPictureInPicture.window);
    }
    if (!spOrigSetActionHandler || !navigator.mediaSession) return;
    for (const action of SP_MS_ACTIONS) {
      try {
        if (spRawshuffleActive || spNativeMediaHandlers[action]) {
          spOrigSetActionHandler.call(navigator.mediaSession, action, spWrappedMediaHandlers[action]);
        }
      } catch (_) {}
    }
  }

  // Live Now Playing bridge reporter (MediaSession.metadata + connect-state/player traffic)
  let lastNpSig = "";
  let latestNowPlaying = { trackId: null, title: null, artist: null, album: null };

  function emitNowPlaying(partial, force = false) {
    const next = {
      trackId: partial.trackId !== undefined ? partial.trackId : latestNowPlaying.trackId,
      title: partial.title !== undefined ? partial.title : latestNowPlaying.title,
      artist: partial.artist !== undefined ? partial.artist : latestNowPlaying.artist,
      album: partial.album !== undefined ? partial.album : latestNowPlaying.album
    };

    // If title changed via MediaSession without a matching trackId, clear stale trackId
    if (
      partial.title &&
      partial.trackId === undefined &&
      latestNowPlaying.title &&
      partial.title !== latestNowPlaying.title
    ) {
      next.trackId = null;
    }

    if (!next.trackId && !next.title) return;

    const sig = `${next.trackId || ""}|${next.title || ""}|${next.artist || ""}`;
    latestNowPlaying = next;
    if (!force && sig === lastNpSig) return;
    lastNpSig = sig;

    window.postMessage(
      {
        _fromBridge: true,
        type: "RAWSHUFFLE_SP_NOW_PLAYING",
        trackId: next.trackId,
        title: next.title,
        artist: next.artist,
        album: next.album
      },
      "*"
    );
  }

  function pollMediaSessionMetadata(force = false) {
    try {
      const md = navigator.mediaSession?.metadata;
      if (!md) return;
      const title = (md.title || "").trim() || null;
      const artist = (md.artist || "").trim() || null;
      const album = (md.album || "").trim() || null;
      if (title) {
        emitNowPlaying({ title, artist, album }, force);
      }
    } catch (_) {}
  }

  // Hook MediaSession.prototype.metadata setter if configurable for instant track-change events
  try {
    if (spMsProto) {
      const desc = Object.getOwnPropertyDescriptor(spMsProto, "metadata");
      if (desc && desc.configurable && typeof desc.set === "function") {
        Object.defineProperty(spMsProto, "metadata", {
          configurable: true,
          enumerable: desc.enumerable,
          get: desc.get,
          set(val) {
            const res = desc.set.call(this, val);
            if (val && (val.title || val.artist)) {
              emitNowPlaying({
                title: (val.title || "").trim() || null,
                artist: (val.artist || "").trim() || null,
                album: (val.album || "").trim() || null
              });
            }
            return res;
          }
        });
      }
    }
  } catch (_) {}

  // Keep MediaSession & Document PiP hooked + poll metadata quickly
  setInterval(() => {
    pollMediaSessionMetadata(false);
  }, 450);

  setInterval(() => {
    if (window.documentPictureInPicture?.window && !window.documentPictureInPicture.window.__rawshufflePipHooked) {
      hookDocumentPiPWindow(window.documentPictureInPicture.window);
    }
    if (spRawshuffleActive && spOrigSetActionHandler && navigator.mediaSession) {
      for (const action of SP_MS_ACTIONS) {
        try {
          spOrigSetActionHandler.call(navigator.mediaSession, action, spWrappedMediaHandlers[action]);
        } catch (_) {}
      }
    }
  }, 2000);

  function getCurrentPathPlaylistId() {
    const m = (window.location.pathname || "").match(/^\/playlist\/([a-zA-Z0-9]+)/);
    return m ? m[1] : null;
  }

  function notifyBridgeState() {
    const playlistOps = Object.entries(session.opTemplates)
      .filter(([, v]) => v.isPlaylistOp)
      .map(([k]) => k);
    window.postMessage(
      {
        _fromBridge: true,
        type: "RAWSHUFFLE_SP_BRIDGE_STATE",
        hasToken: Boolean(session.bearer),
        hasClientToken: Boolean(session.clientToken),
        hasDeviceId: Boolean(session.activeDeviceId || session.selfDeviceId),
        knownOps: Object.keys(session.opTemplates),
        playlistOps
      },
      "*"
    );
  }

  function recordHeader(name, value) {
    if (!name || !value) return;
    const lower = String(name).toLowerCase();
    const val = String(value);
    if (lower === "authorization" && val.startsWith("Bearer ")) {
      const changed = session.bearer !== val;
      session.bearer = val;
      session.capturedAt = Date.now();
      if (changed) notifyBridgeState();
    } else if (lower === "client-token") {
      const changed = session.clientToken !== val;
      session.clientToken = val;
      if (changed) notifyBridgeState();
    } else if (lower === "spotify-app-version") {
      session.appVersion = val;
    }
  }

  function inspectHeaders(headers) {
    if (!headers) return;
    try {
      if (typeof Headers !== "undefined" && headers instanceof Headers) {
        headers.forEach((v, k) => recordHeader(k, v));
      } else if (Array.isArray(headers)) {
        for (const pair of headers) {
          if (Array.isArray(pair) && pair.length >= 2) {
            recordHeader(pair[0], pair[1]);
          }
        }
      } else if (typeof headers === "object") {
        for (const [k, v] of Object.entries(headers)) {
          recordHeader(k, v);
        }
      }
    } catch (_) {}
  }

  function looksLikePlaylistOp(opName, variables) {
    const uri = typeof variables?.uri === "string" ? variables.uri : "";
    if (uri.startsWith("spotify:playlist:")) return true;
    return /playlist/i.test(opName || "") && ("offset" in (variables || {}) || /content|fetchPlaylist/i.test(opName || ""));
  }

  function recordOpTemplate(opName, hash, variables, url, method = "POST") {
    if (!opName || !hash) return;
    const varsObj = variables && typeof variables === "object" ? { ...variables } : {};
    const prev = session.opTemplates[opName];
    const isPlaylistOp = Boolean(prev?.isPlaylistOp || looksLikePlaylistOp(opName, varsObj));
    const isNew = !prev || prev.hash !== hash || (isPlaylistOp && !prev.isPlaylistOp);

    session.opTemplates[opName] = {
      hash,
      variables: varsObj,
      url: url || session.pathfinderUrl,
      method: (method || "POST").toUpperCase(),
      isPlaylistOp
    };

    if (isNew && (isPlaylistOp || /library|track|album/i.test(opName))) {
      notifyBridgeState();
    }
  }

  function inspectUrlAndBody(urlStr, body, methodHint = "") {
    const reqMeta = { opName: null, playlistId: null };
    if (!urlStr) return reqMeta;
    try {
      const u = new URL(urlStr, window.location.origin);

      // Capture spclient regional base + Connect State device IDs
      if (u.hostname.includes("spclient") && u.pathname.includes("/connect-state/")) {
        session.spclientBase = u.origin;

        const cmdMatch = u.pathname.match(/\/connect-state\/v1\/player\/command\/from\/([^/]+)\/to\/([^/]+)/);
        if (cmdMatch) {
          session.selfDeviceId = decodeURIComponent(cmdMatch[1]);
          session.activeDeviceId = decodeURIComponent(cmdMatch[2]);
          notifyBridgeState();
        }

        if (typeof body === "string" && body.trim().startsWith("{")) {
          try {
            const parsedCmd = JSON.parse(body);
            const skipUri =
              parsedCmd?.command?.options?.skip_to?.track_uri ||
              parsedCmd?.command?.track?.uri ||
              parsedCmd?.options?.skip_to?.track_uri ||
              "";
            const tm = typeof skipUri === "string" && skipUri.match(/spotify:(?:track|episode):([a-zA-Z0-9]+)/);
            if (tm) {
              emitNowPlaying({ trackId: tm[1] });
            }
          } catch (_) {}
        }

        const devMatch = u.pathname.match(/\/connect-state\/v1\/devices\/([^/?]+)/);
        if (devMatch) {
          const rawId = decodeURIComponent(devMatch[1]);
          session.selfDeviceId = rawId;
          if (!session.activeDeviceId) {
            session.activeDeviceId = rawId.replace(/^hobs_/, "");
          }
        }
      }

      const qpDevice = u.searchParams.get("device_id");
      if (qpDevice) session.activeDeviceId = qpDevice;

      // Capture Pathfinder endpoint + full operation template (hash + variables + HTTP method)
      if (u.pathname.includes("/pathfinder/")) {
        const cleanUrl = `${u.origin}${u.pathname}`;
        session.pathfinderUrl = cleanUrl;

        const opGet = u.searchParams.get("operationName");
        const extGet = u.searchParams.get("extensions");
        const varGet = u.searchParams.get("variables");
        if (opGet && extGet) {
          try {
            const extParsed = JSON.parse(extGet);
            const hash = extParsed?.persistedQuery?.sha256Hash;
            let vars = {};
            if (varGet) {
              try { vars = JSON.parse(varGet); } catch (_) {}
            }
            reqMeta.opName = opGet;
            const uriMatch = typeof vars?.uri === "string" && vars.uri.match(/spotify:playlist:([a-zA-Z0-9]+)/);
            if (uriMatch) reqMeta.playlistId = uriMatch[1];
            if (hash) recordOpTemplate(opGet, hash, vars, cleanUrl, methodHint || "GET");
          } catch (_) {}
        }

        if (typeof body === "string" && body.trim().startsWith("{")) {
          try {
            const parsed = JSON.parse(body);
            const op = parsed?.operationName;
            const hash = parsed?.extensions?.persistedQuery?.sha256Hash;
            const vars = parsed?.variables || {};
            reqMeta.opName = op || reqMeta.opName;
            const uriMatch = typeof vars?.uri === "string" && vars.uri.match(/spotify:playlist:([a-zA-Z0-9]+)/);
            if (uriMatch) reqMeta.playlistId = uriMatch[1];
            if (op && hash) {
              recordOpTemplate(op, hash, vars, cleanUrl, methodHint || "POST");
            }
          } catch (_) {}
        }
      }
    } catch (_) {}
    return reqMeta;
  }

  function extractTrackFromPathfinderItem(item) {
    const data =
      item?.itemV2?.data ||
      item?.itemV3?.data ||
      item?.track?.data ||
      item?.item?.data ||
      item?.data ||
      item;
    if (!data || typeof data !== "object") return null;

    const uri = data.uri || "";
    const idMatch = uri.match(/spotify:(?:track|episode):([a-zA-Z0-9]+)/);
    if (!idMatch) return null;

    const trackId = idMatch[1];
    const name = data.name || "Untitled Track";

    const artistNames = [];
    const seenArtists = new Set();
    const artistLists = [
      data.artists?.items,
      data.firstArtist?.items,
      data.otherArtists?.items
    ];
    for (const list of artistLists) {
      if (!Array.isArray(list)) continue;
      for (const a of list) {
        const nm = a?.profile?.name || a?.name || "";
        if (nm && !seenArtists.has(nm)) {
          seenArtists.add(nm);
          artistNames.push(nm);
        }
      }
    }
    const artist = artistNames.join(", ");
    const album = data.albumOfTrack?.name || data.album?.name || "";
    const durationMs =
      data.trackDuration?.totalMilliseconds ||
      data.duration?.totalMilliseconds ||
      0;

    return {
      videoId: trackId,
      trackId,
      uri,
      name,
      artist,
      album,
      title: artist ? `${name} — ${artist}` : name,
      durationMs
    };
  }

  function extractTrackFromWebApiItem(item) {
    const track = item?.track || item?.item || item;
    if (!track || track.is_local) return null;
    const uri = track.uri || (track.id ? `spotify:track:${track.id}` : "");
    const idMatch = uri.match(/spotify:(?:track|episode):([a-zA-Z0-9]+)/);
    const trackId = track.id || (idMatch ? idMatch[1] : "");
    if (!trackId) return null;

    const name = track.name || "Untitled Track";
    const artist = Array.isArray(track.artists)
      ? track.artists.map((a) => a?.name).filter(Boolean).join(", ")
      : "";
    const album = track.album?.name || "";

    return {
      videoId: trackId,
      trackId,
      uri: uri || `spotify:track:${trackId}`,
      name,
      artist,
      album,
      title: artist ? `${name} — ${artist}` : name,
      durationMs: track.duration_ms || 0
    };
  }

  function inspectResponseJson(urlStr, json, reqMeta = {}) {
    if (!json || typeof json !== "object") return;
    try {
      if (typeof json.accessToken === "string" && json.accessToken.length > 20) {
        recordHeader("authorization", `Bearer ${json.accessToken}`);
      }
      if (typeof json.granted_token?.token === "string") {
        recordHeader("client-token", json.granted_token.token);
      }

      if (typeof json.active_device_id === "string" && json.active_device_id) {
        session.activeDeviceId = json.active_device_id;
      }

      // Extract active playing track from connect-state / player responses
      const pTrack =
        json?.player_state?.track ||
        json?.cluster?.player_state?.track ||
        json?.item;
      if (pTrack && typeof pTrack.uri === "string") {
        const tm = pTrack.uri.match(/spotify:(?:track|episode):([a-zA-Z0-9]+)/);
        if (tm) {
          const meta = pTrack.metadata || {};
          const title = (meta.title || pTrack.name || "").trim() || undefined;
          const artist =
            (meta.artist_name ||
              (Array.isArray(pTrack.artists)
                ? pTrack.artists.map((a) => a?.name).filter(Boolean).join(", ")
                : ""))?.trim() || undefined;
          emitNowPlaying({ trackId: tm[1], title, artist });
        }
      }

      // Passive Pathfinder playlist capture (works EVEN when pl.uri is omitted!)
      const pl = json?.data?.playlistV2 || json?.data?.playlist;
      const plContent = pl?.content || pl?.tracks;
      if (plContent && Array.isArray(plContent.items)) {
        if (reqMeta.opName && session.opTemplates[reqMeta.opName]) {
          session.opTemplates[reqMeta.opName].isPlaylistOp = true;
        }
        const uriMatch = typeof pl?.uri === "string" && pl.uri.match(/spotify:playlist:([a-zA-Z0-9]+)/);
        const pid = (uriMatch && uriMatch[1]) || reqMeta.playlistId || getCurrentPathPlaylistId();
        if (pid) {
          const entry = getPassiveEntry(pid);
          const prevSize = entry.tracks.size;
          const totalCount = plContent.totalCount ?? plContent.pagingInfo?.totalCount;
          if (typeof totalCount === "number" && totalCount > 0) {
            entry.totalCount = totalCount;
          }
          for (const item of plContent.items) {
            const parsed = extractTrackFromPathfinderItem(item);
            if (parsed) entry.tracks.set(parsed.trackId, parsed);
          }
          if (entry.tracks.size > prevSize) {
            notifyBridgeState();
          }
        }
      }

      // Passive Pathfinder Liked Songs capture
      const libObj = json?.data?.me?.library?.tracks;
      if (Array.isArray(libObj?.items)) {
        const entry = getPassiveEntry("__liked_songs__");
        const prevSize = entry.tracks.size;
        if (typeof libObj.totalCount === "number" && libObj.totalCount > 0) {
          entry.totalCount = libObj.totalCount;
        }
        for (const item of libObj.items) {
          const parsed = extractTrackFromPathfinderItem(item);
          if (parsed) entry.tracks.set(parsed.trackId, parsed);
        }
        if (entry.tracks.size > prevSize) {
          notifyBridgeState();
        }
      }
    } catch (_) {}
  }

  // Decode embedded initial-state base64 JSON on open.spotify.com if available
  function tryReadInitialState() {
    try {
      const el = document.getElementById("initial-state");
      if (!el?.textContent) return;
      const bin = atob(el.textContent.trim());
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const parsed = JSON.parse(new TextDecoder("utf-8").decode(bytes));
      const entities = parsed?.entities?.items;
      if (entities && typeof entities === "object") {
        for (const [uriKey, entity] of Object.entries(entities)) {
          const m = uriKey.match(/spotify:playlist:([a-zA-Z0-9]+)/);
          const content = entity?.content || entity?.tracks;
          if (m && Array.isArray(content?.items)) {
            const entry = getPassiveEntry(m[1]);
            if (typeof content.totalCount === "number" && content.totalCount > 0) {
              entry.totalCount = content.totalCount;
            }
            for (const item of content.items) {
              const t = extractTrackFromPathfinderItem(item);
              if (t) entry.tracks.set(t.trackId, t);
            }
          }
        }
      }
    } catch (_) {}
  }

  // Hook window.fetch (handles BOTH fetch(url, init) AND fetch(new Request(...)))
  const origFetch = window.fetch.bind(window);
  window.fetch = function rawshufflePatchedFetch(input, init) {
    let urlStr = "";
    let methodHint = init?.method || "";
    let reqMetaPromise = Promise.resolve({});

    try {
      if (typeof input === "string") {
        urlStr = input;
      } else if (input instanceof URL) {
        urlStr = input.href;
      } else if (input && typeof input.url === "string") {
        urlStr = input.url;
        if (!methodHint && input.method) methodHint = input.method;
        if (input.headers) inspectHeaders(input.headers);
      }

      if (init?.headers) inspectHeaders(init.headers);

      if (urlStr.includes("spotify.com")) {
        if (typeof init?.body === "string") {
          const meta = inspectUrlAndBody(urlStr, init.body, methodHint);
          reqMetaPromise = Promise.resolve(meta);
        } else if (input && typeof input === "object" && typeof input.clone === "function" && (!methodHint || methodHint.toUpperCase() !== "GET")) {
          // Crucial: Spotify often passes a Request instance where body lives on input, not init!
          const cloned = input.clone();
          reqMetaPromise = cloned
            .text()
            .then((bodyText) => inspectUrlAndBody(urlStr, bodyText, methodHint))
            .catch(() => inspectUrlAndBody(urlStr, null, methodHint));
        } else {
          const meta = inspectUrlAndBody(urlStr, null, methodHint);
          reqMetaPromise = Promise.resolve(meta);
        }
      }
    } catch (_) {}

    const promise = origFetch(input, init);
    if (urlStr && urlStr.includes("spotify.com")) {
      promise
        .then((res) => {
          try {
            const ct = res.headers?.get("content-type") || "";
            if (res.ok && ct.includes("application/json")) {
              Promise.all([res.clone().json(), reqMetaPromise])
                .then(([j, meta]) => inspectResponseJson(urlStr, j, meta))
                .catch(() => {});
            }
          } catch (_) {}
        })
        .catch(() => {});
    }
    return promise;
  };

  // Hook XMLHttpRequest as backup
  const origOpen = XMLHttpRequest.prototype.open;
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__rsMethod = method || "GET";
    this.__rsUrl = typeof url === "string" ? url : String(url || "");
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    if (this.__rsUrl && this.__rsUrl.includes("spotify.com")) {
      recordHeader(k, v);
    }
    return origSetHeader.call(this, k, v);
  };
  XMLHttpRequest.prototype.send = function (body) {
    let reqMeta = {};
    if (this.__rsUrl && this.__rsUrl.includes("spotify.com")) {
      reqMeta = inspectUrlAndBody(this.__rsUrl, typeof body === "string" ? body : null, this.__rsMethod);
      this.addEventListener("load", () => {
        try {
          const ct = this.getResponseHeader("content-type") || "";
          if (this.status >= 200 && this.status < 300 && ct.includes("application/json") && this.responseText) {
            inspectResponseJson(this.__rsUrl, JSON.parse(this.responseText), reqMeta);
          }
        } catch (_) {}
      });
    }
    return origSend.call(this, body);
  };

  function buildWebApiHeaders(includeJson = false, includeClientToken = false) {
    const h = {};
    if (session.bearer) h["Authorization"] = session.bearer;
    if (includeClientToken && session.clientToken) h["client-token"] = session.clientToken;
    if (includeJson) h["Content-Type"] = "application/json";
    return h;
  }

  function buildInternalHeaders(includeJson = false) {
    const h = {};
    if (session.bearer) h["Authorization"] = session.bearer;
    if (session.clientToken) h["client-token"] = session.clientToken;
    if (session.appVersion) h["spotify-app-version"] = session.appVersion;
    h["app-platform"] = "WebPlayer";
    if (includeJson) h["Content-Type"] = "application/json;charset=UTF-8";
    return h;
  }

  async function ensureToken() {
    if (session.bearer) return true;
    try {
      const el = document.getElementById("session");
      if (el?.textContent) {
        const parsed = JSON.parse(el.textContent);
        if (parsed?.accessToken) {
          recordHeader("authorization", `Bearer ${parsed.accessToken}`);
          return true;
        }
      }
    } catch (_) {}
    return Boolean(session.bearer);
  }

  async function sendPathfinderQuery(tpl, opName, vars, methodOverride = null) {
    const method = (methodOverride || tpl.method || "POST").toUpperCase();
    const baseUrl = tpl.url || session.pathfinderUrl;
    const extensions = {
      persistedQuery: { version: 1, sha256Hash: tpl.hash }
    };

    if (method === "GET") {
      const qs = new URLSearchParams({
        operationName: opName,
        variables: JSON.stringify(vars),
        extensions: JSON.stringify(extensions)
      });
      return origFetch(`${baseUrl}?${qs.toString()}`, {
        method: "GET",
        headers: buildInternalHeaders(false)
      });
    }

    return origFetch(baseUrl, {
      method: "POST",
      headers: buildInternalHeaders(true),
      body: JSON.stringify({
        operationName: opName,
        variables: vars,
        extensions
      })
    });
  }

  async function fetchViaPathfinderOp(opName, playlistId, reportProgress) {
    const tpl = session.opTemplates[opName];
    if (!tpl || !tpl.hash || !session.bearer) return null;

    const seen = new Set();
    const tracks = [];
    let offset = 0;
    let pageSize = 100;
    let totalCount = Infinity;
    let emptyStreak = 0;
    let activeMethod = tpl.method || "POST";
    let triedAltMethod = false;
    let abortedOnError = false;

    for (let page = 0; page < 250 && offset < totalCount; page++) {
      const vars = {
        ...(tpl.variables || {}),
        uri: `spotify:playlist:${playlistId}`,
        offset,
        limit: pageSize
      };

      let res;
      try {
        res = await sendPathfinderQuery(tpl, opName, vars, activeMethod);
      } catch (err) {
        session.lastApiDiag = `PF ${opName} net err: ${err?.message || err}`;
        abortedOnError = true;
        break;
      }

      if (!res.ok) {
        session.lastApiDiag = `PF ${opName} HTTP ${res.status} (${activeMethod}, limit=${pageSize})`;
        if (page === 0 && !triedAltMethod) {
          triedAltMethod = true;
          activeMethod = activeMethod === "POST" ? "GET" : "POST";
          page--;
          continue;
        }
        if (page === 0 && pageSize > 50) {
          pageSize = 50;
          page--;
          continue;
        }
        abortedOnError = true;
        break;
      }

      let data;
      try {
        data = await res.json();
      } catch (_) {
        abortedOnError = true;
        break;
      }

      const pl = data?.data?.playlistV2 || data?.data?.playlist;
      const content = pl?.content || pl?.tracks;
      const items = content?.items;
      if (!Array.isArray(items) || items.length === 0) {
        if (page === 0 && pageSize > 50) {
          pageSize = 50;
          page--;
          continue;
        }
        break;
      }

      const reportedTotal = content?.totalCount ?? content?.pagingInfo?.totalCount;
      if (typeof reportedTotal === "number" && reportedTotal > 0) {
        totalCount = reportedTotal;
      }

      let addedThisPage = 0;
      for (const item of items) {
        const parsed = extractTrackFromPathfinderItem(item);
        if (parsed && !seen.has(parsed.trackId)) {
          seen.add(parsed.trackId);
          tracks.push(parsed);
          addedThisPage++;
        }
      }

      reportProgress(tracks.length, Number.isFinite(totalCount) ? totalCount : 0);
      offset += items.length;

      if (addedThisPage === 0) {
        emptyStreak++;
        if (emptyStreak >= 2) break;
      } else {
        emptyStreak = 0;
      }
    }

    if (!tracks.length) return null;
    const reachedEnd =
      !abortedOnError &&
      ((Number.isFinite(totalCount) && offset >= totalCount) ||
        (!Number.isFinite(totalCount) && tracks.length > 0));
    session.lastApiDiag = `PF ${opName} OK: ${tracks.length}/${Number.isFinite(totalCount) ? totalCount : "?"} (end=${reachedEnd})`;
    return {
      tracks,
      totalCount: Number.isFinite(totalCount) ? totalCount : tracks.length,
      reachedEnd
    };
  }

  async function fetchViaPathfinderPlaylist(playlistId, reportProgress) {
    // Prioritize fetchPlaylistContents, fetchPlaylist, then any other captured playlist op
    const preferred = ["fetchPlaylistContents", "fetchPlaylist"];
    const dynamic = Object.entries(session.opTemplates)
      .filter(([name, tpl]) => !preferred.includes(name) && (tpl.isPlaylistOp || /playlist/i.test(name)))
      .map(([name]) => name);
    const candidates = [...preferred, ...dynamic];

    let best = null;
    for (const opName of candidates) {
      if (!session.opTemplates[opName]) continue;
      const res = await fetchViaPathfinderOp(opName, playlistId, reportProgress);
      if (res && res.tracks.length > (best?.tracks?.length || 0)) {
        best = res;
        // Stop immediately once we scanned through the entire playlist (even if some items were duplicates/local)
        if (best.reachedEnd || best.tracks.length >= best.totalCount) return best;
      }
    }
    return best;
  }

  async function fetchViaWebApiPaginated(firstUrl, reportProgress) {
    if (!session.bearer) return null;
    const seen = new Set();
    const tracks = [];
    let nextUrl = firstUrl;
    let totalCount = 0;
    let useClientToken = false;
    let abortedOnError = false;

    for (let page = 0; page < 250 && nextUrl; page++) {
      let res;
      try {
        res = await origFetch(nextUrl, {
          method: "GET",
          headers: buildWebApiHeaders(false, useClientToken)
        });
      } catch (err) {
        session.lastApiDiag = `WebAPI net err: ${err?.message || err}`;
        abortedOnError = true;
        break;
      }

      if ((res.status === 401 || res.status === 403) && page === 0 && !useClientToken && session.clientToken) {
        useClientToken = true;
        page--;
        continue;
      }

      if (!res.ok) {
        session.lastApiDiag = `WebAPI HTTP ${res.status} (${nextUrl.split("?")[0]})`;
        abortedOnError = true;
        break;
      }

      let data;
      try {
        data = await res.json();
      } catch (_) {
        abortedOnError = true;
        break;
      }

      const items = Array.isArray(data?.items) ? data.items : [];
      if (typeof data?.total === "number" && data.total > 0) {
        totalCount = data.total;
      }

      for (const item of items) {
        const parsed = extractTrackFromWebApiItem(item);
        if (parsed && !seen.has(parsed.trackId)) {
          seen.add(parsed.trackId);
          tracks.push(parsed);
        }
      }

      reportProgress(tracks.length, totalCount);
      nextUrl = data?.next || null;
      if (items.length === 0) break;
    }

    if (!tracks.length) return null;
    const reachedEnd = !abortedOnError && nextUrl === null;
    session.lastApiDiag = `WebAPI OK: ${tracks.length}/${totalCount || tracks.length} (end=${reachedEnd})`;
    return { tracks, totalCount: totalCount || tracks.length, reachedEnd };
  }

  async function fetchFullCollection(kind, id, reqId) {
    const reportProgress = (count, total) => {
      window.postMessage(
        { _fromBridge: true, type: "RAWSHUFFLE_SP_INDEX_PROGRESS", reqId, count, total },
        "*"
      );
    };

    try {
      tryReadInitialState();

      const hasTok = await ensureToken();
      if (!hasTok) {
        const passive = passivePlaylistCache.get(kind === "liked" ? "__liked_songs__" : id);
        if (passive && passive.tracks.size > 0) {
          return {
            ok: true,
            needsRefresh: true,
            tracks: Array.from(passive.tracks.values()),
            totalCount: passive.totalCount || passive.tracks.size,
            source: "initial-state"
          };
        }
        return {
          ok: false,
          needsRefresh: true,
          tracks: [],
          totalCount: 0,
          error: "Session not captured yet — refresh this Spotify tab once."
        };
      }

      let best = null; // { tracks, totalCount, source }

      const consider = (result, source) => {
        if (!result || !result.tracks?.length) return;
        if (!best || result.tracks.length > best.tracks.length || (result.reachedEnd && !best.reachedEnd && result.tracks.length >= best.tracks.length * 0.95)) {
          best = {
            tracks: result.tracks,
            totalCount: Math.max(result.totalCount || 0, result.tracks.length),
            reachedEnd: Boolean(result.reachedEnd),
            source
          };
        }
      };

      if (kind === "playlist") {
        // 1. Pathfinder (replays Spotify Web's own captured playlist query)
        const pfRes = await fetchViaPathfinderPlaylist(id, reportProgress);
        consider(pfRes, "pathfinder");

        // 2. Official Web API fallbacks (skip completely if Pathfinder already reached the end!)
        if (!best || (!best.reachedEnd && best.tracks.length < best.totalCount)) {
          const webTracks = await fetchViaWebApiPaginated(
            `https://api.spotify.com/v1/playlists/${encodeURIComponent(id)}/tracks?limit=100&offset=0&additional_types=track`,
            reportProgress
          );
          consider(webTracks, "webapi-tracks");
        }
        if (!best || (!best.reachedEnd && best.tracks.length < best.totalCount)) {
          const webItems = await fetchViaWebApiPaginated(
            `https://api.spotify.com/v1/playlists/${encodeURIComponent(id)}/items?limit=100&offset=0&additional_types=track`,
            reportProgress
          );
          consider(webItems, "webapi-items");
        }

        // 3. Passive cache fallback (from Pathfinder responses + initial-state)
        if (passivePlaylistCache.has(id)) {
          const entry = passivePlaylistCache.get(id);
          consider(
            { tracks: Array.from(entry.tracks.values()), totalCount: entry.totalCount },
            "passive-cache"
          );
        }
      } else if (kind === "liked") {
        const webLiked = await fetchViaWebApiPaginated(
          "https://api.spotify.com/v1/me/tracks?limit=50&offset=0",
          reportProgress
        );
        consider(webLiked, "webapi-liked");

        if (passivePlaylistCache.has("__liked_songs__")) {
          const entry = passivePlaylistCache.get("__liked_songs__");
          consider(
            { tracks: Array.from(entry.tracks.values()), totalCount: entry.totalCount },
            "passive-cache"
          );
        }
      } else if (kind === "album") {
        const webAlbum = await fetchViaWebApiPaginated(
          `https://api.spotify.com/v1/albums/${encodeURIComponent(id)}/tracks?limit=50&offset=0`,
          reportProgress
        );
        consider(webAlbum, "webapi-album");
      }

      if (best && best.tracks.length > 0) {
        return {
          ok: true,
          tracks: best.tracks,
          totalCount: best.totalCount,
          reachedEnd: Boolean(best.reachedEnd),
          source: best.source,
          diag: session.lastApiDiag
        };
      }
      return {
        ok: false,
        tracks: [],
        totalCount: 0,
        error: "Could not read full playlist from Spotify API.",
        diag: session.lastApiDiag
      };
    } catch (err) {
      return {
        ok: false,
        tracks: [],
        totalCount: 0,
        error: err?.message || "Unexpected error indexing Spotify playlist."
      };
    }
  }

  async function resolveDeviceId() {
    if (!session.bearer) return session.activeDeviceId || session.selfDeviceId;
    for (const withClientTok of [false, true]) {
      if (withClientTok && !session.clientToken) break;
      try {
        const res = await origFetch("https://api.spotify.com/v1/me/player/devices", {
          method: "GET",
          headers: buildWebApiHeaders(false, withClientTok)
        });
        if (res.ok) {
          const data = await res.json();
          const devices = Array.isArray(data?.devices) ? data.devices : [];
          const active = devices.find((d) => d.is_active && !d.is_restricted);
          if (active?.id) {
            session.activeDeviceId = active.id;
            return active.id;
          }
          const webPlayer = devices.find(
            (d) => !d.is_restricted && /web player/i.test(d.name || "")
          );
          if (webPlayer?.id) {
            session.activeDeviceId = webPlayer.id;
            return webPlayer.id;
          }
          const anyAllowed = devices.find((d) => !d.is_restricted);
          if (anyAllowed?.id) {
            session.activeDeviceId = anyAllowed.id;
            return anyAllowed.id;
          }
          break;
        }
        if (res.status !== 401 && res.status !== 403) break;
      } catch (_) {
        break;
      }
    }
    return session.activeDeviceId || (session.selfDeviceId ? session.selfDeviceId.replace(/^hobs_/, "") : null);
  }

  async function sendConnectStateCommand(commandObj) {
    if (!session.bearer || !session.spclientBase) return { ok: false, status: 0, reason: "NO_SPCLIENT" };
    const fromId = session.selfDeviceId || session.activeDeviceId;
    const toId = session.activeDeviceId || (session.selfDeviceId ? session.selfDeviceId.replace(/^hobs_/, "") : null);
    if (!fromId || !toId) return { ok: false, status: 0, reason: "NO_DEVICE_ID" };

    try {
      const url = `${session.spclientBase}/connect-state/v1/player/command/from/${encodeURIComponent(fromId)}/to/${encodeURIComponent(toId)}`;
      const res = await origFetch(url, {
        method: "POST",
        headers: buildInternalHeaders(true),
        body: JSON.stringify({ command: commandObj })
      });
      if (res.ok || res.status === 204 || res.status === 202) {
        return { ok: true, status: res.status };
      }
      return { ok: false, status: res.status, reason: `SPCLIENT_${res.status}` };
    } catch (err) {
      return { ok: false, status: 0, reason: err?.message || "SPCLIENT_FETCH_ERROR" };
    }
  }

  async function playTrackViaApi({ trackUri, contextUri, positionIndex }) {
    try {
      const hasTok = await ensureToken();
      if (!hasTok) {
        session.lastPlayDiag = "NO_TOKEN";
        return { ok: false, status: 0, reason: "NO_TOKEN" };
      }

      const deviceId = await resolveDeviceId();
      const endpoints = [];
      if (deviceId) {
        endpoints.push(`https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(deviceId)}`);
      }
      endpoints.push("https://api.spotify.com/v1/me/player/play");

      const payloads = [];
      if (contextUri) {
        payloads.push({ context_uri: contextUri, offset: { uri: trackUri } });
        if (typeof positionIndex === "number" && positionIndex >= 0) {
          payloads.push({ context_uri: contextUri, offset: { position: positionIndex } });
        }
      }
      payloads.push({ uris: [trackUri] });

      let lastStatus = 0;
      let lastReason = "";

      // Tier 1: Web API PUT /v1/me/player/play (tries clean headers, retries with client-token on 401/403)
      for (const endpoint of endpoints) {
        let endpointNotFound = false;
        let useClientTok = false;
        for (let pIdx = 0; pIdx < payloads.length; pIdx++) {
          const payload = payloads[pIdx];
          let res;
          try {
            res = await origFetch(endpoint, {
              method: "PUT",
              headers: buildWebApiHeaders(true, useClientTok),
              body: JSON.stringify(payload)
            });
          } catch (err) {
            lastReason = err?.message || "WEBAPI_NETWORK_ERROR";
            break;
          }

          if (res.ok || res.status === 204 || res.status === 202) {
            session.lastPlayDiag = `webapi OK (${res.status})`;
            return { ok: true, status: res.status, via: "webapi" };
          }

          if ((res.status === 401 || res.status === 403) && !useClientTok && session.clientToken) {
            useClientTok = true;
            pIdx--;
            continue;
          }

          lastStatus = res.status;
          try {
            const errJson = await res.json();
            lastReason = errJson?.error?.reason || errJson?.error?.message || `HTTP ${res.status}`;
          } catch (_) {
            lastReason = `HTTP ${res.status}`;
          }

          if (res.status === 404) {
            endpointNotFound = true;
            break;
          }
          if (res.status === 401 || res.status === 403) {
            break;
          }
        }
        if (!endpointNotFound && (lastStatus === 401 || lastStatus === 403)) {
          break;
        }
      }

      // Tier 2: Native Spotify Web spclient Connect State play command
      if (session.spclientBase) {
        const spCmd = {
          endpoint: "play",
          context: contextUri
            ? { uri: contextUri, url: `context://${contextUri}`, metadata: {} }
            : {
                uri: trackUri,
                url: `context://${trackUri}`,
                pages: [{ tracks: [{ uri: trackUri }] }],
                metadata: {}
              },
          options: {
            skip_to: { track_uri: trackUri },
            player_options_override: { shuffling_context: false }
          },
          logging_params: {
            command_initiated_time: Date.now()
          }
        };
        const spRes = await sendConnectStateCommand(spCmd);
        if (spRes.ok) {
          session.lastPlayDiag = `spclient OK (${spRes.status})`;
          return { ok: true, status: spRes.status, via: "spclient" };
        }
        session.lastPlayDiag = `webapi=${lastReason || lastStatus}, spclient=${spRes.reason}`;
        if (!lastReason) lastReason = spRes.reason;
      } else {
        session.lastPlayDiag = `webapi=${lastReason || lastStatus}, no spclient`;
      }

      return { ok: false, status: lastStatus, reason: lastReason || "PLAY_FAILED" };
    } catch (err) {
      session.lastPlayDiag = `exception=${err?.message || err}`;
      return { ok: false, status: 0, reason: err?.message || "PLAY_EXCEPTION" };
    }
  }

  async function disableShuffleViaApi() {
    if (!session.bearer) return { ok: false };
    let ok = false;

    try {
      const deviceId = session.activeDeviceId || (await resolveDeviceId());
      const qs = deviceId
        ? `?state=false&device_id=${encodeURIComponent(deviceId)}`
        : "?state=false";
      const res = await origFetch(`https://api.spotify.com/v1/me/player/shuffle${qs}`, {
        method: "PUT",
        headers: buildWebApiHeaders(false, false)
      });
      if (res.ok || res.status === 204) ok = true;
    } catch (_) {}

    if (session.spclientBase) {
      const r1 = await sendConnectStateCommand({
        endpoint: "set_shuffling_context",
        value: false
      });
      if (r1.ok) ok = true;
    }

    return { ok };
  }

  window.addEventListener("message", async (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || typeof msg.type !== "string" || msg._fromBridge) return;

    if (msg.type === "RAWSHUFFLE_SP_PING") {
      tryReadInitialState();
      notifyBridgeState();
      pollMediaSessionMetadata(true);
      return;
    }

    if (msg.type === "RAWSHUFFLE_SP_MEDIA_SESSION_STATE") {
      applySpMediaSessionState(msg.active);
      return;
    }

    if (msg.type === "RAWSHUFFLE_SP_FETCH_PLAYLIST") {
      const res = await fetchFullCollection(msg.kind, msg.id, msg.reqId);
      window.postMessage(
        { _fromBridge: true, type: "RAWSHUFFLE_SP_FETCH_PLAYLIST_RESULT", reqId: msg.reqId, ...res },
        "*"
      );
      return;
    }

    if (msg.type === "RAWSHUFFLE_SP_PLAY_TRACK") {
      const res = await playTrackViaApi(msg);
      window.postMessage(
        { _fromBridge: true, type: "RAWSHUFFLE_SP_PLAY_TRACK_RESULT", reqId: msg.reqId, ...res },
        "*"
      );
      return;
    }

    if (msg.type === "RAWSHUFFLE_SP_DISABLE_SHUFFLE") {
      const res = await disableShuffleViaApi();
      window.postMessage(
        { _fromBridge: true, type: "RAWSHUFFLE_SP_DISABLE_SHUFFLE_RESULT", reqId: msg.reqId, ...res },
        "*"
      );
    }
  });
})();

}

// === RawShuffle YouTube & YouTube Music Controller ===
if (window.location.hostname === "www.youtube.com" || window.location.hostname === "m.youtube.com" || window.location.hostname === "music.youtube.com") {
(() => {
  const boot = () => {
(() => {
  const api = window.__rawshuffleStandaloneApi;

  const SESSION_KEY_PREFIX = "rawshuffle_state_v9_";
  const AUTOPLAY_FLAG_KEY = "rawshuffle_force_autoplay";
  const YTM_ACTIVE_PL_KEY = "rawshuffle_ytm_active_pl_v1";
  const YTM_OWNED_MIX_KEY = "rawshuffle_ytm_owned_mix_v1";
  const BAR_POS_KEY = `rawshuffle_bar_pos_v1_${window.location.hostname}`;
  const BAR_COLLAPSED_KEY = `rawshuffle_bar_collapsed_v1_${window.location.hostname}`;

  const isMobileYouTube = window.location.hostname === "m.youtube.com";
  const isYouTubeMusic = window.location.hostname === "music.youtube.com";

  let settings = {
    enabled: false,
    autoDisableYtShuffle: true,
    reduceRepeats: false,
    lavaRandEnabled: false,
    ytBarFloating: false,
    customHotkeys: null
  };
  let companionConnected = false;
  let customHotkeyListener = null;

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
  let isDraggingBar = false;
  let isBarCollapsed = false;
  let livePlayerVideoId = null;
  let declaredPlaylistTotal = null;
  let lastNavCompletedAt = 0;
  let lastPopupDismissAt = 0;
  let lastNavStartedAt = 0;
  let lastUserPauseAt = 0;
  let lastManualSeekAt = 0;
  let pendingAutoplay = null; // { videoId, beforeVid, startedAt, expiresAt, navConfirmed, seeksDone }
  let autoplayWatchdogTimer = null;
  let navFallbackTimer = null;
  const pairedVideoIdMap = new Map(); // resolved OMV/counterpart videoId -> playlist source videoId
  const ownedYtmMixIds = new Set();
  let ytmSourcePlaylistId = null;
  try {
    ytmSourcePlaylistId = sessionStorage.getItem(YTM_ACTIVE_PL_KEY) || null;
    const savedMix = sessionStorage.getItem(YTM_OWNED_MIX_KEY);
    if (savedMix) ownedYtmMixIds.add(savedMix);
  } catch (_) {}

  function isAutoMixPlaylistId(pid) {
    return typeof pid === "string" && (pid.startsWith("RDAMVM") || pid.startsWith("RDAMPL"));
  }

  try {
    isBarCollapsed = localStorage.getItem(BAR_COLLAPSED_KEY) === "1";
  } catch (_) {}

  // Inject main-world SPA navigation & ytcfg bridge once
  function injectPageBridge() {
    // Inline page-bridge already runs in MAIN world for Userscript, LiveContainer & Android builds
  }

  function requestLiveYtCfg(timeoutMs = 550) {
    return new Promise((resolve) => {
      injectPageBridge();
      const requestId = `cfg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        window.removeEventListener("message", onMsg);
        resolve(null);
      }, timeoutMs);

      function onMsg(event) {
        if (event.source !== window) return;
        const d = event.data;
        if (!d || d.type !== "RAWSHUFFLE_YTCFG_DATA" || d.requestId !== requestId) return;
        if (done) return;
        done = true;
        clearTimeout(timer);
        window.removeEventListener("message", onMsg);
        resolve(d.cfg || null);
      }

      window.addEventListener("message", onMsg);
      window.postMessage({ type: "RAWSHUFFLE_GET_YTCFG", requestId }, window.location.origin);
    });
  }

  function syncMediaSessionState() {
    const active = Boolean(settings.enabled && getPlaylistIdFromUrl());
    window.postMessage({ type: "RAWSHUFFLE_MEDIA_SESSION_STATE", active }, "*");
    syncNativeNowPlaying();
  }

  function syncNativeNowPlaying() {
    try {
      const iosHandler = window.webkit?.messageHandlers?.rawshuffleNowPlaying;
      const androidBridge = window.RawShuffleAndroid;
      if (!iosHandler && !androidBridge) return;
      const curIdx = getCurrentTrackIndex();
      const track = curIdx >= 0 ? playlistTracks[curIdx] : null;
      const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
      const title = track?.title || document.title.replace(/\s*-\s*YouTube(\s+Music)?$/i, "").trim() || "RawShuffle";
      const artist = track?.artist || track?.channel || (isYouTubeMusic ? "YouTube Music" : "YouTube");
      const playing = Boolean(video && !video.paused && !video.ended);
      const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
      const currentTime = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;
      const index = curIdx >= 0 ? curIdx + 1 : 0;
      const total = playlistTracks.length;
      if (iosHandler) {
        iosHandler.postMessage({ title, artist, playing, duration, currentTime, index, total });
      }
      if (androidBridge && typeof androidBridge.updateNowPlaying === "function") {
        androidBridge.updateNowPlaying(title, artist, playing, duration, currentTime, index, total);
      }
    } catch (_) {}
  }

  function getPlaylistIdFromUrl(urlStr = window.location.href) {
    try {
      const u = new URL(urlStr);
      const rawList = u.searchParams.get("list");
      if (isYouTubeMusic) {
        if (rawList && !isAutoMixPlaylistId(rawList)) {
          ytmSourcePlaylistId = rawList;
          try {
            sessionStorage.setItem(YTM_ACTIVE_PL_KEY, rawList);
          } catch (_) {}
          return rawList;
        }
        if (u.pathname === "/watch" && ytmSourcePlaylistId) {
          const isOwnedMix = Boolean(rawList && ownedYtmMixIds.has(rawList));
          if (isOwnedMix || (!rawList && (settings.enabled || currentPlaylistId === ytmSourcePlaylistId))) {
            return ytmSourcePlaylistId;
          }
          if (rawList && isAutoMixPlaylistId(rawList) && (settings.enabled || currentPlaylistId === ytmSourcePlaylistId)) {
            return ytmSourcePlaylistId;
          }
        }
        if (u.pathname !== "/watch" && !rawList) {
          return null;
        }
      }
      return rawList;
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

  function getActiveVideoId() {
    const urlVid = getVideoIdFromUrl();
    if (isYouTubeMusic) {
      if (livePlayerVideoId) return livePlayerVideoId;
      if (urlVid) return urlVid;
      // DOM fallback for YouTube Music bottom player bar link
      try {
        const titleLink = document.querySelector('ytmusic-player-bar a[href*="watch?v="]');
        if (titleLink?.href) {
          const v = getVideoIdFromUrl(titleLink.href);
          if (v) return v;
        }
      } catch (_) {}
      return null;
    }
    return urlVid || livePlayerVideoId || null;
  }

  function getCurrentTrackIndex() {
    if (!playlistTracks.length) return -1;
    const vid = getActiveVideoId();
    if (vid) {
      const urlIdx = parseInt(new URL(window.location.href).searchParams.get("index") || "", 10);
      if (!Number.isNaN(urlIdx) && playlistTracks[urlIdx - 1]?.videoId === vid) {
        return urlIdx - 1;
      }
      const byVid = playlistTracks.findIndex((t) => t.videoId === vid);
      if (byVid >= 0) return byVid;
      const mappedVid = pairedVideoIdMap.get(vid);
      if (mappedVid) {
        const byMapped = playlistTracks.findIndex((t) => t.videoId === mappedVid);
        if (byMapped >= 0) return byMapped;
      }
    }

    // Secondary fallback on YouTube Music: match currently playing title in ytmusic-player-bar
    if (isYouTubeMusic) {
      const barTitle = (document.querySelector("ytmusic-player-bar yt-formatted-string.title, ytmusic-player-bar .title, ytmusic-player-page .song-title"))?.textContent?.trim();
      if (barTitle) {
        const norm = barTitle.toLowerCase();
        const byTitle = playlistTracks.findIndex((t) => (t.title || "").trim().toLowerCase() === norm);
        if (byTitle >= 0) return byTitle;
      }
    }
    return -1;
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
  // Full 2,500+ Playlist Indexer (Public, Unlisted, Private, Liked Videos & YT Music)
  // -------------------------------------------------------------------------
  function decodeJsSingleQuotedJson(html, quoteIdx) {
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

    let p = idx + marker.length;
    while (p < html.length && /\s/.test(html[p])) p++;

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

  async function sha1Hex(str) {
    const hashBuf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(str));
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  /**
   * Generates modern YouTube Authorization headers for authenticated private playlists & Liked Videos:
   * - Primary (2025/2026 _u format when DATASYNC_ID / USER_SESSION_ID is present):
   *   SAPISIDHASH {ts}_{sha1(seed ts cookie origin)}_u SAPISID1PHASH ..._u SAPISID3PHASH ..._u
   * - Fallback (classic 3-token format without seed):
   *   SAPISIDHASH {ts}_{sha1(ts cookie origin)} SAPISID1PHASH ... SAPISID3PHASH ...
   */
  async function buildYouTubeAuthCandidates(origin, userSeed) {
    if (!crypto?.subtle) return [];
    const sapisid = getCookie("SAPISID");
    const sapisid1p = getCookie("__Secure-1PAPISID");
    const sapisid3p = getCookie("__Secure-3PAPISID");
    const primaryCookie = sapisid || sapisid3p || sapisid1p;
    if (!primaryCookie) return [];

    const ts = Math.floor(Date.now() / 1000);
    const makeHeader = async (seed) => {
      const parts = [];
      const suffix = seed ? "_u" : "";
      const hashOne = async (cookieVal) => {
        const msg = seed ? `${seed} ${ts} ${cookieVal} ${origin}` : `${ts} ${cookieVal} ${origin}`;
        const h = await sha1Hex(msg);
        return `${ts}_${h}${suffix}`;
      };
      if (primaryCookie) parts.push(`SAPISIDHASH ${await hashOne(primaryCookie)}`);
      if (sapisid1p) parts.push(`SAPISID1PHASH ${await hashOne(sapisid1p)}`);
      if (sapisid3p) parts.push(`SAPISID3PHASH ${await hashOne(sapisid3p)}`);
      return parts.join(" ");
    };

    const candidates = [];
    const cleanSeed = typeof userSeed === "string" ? userSeed.split("||")[0].trim() : "";
    if (cleanSeed) {
      candidates.push(await makeHeader(cleanSeed));
    }
    candidates.push(await makeHeader(""));
    return candidates;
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
    // Intentionally ignore reloadContinuationData (used by Suggestions 'Refresh' buttons)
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
    if (obj.playlistItemData && typeof obj.playlistItemData.videoId === "string") {
      return obj.playlistItemData.videoId;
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

  function normalizePlaylistId(pid) {
    const s = String(pid || "").trim();
    return s.startsWith("VL") && s.length > 2 ? s.slice(2) : s;
  }

  function findWatchPlaylistId(obj) {
    if (!obj || typeof obj !== "object") return null;
    if (obj.watchEndpoint && typeof obj.watchEndpoint.playlistId === "string") {
      return obj.watchEndpoint.playlistId;
    }
    if (Array.isArray(obj)) {
      for (const el of obj) {
        const res = findWatchPlaylistId(el);
        if (res) return res;
      }
      return null;
    }
    for (const k of Object.keys(obj)) {
      if (k === "menu" || k === "thumbnail" || k === "trackingParams") continue;
      const res = findWatchPlaylistId(obj[k]);
      if (res) return res;
    }
    return null;
  }

  function extractMusicResponsiveItem(mr, expectedPlaylistId = null) {
    if (!mr || typeof mr !== "object") return null;
    const playWatch =
      mr.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint ||
      null;
    const vid = mr.playlistItemData?.videoId || playWatch?.videoId || findFirstVideoInItem(mr);
    if (!vid || !/^[a-zA-Z0-9_-]{11}$/.test(vid)) return null;

    // Verify item belongs to this playlist (rejects Suggestions / Radio RDAMVM tracks)
    if (expectedPlaylistId) {
      const targetNorm = normalizePlaylistId(expectedPlaylistId);
      const itemPidRaw = playWatch?.playlistId || findWatchPlaylistId(mr);
      if (itemPidRaw) {
        const itemNorm = normalizePlaylistId(itemPidRaw);
        if (itemNorm !== targetNorm) {
          return null;
        }
      }
    }

    const cols = Array.isArray(mr.flexColumns) ? mr.flexColumns : [];
    const col0 = extractTextNode(cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
    const col1Runs = cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
    let artist = "";
    if (Array.isArray(col1Runs) && col1Runs.length > 0) {
      const nonSep = col1Runs
        .map((r) => (r.text || "").trim())
        .filter((t) => t && t !== "•" && t !== "·" && t !== "&" && t !== ",");
      artist = nonSep[0] || "";
    } else {
      artist = extractTextNode(cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text);
    }
    const col2 = extractTextNode(cols[2]?.musicResponsiveListItemFlexColumnRenderer?.text);

    const thumbs =
      mr.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ||
      mr.thumbnail?.thumbnails ||
      [];
    const bestThumb = Array.isArray(thumbs) && thumbs.length > 0
      ? (thumbs[thumbs.length - 1]?.url || thumbs[0]?.url || "")
      : "";
    const musicVideoType =
      playWatch?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType || "";
    const playlistSetVideoId =
      playWatch?.playlistSetVideoId || mr.playlistItemData?.playlistSetVideoId || "";
    const watchParams = playWatch?.params || "";

    return {
      videoId: vid,
      title: col0 || findFirstTitleInItem(mr) || "Untitled",
      artist: cleanYouTubeArtistName(artist),
      channel: artist,
      album: col2 || "",
      thumbnail: bestThumb,
      musicVideoType,
      playlistSetVideoId,
      watchParams
    };
  }

  // Extract exact declared song/video count from YouTube Music or YouTube playlist header
  function extractDeclaredPlaylistCount(rootNode) {
    let found = null;
    const visit = (node) => {
      if (!node || typeof node !== "object" || found !== null) return;
      if (Array.isArray(node)) {
        for (const el of node) visit(el);
        return;
      }
      // Check header renderers only
      const header =
        node.musicResponsiveHeaderRenderer ||
        node.musicDetailHeaderRenderer ||
        node.playlistHeaderRenderer;
      if (header) {
        const textBlocks = [header.secondSubtitle, header.subtitle, header.numVideosText, header.stats];
        const checkText = (txt) => {
          if (!txt) return;
          // Match exact integer counts like "2,472 songs", "350 tracks", "128 videos" (skip "1.2K")
          const m = txt.match(/\b(\d{1,3}(?:,\d{3})*|\d+)\s+(?:songs?|tracks?|videos?|items?)\b/i);
          if (m) {
            const n = parseInt(m[1].replace(/,/g, ""), 10);
            if (Number.isFinite(n) && n > 0) found = n;
          }
        };
        for (const tb of textBlocks) {
          if (!tb) continue;
          if (Array.isArray(tb)) {
            tb.forEach((x) => checkText(extractTextNode(x)));
          } else {
            if (Array.isArray(tb.runs)) {
              tb.runs.forEach((r) => checkText(r.text || ""));
            }
            checkText(extractTextNode(tb));
          }
          if (found !== null) return;
        }
      }
      for (const k of Object.keys(node)) {
        if (k === "musicPlaylistShelfRenderer" || k === "musicShelfRenderer" || k === "musicCarouselShelfRenderer") {
          continue;
        }
        visit(node[k]);
      }
    };
    visit(rootNode);
    return found;
  }

  /**
   * Strict YouTube Music Playlist-Only Extractor:
   * - Initial browse: reads ONLY from musicPlaylistShelfRenderer (or untitled album musicShelfRenderer).
   *   NEVER touches outer sectionListRenderer.continuations, Suggestions (musicShelfRenderer),
   *   Related playlists (musicCarouselShelfRenderer), or reloadContinuationData ("Refresh").
   * - Continuation browse: reads ONLY from musicPlaylistShelfContinuation and appendContinuationItemsAction.
   *   NEVER touches sectionListContinuation or Suggestions continuations.
   */
  function collectYtmPlaylistOnly(json, expectedPlaylistId, itemsOut, contOutSet, isContinuation = false) {
    if (!json || typeof json !== "object") return;

    const addFromContents = (contents) => {
      if (!Array.isArray(contents)) return;
      for (const entry of contents) {
        if (!entry || typeof entry !== "object") continue;
        if (entry.continuationItemRenderer) {
          const tok = entry.continuationItemRenderer.continuationEndpoint?.continuationCommand?.token;
          if (typeof tok === "string" && tok) contOutSet.add(tok);
          continue;
        }
        const mr = entry.musicResponsiveListItemRenderer;
        if (mr) {
          const parsed = extractMusicResponsiveItem(mr, expectedPlaylistId);
          if (parsed) {
            itemsOut.push({ ...parsed, index: itemsOut.length + 1 });
          }
        }
      }
    };

    const addShelfContinuations = (shelf) => {
      if (!shelf || typeof shelf !== "object") return;
      if (Array.isArray(shelf.continuations)) {
        for (const c of shelf.continuations) {
          const tok = c?.nextContinuationData?.continuation;
          if (typeof tok === "string" && tok) contOutSet.add(tok);
        }
      }
    };

    if (isContinuation) {
      // 1. Classic YTM playlist shelf continuation
      const shelfCont = json.continuationContents?.musicPlaylistShelfContinuation;
      if (shelfCont) {
        addFromContents(shelfCont.contents);
        addShelfContinuations(shelfCont);
      }

      // 2. Modern YTM appendContinuationItemsAction (ignore suggestions/section targets)
      const actions = json.onResponseReceivedActions;
      if (Array.isArray(actions)) {
        for (const act of actions) {
          const append = act?.appendContinuationItemsAction;
          if (!append || !Array.isArray(append.continuationItems)) continue;
          const targetId = String(append.targetId || "").toLowerCase();
          if (targetId.includes("suggest") || targetId.includes("related") || targetId.includes("recommend")) {
            continue;
          }
          addFromContents(append.continuationItems);
        }
      }
      return;
    }

    // Initial browse response: locate musicPlaylistShelfRenderer strictly
    const playlistShelves = [];
    const fallbackAlbumShelves = [];

    const findShelves = (node) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const el of node) findShelves(el);
        return;
      }
      if (node.musicCarouselShelfRenderer || node.musicTwoRowItemRenderer) return;
      if (node.musicPlaylistShelfRenderer) {
        playlistShelves.push(node.musicPlaylistShelfRenderer);
        return;
      }
      if (node.musicShelfRenderer) {
        // Keep only untitled album shelves (OLAK5uy_...); reject "Suggestions" / "Recommended" shelves
        const shelfTitle = extractTextNode(node.musicShelfRenderer.title).toLowerCase();
        const isSuggestions =
          shelfTitle.includes("suggest") ||
          shelfTitle.includes("recommend") ||
          shelfTitle.includes("related") ||
          Boolean(node.musicShelfRenderer.bottomEndpoint);
        if (!isSuggestions) {
          fallbackAlbumShelves.push(node.musicShelfRenderer);
        }
        return;
      }
      for (const k of Object.keys(node)) {
        if (k === "header" || k === "topbar" || k === "microformat" || k === "responseContext" || k === "frameworkUpdates") {
          continue;
        }
        findShelves(node[k]);
      }
    };

    findShelves(json);

    const shelvesToUse = playlistShelves.length > 0 ? playlistShelves : fallbackAlbumShelves.slice(0, 1);
    for (const shelf of shelvesToUse) {
      addFromContents(shelf.contents);
      addShelfContinuations(shelf);
    }
  }

  function collectPlaylistItemsAndContinuation(node, itemsOut, contOutSet) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const el of node) collectPlaylistItemsAndContinuation(el, itemsOut, contOutSet);
      return;
    }

    // Skip recommended/related carousels & shelves on YT Music so they never mix into the playlist
    if (node.musicCarouselShelfRenderer || node.musicTwoRowItemRenderer) {
      return;
    }

    // 1. Classic playlistVideoRenderer / playlistPanelVideoRenderer (desktop, mobile & queue)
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

    // 2. YouTube Music musicResponsiveListItemRenderer
    const mr = node.musicResponsiveListItemRenderer;
    if (mr) {
      const parsed = extractMusicResponsiveItem(mr);
      if (parsed) {
        itemsOut.push({
          ...parsed,
          index: itemsOut.length + 1
        });
      }
      return;
    }

    // 3. Modern YouTube lockupViewModel (2025/2026 playlist continuation format)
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

    // 4. Direct appendContinuationItemsAction -> continuationItems array
    if (Array.isArray(node.continuationItems)) {
      for (const item of node.continuationItems) {
        if (!item || typeof item !== "object") continue;
        if (item.continuationItemRenderer) {
          extractContinuationTokens(item.continuationItemRenderer, contOutSet);
          continue;
        }
        if (
          item.playlistVideoRenderer?.videoId ||
          item.playlistPanelVideoRenderer?.videoId ||
          item.musicResponsiveListItemRenderer ||
          item.lockupViewModel
        ) {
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

    // 5. Continuation inside a continuationItemRenderer
    if (node.continuationItemRenderer) {
      extractContinuationTokens(node.continuationItemRenderer, contOutSet);
      return;
    }

    // 6. Legacy / YT Music continuations arrays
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
        key === "frameworkUpdates" ||
        key === "musicCarouselShelfRenderer"
      ) {
        continue;
      }
      collectPlaylistItemsAndContinuation(node[key], itemsOut, contOutSet);
    }
  }

  async function fetchInnerTubeBrowse({
    apiOrigin,
    apiKey,
    clientNameId,
    clientNameStr,
    clientVersion,
    visitorData,
    sessionIndex,
    delegatedSessionId,
    hl,
    gl,
    authCandidates,
    bodyPayload,
    extraQuery = ""
  }) {
    const baseHeaders = {
      "Content-Type": "application/json",
      "X-YouTube-Client-Name": String(clientNameId),
      "X-YouTube-Client-Version": clientVersion,
      "X-Origin": apiOrigin,
      "X-Goog-AuthUser": sessionIndex != null ? String(sessionIndex) : "0"
    };
    if (visitorData) baseHeaders["X-Goog-Visitor-Id"] = visitorData;
    if (delegatedSessionId) baseHeaders["X-Goog-PageId"] = delegatedSessionId;
    if (authCandidates.length > 0) baseHeaders["X-YouTube-Bootstrap-Logged-In"] = "true";

    const contextClient = {
      clientName: clientNameStr,
      clientVersion,
      ...(visitorData ? { visitorData } : {}),
      ...(hl ? { hl } : {}),
      ...(gl ? { gl } : {})
    };
    const contextUser = {
      lockedSafetyMode: false,
      ...(delegatedSessionId ? { onBehalfOfUser: delegatedSessionId } : {})
    };

    const reqBody = JSON.stringify({
      context: {
        client: contextClient,
        user: contextUser
      },
      ...bodyPayload
    });

    const reqUrl = `${apiOrigin}/youtubei/v1/browse?key=${encodeURIComponent(apiKey)}&prettyPrint=false${extraQuery}`;

    // Try authenticated candidates first (_u multi-token -> classic multi-token), then unauthenticated fallback
    const headerAttempts = [...authCandidates.map((auth) => ({ ...baseHeaders, Authorization: auth })), baseHeaders];
    let lastRes = null;
    for (const headers of headerAttempts) {
      const res = await fetch(reqUrl, {
        method: "POST",
        credentials: "include",
        headers,
        body: reqBody
      });
      lastRes = res;
      if (res.ok) return res;
      if (res.status !== 401 && res.status !== 403) break;
    }
    return lastRes;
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
      // ALWAYS same-origin so www.youtube.com, m.youtube.com, AND music.youtube.com never hit CORS!
      const apiOrigin = window.location.origin;
      const liveCfg = await requestLiveYtCfg();

      let apiKey = liveCfg?.apiKey || null;
      let clientVersion = liveCfg?.clientVersion || (isYouTubeMusic ? "1.20261201.01.00" : "2.20261201.00.00");
      let clientNameId = liveCfg?.clientNameId || (isYouTubeMusic ? "67" : isMobileYouTube ? "2" : "1");
      let clientNameStr = liveCfg?.clientNameStr || (clientNameId === "67" ? "WEB_REMIX" : clientNameId === "2" ? "MWEB" : "WEB");
      let visitorData = liveCfg?.visitorData || undefined;
      let sessionIndex = liveCfg?.sessionIndex ?? "0";
      let delegatedSessionId = liveCfg?.delegatedSessionId || null;
      let userSeed = liveCfg?.datasyncId || liveCfg?.userSessionId || "";
      let hl = liveCfg?.hl;
      let gl = liveCfg?.gl;

      const items = [];
      const initialConts = new Set();

      // Helper to enrich ytcfg fields from HTML when liveCfg was incomplete
      const parseCfgFromHtml = (html) => {
        if (!apiKey) apiKey = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1] || null;
        const cv = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1];
        if (!liveCfg?.clientVersion && cv) clientVersion = cv;
        const cnId = html.match(/"INNERTUBE_CONTEXT_CLIENT_NAME":(\d+)/)?.[1];
        if (!liveCfg?.clientNameId && cnId) {
          clientNameId = cnId;
          clientNameStr = cnId === "67" ? "WEB_REMIX" : cnId === "2" ? "MWEB" : "WEB";
        }
        if (!visitorData) visitorData = html.match(/"VISITOR_DATA":"([^"]+)"/)?.[1] || undefined;
        const si = html.match(/"SESSION_INDEX":"([^"]*)"/)?.[1];
        if (si !== undefined && !liveCfg?.sessionIndex) sessionIndex = si || "0";
        if (!delegatedSessionId) delegatedSessionId = html.match(/"DELEGATED_SESSION_ID":"([^"]+)"/)?.[1] || null;
        if (!userSeed) {
          userSeed =
            html.match(/"DATASYNC_ID":"([^"]+)"/)?.[1] ||
            html.match(/"USER_SESSION_ID":"([^"]+)"/)?.[1] ||
            "";
        }
      };

      let authCandidates = await buildYouTubeAuthCandidates(apiOrigin, userSeed);

      declaredPlaylistTotal = null;

      if (isYouTubeMusic) {
        // Ensure we have API key + auth seeds from same-origin YT Music HTML if liveCfg missed them
        if (!apiKey || !userSeed) {
          const resp = await fetch(`${apiOrigin}/playlist?list=${encodeURIComponent(playlistId)}`, {
            credentials: "include"
          }).catch(() => null);
          if (resp && resp.ok) {
            const html = await resp.text();
            parseCfgFromHtml(html);
            authCandidates = await buildYouTubeAuthCandidates(apiOrigin, userSeed);
          }
        }

        if (apiKey) {
          const browseId = playlistId.startsWith("VL") ? playlistId : `VL${playlistId}`;
          const firstRes = await fetchInnerTubeBrowse({
            apiOrigin,
            apiKey,
            clientNameId,
            clientNameStr,
            clientVersion,
            visitorData,
            sessionIndex,
            delegatedSessionId,
            hl,
            gl,
            authCandidates,
            bodyPayload: { browseId }
          });

          if (firstRes && firstRes.ok) {
            const firstJson = await firstRes.json();
            declaredPlaylistTotal = extractDeclaredPlaylistCount(firstJson);
            collectYtmPlaylistOnly(firstJson, playlistId, items, initialConts, false);
            renderUI(items.length);
          }
        }
      } else {
        // Desktop & Mobile YouTube: fetch same-origin playlist HTML for initial page + ytcfg fallback
        const resp = await fetch(`${apiOrigin}/playlist?list=${encodeURIComponent(playlistId)}`, {
          credentials: "include"
        });
        if (!resp.ok) throw new Error(`Could not load playlist (${resp.status})`);
        const html = await resp.text();
        parseCfgFromHtml(html);
        authCandidates = await buildYouTubeAuthCandidates(apiOrigin, userSeed);

        const initialData =
          extractJsonAfterMarker(html, "var ytInitialData =") ||
          extractJsonAfterMarker(html, 'window["ytInitialData"] =') ||
          extractJsonAfterMarker(html, "ytInitialData =");

        if (initialData) {
          declaredPlaylistTotal = extractDeclaredPlaylistCount(initialData);
          collectPlaylistItemsAndContinuation(initialData, items, initialConts);
          renderUI(items.length);
        } else if (apiKey) {
          // Fallback directly to InnerTube browse if HTML didn't embed ytInitialData
          const browseId = playlistId.startsWith("VL") ? playlistId : `VL${playlistId}`;
          const firstRes = await fetchInnerTubeBrowse({
            apiOrigin,
            apiKey,
            clientNameId,
            clientNameStr,
            clientVersion,
            visitorData,
            sessionIndex,
            delegatedSessionId,
            hl,
            gl,
            authCandidates,
            bodyPayload: { browseId }
          });
          if (firstRes && firstRes.ok) {
            const firstJson = await firstRes.json();
            collectPlaylistItemsAndContinuation(firstJson, items, initialConts);
            renderUI(items.length);
          }
        }
      }

      // Follow all continuation pages (supports up to ~15,000 tracks across Public, Unlisted, Private, LL & LM)
      const queue = Array.from(initialConts);
      const seenTokens = new Set();
      let safetyPages = 0;

      while (queue.length > 0 && apiKey && safetyPages < 150) {
        // Hard stop once we've reached the playlist's exact declared track count
        if (declaredPlaylistTotal && items.length >= declaredPlaylistTotal) {
          break;
        }
        const token = queue.shift();
        if (!token || seenTokens.has(token)) continue;
        seenTokens.add(token);
        safetyPages++;

        let pageRes = await fetchInnerTubeBrowse({
          apiOrigin,
          apiKey,
          clientNameId,
          clientNameStr,
          clientVersion,
          visitorData,
          sessionIndex,
          delegatedSessionId,
          hl,
          gl,
          authCandidates,
          bodyPayload: { continuation: token }
        });

        let pageJson = pageRes && pageRes.ok ? await pageRes.json() : null;
        const prevCount = items.length;
        const nextConts = new Set();

        if (pageJson) {
          if (isYouTubeMusic) {
            collectYtmPlaylistOnly(pageJson, playlistId, items, nextConts, true);
          } else {
            collectPlaylistItemsAndContinuation(pageJson, items, nextConts);
          }
        }

        // YT Music sometimes expects ctoken/continuation in query string for classic musicPlaylistShelfContinuation tokens
        if (isYouTubeMusic && items.length === prevCount && nextConts.size === 0) {
          const qs = `&ctoken=${encodeURIComponent(token)}&continuation=${encodeURIComponent(token)}&type=next`;
          pageRes = await fetchInnerTubeBrowse({
            apiOrigin,
            apiKey,
            clientNameId,
            clientNameStr,
            clientVersion,
            visitorData,
            sessionIndex,
            delegatedSessionId,
            hl,
            gl,
            authCandidates,
            bodyPayload: {},
            extraQuery: qs
          });
          if (pageRes && pageRes.ok) {
            pageJson = await pageRes.json();
            collectYtmPlaylistOnly(pageJson, playlistId, items, nextConts, true);
          }
        }

        // Stop if a continuation produced 0 valid playlist tracks on YouTube Music
        if (isYouTubeMusic && items.length === prevCount) {
          break;
        }

        if (declaredPlaylistTotal && items.length >= declaredPlaylistTotal) {
          if (items.length > declaredPlaylistTotal) {
            items.length = declaredPlaylistTotal;
          }
          renderUI(items.length);
          break;
        }

        for (const t of nextConts) {
          if (!seenTokens.has(t)) queue.push(t);
        }
        console.debug(`[RawShuffle] Page ${safetyPages}: ${items.length} tracks total, ${queue.length} token(s) queued`);
        renderUI(items.length);
      }

      // DOM Fallback (covers Radio mixes or currently loaded queue panels)
      if (items.length === 0) {
        const domNodes = document.querySelectorAll(
          isYouTubeMusic
            ? 'ytmusic-playlist-shelf-renderer ytmusic-responsive-list-item-renderer a[href*="watch?v="]'
            : 'ytd-playlist-panel-video-renderer a#wc-endpoint, ytm-playlist-panel-video-renderer a[href*="watch?v="], ytm-playlist-video-renderer a[href*="watch?v="]'
        );
        const seenDomIds = new Set();
        domNodes.forEach((a) => {
          const v = getVideoIdFromUrl(a.href);
          if (v && !seenDomIds.has(v)) {
            seenDomIds.add(v);
            const card = a.closest(
              "ytd-playlist-panel-video-renderer, ytm-playlist-panel-video-renderer, ytm-playlist-video-renderer, ytmusic-responsive-list-item-renderer, ytmusic-player-queue-item"
            );
            const rawByline =
              a.querySelector("#byline")?.textContent?.trim() ||
              card?.querySelector("#byline, .secondary-flex-columns, .byline, .compact-media-item-byline, .ytm-badge-and-byline-item-byline")?.textContent?.trim() ||
              "";
            const rawTitle =
              a.querySelector("#video-title")?.textContent?.trim() ||
              card?.querySelector(".song-title, .title, h4, .compact-media-item-headline, .media-item-headline")?.textContent?.trim() ||
              a.textContent?.trim() ||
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
    const now = Date.now();
    // Prevent accidental double-tap within 350ms, while allowing deliberate rapid skips to supersede cleanly
    if (now - lastNavStartedAt < 350) return;
    lastNavStartedAt = now;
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
      sessionStorage.setItem(AUTOPLAY_FLAG_KEY, JSON.stringify({ ts: Date.now(), videoId: track.videoId }));
    } catch (_) {}

    const prevActiveVid = getActiveVideoId();
    pendingAutoplay = {
      videoId: track.videoId,
      beforeVid: prevActiveVid,
      startedAt: Date.now(),
      expiresAt: Date.now() + 10000,
      navConfirmed: false
    };

    // Unlock & unmute immediately inside the user gesture before switching tracks (preserves Safari autoplay!)
    window.__rsUserPaused = false;
    lastNavCompletedAt = Date.now();
    ensureUnmuted();
    try {
      const vidEl = document.querySelector("video.html5-main-video") || document.querySelector("video");
      if (vidEl && vidEl.paused) {
        const pr = vidEl.play();
        if (pr && typeof pr.catch === "function") pr.catch(() => {});
      }
    } catch (_) {}

    // Optimistically reflect target track so YT Music counter updates smoothly without waiting for URL change
    livePlayerVideoId = track.videoId;
    renderUI();

    if (isYouTubeMusic && currentPlaylistId && !isAutoMixPlaylistId(currentPlaylistId)) {
      ytmSourcePlaylistId = currentPlaylistId;
      const mixId = `RDAMVM${track.videoId}`;
      ownedYtmMixIds.add(mixId);
      try {
        sessionStorage.setItem(YTM_ACTIVE_PL_KEY, currentPlaylistId);
        sessionStorage.setItem(YTM_OWNED_MIX_KEY, mixId);
      } catch (_) {}
    }

    const navPayload = {
      videoId: track.videoId,
      playlistId: currentPlaylistId,
      index: track.index,
      title: track.title || "",
      artist: track.artist || track.channel || "",
      thumbnail: track.thumbnail || `https://i.ytimg.com/vi/${track.videoId}/hqdefault.jpg`,
      musicVideoType: track.musicVideoType || "",
      playlistSetVideoId: track.playlistSetVideoId || "",
      watchParams: track.watchParams || ""
    };

    injectPageBridge();
    if (typeof window.__rawshuffleDirectNavigate === "function") {
      // Same-world synchronous dispatch (Userscripts / iOS / Android) preserves Safari user activation!
      window.__rawshuffleDirectNavigate(navPayload);
    } else {
      window.postMessage(
        {
          type: "RAWSHUFFLE_SPA_NAVIGATE",
          ...navPayload
        },
        window.location.origin
      );
    }

    if (navFallbackTimer) clearTimeout(navFallbackTimer);
    navFallbackTimer = setTimeout(() => {
      navFallbackTimer = null;
      isNavigating = false;
      window.postMessage({ type: "RAWSHUFFLE_GET_PLAYER_STATE" }, window.location.origin);
    }, isYouTubeMusic ? 2800 : 1500);
  }

  async function playNextRandomTrack() {
    if (Date.now() - lastNavStartedAt < 350) return;
    const pid = getPlaylistIdFromUrl();
    if (!pid) return;
    if (playlistTracks.length === 0 || currentPlaylistId !== pid) {
      await indexFullPlaylist(pid);
    }
    if (playlistTracks.length === 0) return;

    syncManualTrackToHistory();

    if (historyPointer >= 0 && historyPointer < historyStack.length - 1) {
      historyPointer++;
      jumpToTrackIndex(historyStack[historyPointer], false);
      return;
    }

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
    if (Date.now() - lastNavStartedAt < 350) return;
    syncManualTrackToHistory();
    if (historyPointer > 0) {
      historyPointer--;
      const prevIdx = historyStack[historyPointer];
      jumpToTrackIndex(prevIdx, false);
      return;
    }
    const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
    if (video) {
      video.currentTime = 0;
      video.play().catch(() => {});
    }
  }

  function syncBarPlayPauseIcon() {
    const btn = document.querySelector("#rawshuffle-bar .rs-playpause");
    if (!btn) return;
    const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
    const playing = Boolean(video && !video.paused && !video.ended);
    const nextSym = playing ? "⏸" : "▶";
    if (btn.textContent !== nextSym) {
      btn.textContent = nextSym;
      btn.title = playing ? "Pause" : "Play";
      btn.setAttribute("aria-label", playing ? "Pause" : "Play");
    }
  }

  function togglePlayPause() {
    const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
    if (!video) return;
    if (video.paused) {
      window.__rsUserPaused = false;
      video.play().catch(() => {});
    } else {
      window.__rsUserPaused = true;
      lastUserPauseAt = Date.now();
      clearPendingAutoplay();
      video.pause();
    }
    syncBarPlayPauseIcon();
    syncNativeNowPlaying();
  }

  function findBestVideoForPiP() {
    const all = Array.from(document.querySelectorAll("video"));
    if (!all.length) return null;
    // Prefer an active video with actual video frames (videoWidth > 0)
    const withFrames = all.find((v) => v.videoWidth > 0 && v.videoHeight > 0);
    if (withFrames) return withFrames;
    return all.find((v) => v.classList.contains("html5-main-video")) || all[0];
  }

  function isVideoInPiP(video) {
    if (!video) return false;
    return (
      video.webkitPresentationMode === "picture-in-picture" ||
      document.pictureInPictureElement === video
    );
  }

  /**
   * mode: "enter" (idempotent — NEVER closes an already-open PiP!), "exit", or "toggle"
   */
  function setPiPMode(video, mode = "toggle") {
    if (!video) return false;
    try {
      video.removeAttribute("disablepictureinpicture");
      try { video.disablePictureInPicture = false; } catch (_) {}
      video.playsInline = true;

      const currentlyInPiP = isVideoInPiP(video);
      if (mode === "enter" && currentlyInPiP) {
        return true; // Already in PiP — leave it untouched!
      }
      if (mode === "exit" && !currentlyInPiP) {
        return true;
      }
      const wantEnter = mode === "enter" ? true : mode === "exit" ? false : !currentlyInPiP;

      if (typeof video.webkitSetPresentationMode === "function") {
        const supportsPiP =
          typeof video.webkitSupportsPresentationMode !== "function" ||
          video.webkitSupportsPresentationMode("picture-in-picture");
        if (supportsPiP) {
          if (wantEnter && video.paused) {
            video.play().catch(() => {});
          }
          video.webkitSetPresentationMode(wantEnter ? "picture-in-picture" : "inline");
          return true;
        }
      }
      if (!wantEnter && document.pictureInPictureElement) {
        document.exitPictureInPicture().catch(() => {});
        return true;
      }
      if (wantEnter && typeof video.requestPictureInPicture === "function") {
        if (video.paused) video.play().catch(() => {});
        video.requestPictureInPicture().catch(() => {});
        return true;
      }
    } catch (_) {}
    return false;
  }

  function enterPiPOnVideo(video) {
    return setPiPMode(video, "enter");
  }

  function togglePictureInPicture() {
    window.__rsUserPaused = false;
    ensureUnmuted();

    let video = findBestVideoForPiP();
    if (!video) {
      showToast("Play a track first to open Miniplayer (PiP).");
      return false;
    }

    // YouTube Music special handling:
    // 1. If the bottom player sheet is minimized, the <video> is hidden/0x0 and iOS PiP ignores it.
    // 2. If the track is in "Song" (audio-only) mode, switch to "Video" mode first if available.
    if (isYouTubeMusic) {
      const playerPage = document.querySelector("ytmusic-player-page");
      const isPlayerOpen = Boolean(playerPage && playerPage.hasAttribute("player-page-open"));
      if (!isPlayerOpen) {
        const openBtn = document.querySelector(
          'ytmusic-player-bar .toggle-player-page-button, ytmusic-player-bar button[aria-label*="player page" i], ytmusic-player-bar .middle-controls'
        );
        if (openBtn) {
          try { openBtn.click(); } catch (_) {}
        }
      }

      // If no video frames yet, check if YT Music has an available "Video" toggle (Song | Video switch)
      if (video.videoWidth === 0) {
        const videoModeBtn = document.querySelector(
          'ytmusic-av-toggle .video-button:not([disabled]), ytmusic-player-page button[aria-label="Video"], ytmusic-av-toggle [aria-label="Video"]'
        );
        if (videoModeBtn) {
          try { videoModeBtn.click(); } catch (_) {}
          showToast("Switching to Video mode for Miniplayer…");
          setTimeout(() => {
            const v2 = findBestVideoForPiP();
            if (v2 && v2.videoWidth > 0) {
              enterPiPOnVideo(v2);
            } else {
              showToast("Tap Miniplayer once more when video starts.");
            }
          }, 850);
          return true;
        }
        showToast("Audio-only track (no video stream) — background audio stays active when you exit.");
        return false;
      }

      if (!isPlayerOpen) {
        // Wait briefly for the player sheet to finish opening so video rect is non-zero
        setTimeout(() => {
          const v2 = findBestVideoForPiP();
          if (!enterPiPOnVideo(v2)) {
            showToast("Tap Miniplayer again while video is visible.");
          }
        }, 320);
        return true;
      }
    }

    if (setPiPMode(video, "toggle")) return true;
    showToast("Tap Play on the video first, then tap Miniplayer.");
    return false;
  }

  function ensureUnmuted() {
    try {
      const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
      if (video) {
        if (video.muted) video.muted = false;
        if (video.volume === 0) video.volume = 1.0;
      }
    } catch (_) {}

    // Click YouTube's "Tap to unmute" overlay if visible on screen
    try {
      const unmuteSelectors = [
        "button.ytp-unmute",
        ".ytp-unmute",
        'button[aria-label="Unmute"]',
        'button[aria-label="Tap to unmute"]',
        'button[aria-label*="Unmute" i]',
        ".ytm-mute-button"
      ];
      for (const sel of unmuteSelectors) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          el.click();
          break;
        }
      }
    } catch (_) {}

    try {
      window.postMessage({ type: "RAWSHUFFLE_FORCE_UNMUTE" }, window.location.origin);
    } catch (_) {}
  }

  /**
   * Auto-dismisses content warnings and autoplay-blocking prompts across Desktop YT, Mobile YT,
   * YouTube Music, Safari Userscript, and LiveContainer:
   * - "The following content may contain suicide or self-harm topics" / viewer discretion / inappropriate content
   * - "Video paused. Continue watching?" / "Are you still listening?"
   * - Mobile web "Open in YouTube app" nags
   */
  function autoDismissBlockingPopups() {
    if (!settings.enabled || !getPlaylistIdFromUrl()) return;
    if (Date.now() - lastPopupDismissAt < 800) return;

    const isVisible = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };

    const clickAndResume = (btn, reason) => {
      lastPopupDismissAt = Date.now();
      try {
        btn.click();
      } catch (_) {}
      setTimeout(() => {
        ensureUnmuted();
        const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
        if (video && video.paused && !window.__rsUserPaused) {
          video.play().catch(() => {});
        }
      }, 220);
      console.debug(`[RawShuffle] Auto-confirmed blocking prompt: ${reason}`);
    };

    // 1. Content-warning / self-harm / viewer-discretion interstitials inside player error containers
    const errorContainers = document.querySelectorAll(
      "yt-player-error-message-renderer, ytd-player-error-message-renderer, ytmusic-player-error-message-renderer, ytm-player-error-message-renderer, .ytp-error, .player-error-message-container"
    );
    for (const container of errorContainers) {
      if (!isVisible(container)) continue;
      const directProceed = container.querySelector(
        '#proceed-button button, #proceed-button, button[aria-label*="understand and wish to proceed" i], button[aria-label*="proceed" i]'
      );
      if (directProceed && isVisible(directProceed)) {
        clickAndResume(directProceed, "content-warning-proceed");
        return;
      }
      const btns = container.querySelectorAll("button, yt-button-renderer a, tp-yt-paper-button, a[role='button']");
      for (const b of btns) {
        if (!isVisible(b)) continue;
        const txt = (b.textContent || b.getAttribute("aria-label") || "").trim().toLowerCase();
        if (
          txt.includes("i understand and wish to proceed") ||
          txt.includes("understand and wish to proceed") ||
          txt.includes("wish to proceed") ||
          txt === "proceed" ||
          txt === "continue" ||
          txt === "allow"
        ) {
          clickAndResume(b, `interstitial:${txt}`);
          return;
        }
      }
    }

    // 2. "Continue watching?" / "Are you still listening?" / content-warning dialogs
    const dialogs = document.querySelectorAll(
      'yt-confirm-dialog-renderer, ytmusic-you-there-renderer, tp-yt-paper-dialog, [role="dialog"]'
    );
    for (const dlg of dialogs) {
      if (!isVisible(dlg)) continue;
      if (dlg.id === "rawshuffle-search-modal" || dlg.id === "rawshuffle-settings-modal") continue;
      const bodyText = (dlg.textContent || "").toLowerCase();
      const isBlockingPrompt =
        dlg.tagName.toLowerCase() === "ytmusic-you-there-renderer" ||
        bodyText.includes("continue watching") ||
        bodyText.includes("still listening") ||
        bodyText.includes("video paused") ||
        bodyText.includes("self-harm") ||
        bodyText.includes("suicide") ||
        bodyText.includes("viewer discretion") ||
        bodyText.includes("may be inappropriate") ||
        bodyText.includes("graphic") ||
        bodyText.includes("sensitive content") ||
        bodyText.includes("offensive to some");

      if (isBlockingPrompt) {
        const confirmBtn =
          dlg.querySelector("#confirm-button button, #confirm-button, .yes-button button, .yes-button") ||
          Array.from(dlg.querySelectorAll("button, tp-yt-paper-button, yt-button-renderer")).find((b) => {
            if (!isVisible(b)) return false;
            const t = (b.textContent || b.getAttribute("aria-label") || "").trim().toLowerCase();
            return (
              t === "yes" ||
              t === "continue" ||
              t === "allow" ||
              t === "proceed" ||
              t.includes("understand and wish to proceed") ||
              t.includes("continue watching")
            );
          });
        if (confirmBtn && isVisible(confirmBtn)) {
          clickAndResume(confirmBtn, "dialog-autoplay-confirm");
          return;
        }
      }

      // 3. Mobile "Open in YouTube app" / "Get the app" nags
      if (
        (isMobileYouTube || isYouTubeMusic) &&
        (bodyText.includes("youtube app") || bodyText.includes("get the app") || bodyText.includes("open app"))
      ) {
        const dismissBtn = Array.from(dlg.querySelectorAll("button, a[role='button']")).find((b) => {
          if (!isVisible(b)) return false;
          const t = (b.textContent || b.getAttribute("aria-label") || "").trim().toLowerCase();
          return t === "no thanks" || t === "not now" || t === "stay on web" || t === "dismiss" || t === "close";
        });
        if (dismissBtn) {
          clickAndResume(dismissBtn, "dismiss-open-app-nag");
          return;
        }
      }
    }
  }

  function readSessionAutoplayFlag() {
    try {
      const raw = sessionStorage.getItem(AUTOPLAY_FLAG_KEY);
      if (!raw) return null;
      if (raw.startsWith("{")) {
        const parsed = JSON.parse(raw);
        if (parsed?.ts && Date.now() - parsed.ts <= 15000) {
          return { videoId: parsed.videoId || null, ts: parsed.ts, fromReload: Boolean(parsed.fromReload) };
        }
        sessionStorage.removeItem(AUTOPLAY_FLAG_KEY);
        return null;
      }
      const ts = parseInt(raw, 10);
      if (ts && Date.now() - ts <= 15000) {
        return { videoId: null, ts };
      }
      sessionStorage.removeItem(AUTOPLAY_FLAG_KEY);
    } catch (_) {}
    return null;
  }

  let reloadGestureUnlockArmed = false;
  function armOneShotSafariGestureResume() {
    if (reloadGestureUnlockArmed) return;
    reloadGestureUnlockArmed = true;
    const onFirstTap = (e) => {
      if (!e.isTrusted) return;
      reloadGestureUnlockArmed = false;
      window.removeEventListener("touchend", onFirstTap, true);
      window.removeEventListener("pointerdown", onFirstTap, true);
      // Do not override if the user explicitly tapped Pause or a RawShuffle skip button
      if (matchControlInEventPath(e, "pause")) return;
      const path = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
      if (path.some((n) => n && n.id === "rawshuffle-bar")) return;
      if (window.__rsUserPaused) return;
      ensureUnmuted();
      const v = findBestVideoForPiP() || document.querySelector("video.html5-main-video") || document.querySelector("video");
      if (v && v.paused && !v.ended) {
        try { window.postMessage({ type: "RAWSHUFFLE_FORCE_PLAY" }, window.location.origin); } catch (_) {}
        v.play().catch(() => {});
      }
    };
    window.addEventListener("touchend", onFirstTap, true);
    window.addEventListener("pointerdown", onFirstTap, true);
    setTimeout(() => {
      if (!reloadGestureUnlockArmed) return;
      reloadGestureUnlockArmed = false;
      window.removeEventListener("touchend", onFirstTap, true);
      window.removeEventListener("pointerdown", onFirstTap, true);
    }, 30000);
  }

  function clearPendingAutoplay() {
    pendingAutoplay = null;
    if (autoplayWatchdogTimer) {
      clearTimeout(autoplayWatchdogTimer);
      autoplayWatchdogTimer = null;
    }
    try {
      sessionStorage.removeItem(AUTOPLAY_FLAG_KEY);
    } catch (_) {}
  }

  function enforceAutoplayIfFlagged(source = "generic") {
    if (window.__rsUserPaused) {
      clearPendingAutoplay();
      return;
    }

    // Hydrate from sessionStorage after a hard reload (e.g. fallback reload on stuck title)
    if (!pendingAutoplay || Date.now() > pendingAutoplay.expiresAt) {
      const saved = readSessionAutoplayFlag();
      if (!saved) return;
      pendingAutoplay = {
        videoId: saved.videoId,
        beforeVid: null,
        startedAt: saved.ts,
        expiresAt: Math.max(Date.now() + 6000, saved.ts + 9500),
        navConfirmed: true,
        fromReload: Boolean(saved.fromReload)
      };
    }

    // Never tear down an already-running watchdog on early optimistic poll ticks — extend its window on SPA_NAV_DONE
    if (source === "nav_done" && pendingAutoplay) {
      pendingAutoplay.expiresAt = Math.max(pendingAutoplay.expiresAt, Date.now() + 6500);
    }
    if (autoplayWatchdogTimer) return;

    let attempts = 0;
    let steadyPlayingTicks = 0;
    let lastCheckedTime = -1;
    let showedBlockedHint = false;

    const findSafePlayOnlyButton = () => {
      const candidates = document.querySelectorAll(
        '.ytp-play-button, .ytp-large-play-button, ytmusic-player-bar #play-pause-button, button[aria-label="Play video"], .player-controls-middle button[aria-label*="Play" i]'
      );
      for (const btn of candidates) {
        const rect = btn.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        const label = ((btn.getAttribute("aria-label") || btn.getAttribute("title") || "")).toLowerCase();
        // NEVER click a toggle button if it currently says "Pause" (would pause a loading track!)
        if (label.includes("pause")) continue;
        if (label.includes("play") || btn.classList.contains("ytp-large-play-button")) {
          return btn;
        }
      }
      return null;
    };

    const scheduleNext = (delayMs) => {
      autoplayWatchdogTimer = setTimeout(tryPlay, delayMs);
    };

    const tryPlay = () => {
      autoplayWatchdogTimer = null;
      if (window.__rsUserPaused || !pendingAutoplay || Date.now() > pendingAutoplay.expiresAt) {
        clearPendingAutoplay();
        return;
      }

      attempts++;
      attachVideoListeners();
      const video = findBestVideoForPiP() || document.querySelector("video.html5-main-video") || document.querySelector("video");
      autoDismissBlockingPopups();
      ensureUnmuted();

      // CRITICAL: Never count playing ticks on the OLD song! Wait until navigation is confirmed
      // (RAWSHUFFLE_SPA_NAV_DONE, real player videoId change, or <video> loadstart/loadeddata),
      // or past a 3.2s safety floor after a hard reload.
      const elapsed = Date.now() - pendingAutoplay.startedAt;
      const onTargetTrack = Boolean(pendingAutoplay.navConfirmed) || elapsed > 3200;

      if (video) {
        if (!video.paused && !video.ended && video.readyState >= 2 && onTargetTrack) {
          // Require steady advancing playback on the NEW track so delayed pauses from
          // Song<->Video swaps, Fullscreen, or Lyrics cannot slip past the watchdog!
          const advancing = lastCheckedTime >= 0 && video.currentTime > lastCheckedTime + 0.08;
          lastCheckedTime = video.currentTime;
          steadyPlayingTicks++;
          if (steadyPlayingTicks >= 3 && (advancing || elapsed >= 2200)) {
            clearPendingAutoplay();
            return;
          }
        } else {
          steadyPlayingTicks = 0;
          lastCheckedTime = -1;
          if (video.paused) {
            try {
              window.postMessage({ type: "RAWSHUFFLE_FORCE_PLAY" }, window.location.origin);
            } catch (_) {}
            const pr = video.play();
            if (pr && typeof pr.catch === "function") {
              pr.catch((err) => {
                // AbortError happens normally while YouTube Music swaps MediaSource streams — do not click toggle buttons!
                if (err?.name === "AbortError") return;
                if (video.readyState >= 1 && video.paused && !window.__rsUserPaused) {
                  const playBtn = findSafePlayOnlyButton();
                  if (playBtn) {
                    try { playBtn.click(); } catch (_) {}
                    return;
                  }
                }
                if (err?.name === "NotAllowedError" && !showedBlockedHint && attempts >= 4) {
                  showedBlockedHint = true;
                  armOneShotSafariGestureResume();
                  if (!pendingAutoplay?.fromReload) {
                    showToast("Safari paused autoplay — tap once to unlock playback.");
                  }
                }
              });
            }
          }
        }
      }

      if (attempts < 28 && Date.now() < pendingAutoplay.expiresAt) {
        scheduleNext(300);
      } else {
        clearPendingAutoplay();
      }
    };

    scheduleNext(220);
  }

  // -------------------------------------------------------------------------
  // Auto-Disable YouTube & YouTube Music Built-in Shuffle
  // -------------------------------------------------------------------------
  function killYouTubeNativeShuffle() {
    if (!settings.enabled || !settings.autoDisableYtShuffle || !getPlaylistIdFromUrl()) return;

    const selectors = [
      'ytd-playlist-panel-renderer button[aria-label*="Shuffle"]',
      'ytd-playlist-panel-renderer button[aria-label*="shuffle"]',
      '#playlist-action-menu button[aria-label*="Shuffle"]',
      'yt-icon-button[aria-label*="Shuffle"] button',
      'ytm-playlist-panel-renderer button[aria-label*="Shuffle" i]',
      'ytm-playlist-controls button[aria-label*="Shuffle" i]',
      'ytmusic-player-bar tp-yt-paper-icon-button.shuffle',
      'ytmusic-player-bar button[aria-label*="Shuffle" i]'
    ];

    for (const sel of selectors) {
      const btns = document.querySelectorAll(sel);
      btns.forEach((btn) => {
        const pressed = btn.getAttribute("aria-pressed") === "true";
        const activeClass = btn.classList.contains("style-default-active");
        const label = (btn.getAttribute("aria-label") || "").toLowerCase();
        const ytmShuffleOn = isYouTubeMusic && (label.includes("turn off") || pressed);
        if (pressed || activeClass || ytmShuffleOn) {
          btn.click();
          ytShuffleBlockedCount++;
          showToast(
            isYouTubeMusic
              ? "RawShuffle turned off YouTube Music's built-in shuffle."
              : "RawShuffle turned off YouTube's built-in shuffle."
          );
        }
      });
    }
  }

  function triggerEndOfTrackShuffle(video) {
    if (!settings.enabled || isNavigating || !getPlaylistIdFromUrl() || video.loop) return;
    if (Date.now() - lastNavCompletedAt < 3000) return;
    if (video.readyState < 2 && !video.ended) return;
    // Do NOT pause if video is in Picture-in-Picture so iOS keeps the PiP miniplayer open across tracks
    const inPiP =
      video.webkitPresentationMode === "picture-in-picture" ||
      document.pictureInPictureElement === video;
    // Never pause before SPA jump on YouTube Music or Mobile Safari — pausing strips Safari's
    // active playback session and causes the next track to load paused!
    if (!inPiP && !isYouTubeMusic && !isMobileYouTube) {
      try {
        video.pause();
      } catch (_) {}
    }
    playNextRandomTrack();
  }

  function isUserPausedRecently() {
    const bridgePauseAt = typeof window.__rsLastUserPauseAt === "number" ? window.__rsLastUserPauseAt : 0;
    const latestPause = Math.max(lastUserPauseAt, bridgePauseAt);
    return Boolean(window.__rsUserPaused) || Date.now() - latestPause <= 900;
  }

  function enforceTrackStartZeroOnVideo(video) {
    if (!settings.enabled || !video || !pendingAutoplay) return;
    if (pendingAutoplay.fromReload) return;
    if (!pendingAutoplay.navConfirmed) return;
    const now = Date.now();
    if (now > pendingAutoplay.expiresAt) return;
    if (now - lastManualSeekAt < 2500) return;
    if ((pendingAutoplay.seeksDone || 0) >= 5) return;
    if (video.readyState < 1 || !Number.isFinite(video.currentTime)) return;
    const elapsedSec = Math.max(0, (now - pendingAutoplay.startedAt) / 1000);
    const maxLegitTime = Math.max(2.2, elapsedSec + 1.8);
    if (video.currentTime > maxLegitTime) {
      pendingAutoplay.seeksDone = (pendingAutoplay.seeksDone || 0) + 1;
      try {
        video.currentTime = 0;
      } catch (_) {}
      try {
        window.postMessage({ type: "RAWSHUFFLE_SEEK_ZERO" }, window.location.origin);
      } catch (_) {}
    }
  }

  function attachVideoListeners() {
    const video = findBestVideoForPiP() || document.querySelector("video.html5-main-video") || document.querySelector("video");
    if (!video) return;
    if (video === attachedVideo && document.contains(attachedVideo)) return;
    attachedVideo = video;
    try {
      video.removeAttribute("disablepictureinpicture");
      video.disablePictureInPicture = false;
    } catch (_) {}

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

    video.addEventListener("ended", () => {
      syncBarPlayPauseIcon();
    });

    video.addEventListener("play", () => {
      window.__rsUserPaused = false;
      if (settings.enabled && Date.now() - lastNavCompletedAt < 8000) {
        ensureUnmuted();
      }
      syncBarPlayPauseIcon();
      syncNativeNowPlaying();
    });

    video.addEventListener("loadstart", () => {
      if (pendingAutoplay && Date.now() - pendingAutoplay.startedAt > 120) {
        pendingAutoplay.navConfirmed = true;
      }
    });

    video.addEventListener("loadedmetadata", () => {
      if (pendingAutoplay && Date.now() - pendingAutoplay.startedAt > 120) {
        pendingAutoplay.navConfirmed = true;
      }
      enforceTrackStartZeroOnVideo(video);
    });

    video.addEventListener("loadeddata", () => {
      if (pendingAutoplay && Date.now() - pendingAutoplay.startedAt > 120) {
        pendingAutoplay.navConfirmed = true;
      }
      enforceTrackStartZeroOnVideo(video);
      if (settings.enabled && Date.now() - lastNavCompletedAt < 8000) {
        ensureUnmuted();
        if (video.paused && !isUserPausedRecently()) {
          video.play().catch(() => {});
        }
      }
    });

    video.addEventListener("canplay", () => {
      enforceTrackStartZeroOnVideo(video);
      if (settings.enabled && Date.now() - lastNavCompletedAt < 8000 && video.paused && !isUserPausedRecently()) {
        ensureUnmuted();
        video.play().catch(() => {});
      }
    });

    video.addEventListener("playing", () => {
      enforceTrackStartZeroOnVideo(video);
    });

    video.addEventListener("seeked", () => {
      // Catch delayed server-side watch-history seek that fires right after track starts!
      enforceTrackStartZeroOnVideo(video);
    });

    video.addEventListener("pause", () => {
      syncBarPlayPauseIcon();
      syncNativeNowPlaying();

      const inSkipAutoplayWindow = Boolean(
        settings.enabled && pendingAutoplay && Date.now() < pendingAutoplay.expiresAt
      );
      const lastBgAt = typeof window.__rsLastBgEventAt === "number" ? window.__rsLastBgEventAt : 0;
      const inBackgroundPauseWindow = Boolean(
        lastBgAt > 0 && Date.now() - lastBgAt < 2500 && !isVideoInPiP(video)
      );

      // Catch involuntary pauses from:
      // 1) Song<->Video, Fullscreen, or Lyrics transitions right after a skip
      // 2) Backgrounding / Home Screen exit when the user did NOT tap Pause
      if (
        (inSkipAutoplayWindow || inBackgroundPauseWindow) &&
        !isUserPausedRecently() &&
        !video.ended
      ) {
        const retryDelays = inBackgroundPauseWindow ? [60, 260, 680] : [160];
        retryDelays.forEach((delayMs) => {
          setTimeout(() => {
            if (isUserPausedRecently() || !video.paused || video.ended) return;
            if (!inBackgroundPauseWindow && (!pendingAutoplay || Date.now() > pendingAutoplay.expiresAt)) return;
            ensureUnmuted();
            try {
              window.postMessage({ type: "RAWSHUFFLE_FORCE_PLAY" }, window.location.origin);
            } catch (_) {}
            video.play().catch(() => {});
          }, delayMs);
        });
      }
    });

    video.addEventListener("timeupdate", () => {
      if (!settings.enabled || isNavigating || !getPlaylistIdFromUrl() || video.loop) return;
      if (video.duration && video.duration > 3 && !video.paused) {
        if (video.duration - video.currentTime <= 1.1) {
          triggerEndOfTrackShuffle(video);
        }
      }
    });
  }

  function matchControlInEventPath(e, kind) {
    const path = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
    // Never hijack taps inside our own RawShuffle bar/modals
    for (const node of path) {
      if (node && node.id && (node.id === "rawshuffle-bar" || node.id === "rawshuffle-search-backdrop" || node.id === "rawshuffle-settings-backdrop")) {
        return false;
      }
    }

    const inYtmControls = path.some((n) => {
      const tag = n?.tagName?.toLowerCase?.() || "";
      return tag === "ytmusic-player-bar" || tag === "ytmusic-player-controls" || tag === "ytmusic-player";
    });

    for (const node of path) {
      if (!node || node.nodeType !== 1) continue;
      const cls = node.classList;
      const aria = (node.getAttribute?.("aria-label") || "").toLowerCase();
      const title = (node.getAttribute?.("title") || "").toLowerCase();

      if (kind === "next") {
        if (cls?.contains("ytp-next-button") || cls?.contains("next-button")) return true;
        if (aria === "next video" || aria === "next song" || aria === "next" || title === "next song" || title === "next") {
          if (inYtmControls || node.closest?.(".player-controls-middle, .ytp-left-controls, ytmusic-player-bar, ytmusic-player-controls")) {
            return true;
          }
        }
      } else if (kind === "prev") {
        if (cls?.contains("ytp-prev-button") || cls?.contains("previous-button")) return true;
        if (aria === "previous video" || aria === "previous song" || aria === "previous" || title === "previous song" || title === "previous") {
          if (inYtmControls || node.closest?.(".player-controls-middle, .ytp-left-controls, ytmusic-player-bar, ytmusic-player-controls")) {
            return true;
          }
        }
      } else if (kind === "pause") {
        if (cls?.contains("ytp-play-button") || node.id === "play-pause-button") {
          return true;
        }
        if (aria === "pause" || aria === "pause (k)" || aria.startsWith("pause ")) {
          return true;
        }
      }
    }
    return false;
  }

  function interceptYouTubePlayerButtons() {
    ["pointerdown", "touchstart", "mousedown"].forEach((evtName) => {
      window.addEventListener(
        evtName,
        (e) => {
          if (!e.isTrusted) return;
          const path = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
          for (const n of path) {
            if (!n || n.nodeType !== 1) continue;
            const tag = (n.tagName || "").toLowerCase();
            const id = (n.id || "").toLowerCase();
            const cls = n.classList;
            if (
              tag === "tp-yt-paper-slider" ||
              id === "progress-bar" ||
              id === "sliderbar" ||
              cls?.contains("ytp-progress-bar") ||
              cls?.contains("ytp-progress-bar-container") ||
              cls?.contains("progress-bar") ||
              n.getAttribute?.("role") === "slider" ||
              (tag === "input" && n.type === "range")
            ) {
              lastManualSeekAt = Date.now();
              break;
            }
          }
        },
        true
      );
    });

    window.addEventListener(
      "click",
      (e) => {
        if (e.isTrusted && matchControlInEventPath(e, "pause")) {
          const v = findBestVideoForPiP() || document.querySelector("video.html5-main-video") || document.querySelector("video");
          if (v && !v.paused) {
            window.__rsUserPaused = true;
            lastUserPauseAt = Date.now();
            clearPendingAutoplay();
          }
        }

        if (!settings.enabled || !getPlaylistIdFromUrl()) return;

        if (matchControlInEventPath(e, "next")) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          playNextRandomTrack();
          return;
        }
        if (matchControlInEventPath(e, "prev")) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          playPrevShuffledTrack();
        }
      },
      true
    );

    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || typeof data.type !== "string") return;

      if (data.type === "RAWSHUFFLE_PLAYER_STATE") {
        const nextVid = data.videoId || null;
        if (nextVid && data.sourceVideoId && nextVid !== data.sourceVideoId) {
          pairedVideoIdMap.set(nextVid, data.sourceVideoId);
        }
        if (nextVid && pendingAutoplay && pendingAutoplay.beforeVid && nextVid !== pendingAutoplay.beforeVid) {
          pendingAutoplay.navConfirmed = true;
        }
        if (nextVid && nextVid !== livePlayerVideoId) {
          livePlayerVideoId = nextVid;
          if (!isNavigating) {
            syncManualTrackToHistory();
          }
          renderUI();
        }
        return;
      }

      if (data.type === "RAWSHUFFLE_SPA_NAV_DONE") {
        if (navFallbackTimer) {
          clearTimeout(navFallbackTimer);
          navFallbackTimer = null;
        }
        isNavigating = false;
        lastNavCompletedAt = Date.now();
        if (data.videoId && data.requestedVideoId && data.videoId !== data.requestedVideoId) {
          pairedVideoIdMap.set(data.videoId, data.requestedVideoId);
        }
        if (data.videoId) livePlayerVideoId = data.videoId;
        if (!window.__rsUserPaused && Date.now() - lastUserPauseAt > 900) {
          if (pendingAutoplay) {
            pendingAutoplay.navConfirmed = true;
            pendingAutoplay.videoId = data.videoId || pendingAutoplay.videoId;
            pendingAutoplay.expiresAt = Math.max(pendingAutoplay.expiresAt, Date.now() + 6500);
          } else if (Date.now() - lastNavStartedAt < 12000) {
            pendingAutoplay = {
              videoId: data.videoId || null,
              beforeVid: null,
              startedAt: Date.now(),
              expiresAt: Date.now() + 6500,
              navConfirmed: true
            };
          }
        }
        attachVideoListeners();
        ensureUnmuted();
        autoDismissBlockingPopups();
        enforceAutoplayIfFlagged("nav_done");
        renderUI();
        return;
      }

      if (data.type !== "RAWSHUFFLE_MEDIA_SESSION_ACTION") return;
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
      showToast(isYouTubeMusic ? "Open a YouTube Music playlist to search songs." : "Open a YouTube playlist to search songs.");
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
      platform: isYouTubeMusic ? "YouTube Music Playlist" : "YouTube Playlist",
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
  // Movable & Collapsible Floating Bar Helpers (YT Music, Mobile YT, LiveContainer, Optional Desktop YT)
  // -------------------------------------------------------------------------
  function isCompactMobileViewport() {
    return isMobileYouTube || window.innerWidth <= 640;
  }

  function shouldFloatBar(panelHeader) {
    if (isYouTubeMusic) return true;
    if (isCompactMobileViewport()) return true;
    if (settings.ytBarFloating) return true;
    return !panelHeader;
  }

  function loadSavedBarPosition() {
    try {
      const raw = localStorage.getItem(BAR_POS_KEY);
      if (!raw) return null;
      const p = JSON.parse(raw);
      if (typeof p?.left === "number" && typeof p?.top === "number") return p;
    } catch (_) {}
    return null;
  }

  function saveBarPosition(left, top) {
    try {
      localStorage.setItem(BAR_POS_KEY, JSON.stringify({ left, top }));
    } catch (_) {}
  }

  function clearSavedBarPosition() {
    try {
      localStorage.removeItem(BAR_POS_KEY);
    } catch (_) {}
  }

  function clampBarPosition(bar, left, top) {
    const pad = 8;
    const w = bar.offsetWidth || 220;
    const h = bar.offsetHeight || 40;
    const maxLeft = Math.max(pad, window.innerWidth - w - pad);
    const maxTop = Math.max(pad, window.innerHeight - h - pad);
    return {
      left: Math.min(Math.max(pad, left), maxLeft),
      top: Math.min(Math.max(pad, top), maxTop)
    };
  }

  function applySavedBarPosition(bar, isFloating) {
    if (!isFloating) {
      bar.style.left = "";
      bar.style.top = "";
      bar.style.right = "";
      bar.style.bottom = "";
      return;
    }
    const saved = loadSavedBarPosition();
    if (!saved) {
      bar.style.left = "";
      bar.style.top = "";
      bar.style.right = "";
      bar.style.bottom = "";
      return;
    }
    const clamped = clampBarPosition(bar, saved.left, saved.top);
    bar.style.left = `${Math.round(clamped.left)}px`;
    bar.style.top = `${Math.round(clamped.top)}px`;
    bar.style.right = "auto";
    bar.style.bottom = "auto";
  }

  function resetBarPosition(showNotice = true) {
    clearSavedBarPosition();
    isBarCollapsed = false;
    try {
      localStorage.setItem(BAR_COLLAPSED_KEY, "0");
    } catch (_) {}
    const bar = document.getElementById("rawshuffle-bar");
    if (bar) {
      applySavedBarPosition(bar, bar.classList.contains("rawshuffle-floating"));
    }
    renderUI();
    if (showNotice) showToast("✓ RawShuffle bar position reset");
  }

  function toggleBarCollapsed() {
    isBarCollapsed = !isBarCollapsed;
    try {
      localStorage.setItem(BAR_COLLAPSED_KEY, isBarCollapsed ? "1" : "0");
    } catch (_) {}
    renderUI();
  }

  function attachBarDrag(handle, bar) {
    let lastTapTs = 0;

    handle.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const now = Date.now();
      if (now - lastTapTs < 320) {
        lastTapTs = 0;
        resetBarPosition(true);
        return;
      }
      lastTapTs = now;

      const rect = bar.getBoundingClientRect();
      const offsetX = e.clientX - rect.left;
      const offsetY = e.clientY - rect.top;
      isDraggingBar = true;
      bar.classList.add("is-dragging");

      if (handle.setPointerCapture) {
        try {
          handle.setPointerCapture(e.pointerId);
        } catch (_) {}
      }

      const onMove = (ev) => {
        if (!isDraggingBar) return;
        const clamped = clampBarPosition(bar, ev.clientX - offsetX, ev.clientY - offsetY);
        bar.style.left = `${Math.round(clamped.left)}px`;
        bar.style.top = `${Math.round(clamped.top)}px`;
        bar.style.right = "auto";
        bar.style.bottom = "auto";
      };

      const onUp = () => {
        if (!isDraggingBar) return;
        isDraggingBar = false;
        bar.classList.remove("is-dragging");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        const finalRect = bar.getBoundingClientRect();
        const clamped = clampBarPosition(bar, finalRect.left, finalRect.top);
        saveBarPosition(Math.round(clamped.left), Math.round(clamped.top));
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });

    handle.addEventListener("dblclick", (e) => {
      e.preventDefault();
      e.stopPropagation();
      resetBarPosition(true);
    });
  }

  window.addEventListener("resize", () => {
    const bar = document.getElementById("rawshuffle-bar");
    if (bar && bar.classList.contains("rawshuffle-floating") && loadSavedBarPosition()) {
      applySavedBarPosition(bar, true);
    }
  });

  // -------------------------------------------------------------------------
  // In-Page Settings Modal (for iOS Safari Userscripts, LiveContainer & Android App)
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
        desc: "Use true unbiased CSPRNG shuffling across 100% of the playlist."
      },
      {
        key: "autoDisableYtShuffle",
        title: "Auto-Disable Native Shuffle",
        desc: "Turns off YouTube / YouTube Music's built-in shuffle so it can't hijack playback."
      },
      {
        key: "reduceRepeats",
        title: "Reduce Session Repeats",
        desc: "Makes tracks you already heard this session much less likely to repeat."
      },
      {
        key: "lavaRandEnabled",
        title: "Lava Lamp Randomness",
        desc: "XOR-mixes extra Cloudflare LavaRand entropy with device CSPRNG."
      },
      {
        key: "ytBarFloating",
        title: "Float & Move Bar on Desktop YouTube",
        desc: "Always movable on YouTube Music and mobile."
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

    const actions = document.createElement("div");
    actions.className = "rs-settings-actions";

    const btnPip = document.createElement("button");
    btnPip.type = "button";
    btnPip.className = "rs-action-btn rs-action-pip";
    btnPip.textContent = "⧉ Miniplayer";
    btnPip.addEventListener("click", () => {
      backdrop.remove();
      togglePictureInPicture();
    });

    const btnReload = document.createElement("button");
    btnReload.type = "button";
    btnReload.className = "rs-action-btn";
    btnReload.textContent = "↻ Reload";
    btnReload.addEventListener("click", () => {
      const pid = getPlaylistIdFromUrl();
      backdrop.remove();
      if (pid) indexFullPlaylist(pid, true);
    });

    const btnResetPos = document.createElement("button");
    btnResetPos.type = "button";
    btnResetPos.className = "rs-action-btn";
    btnResetPos.textContent = "Reset Bar";
    btnResetPos.addEventListener("click", () => {
      backdrop.remove();
      resetBarPosition(true);
    });

    actions.appendChild(btnPip);
    actions.appendChild(btnReload);
    actions.appendChild(btnResetPos);
    body.appendChild(actions);

    const footer = document.createElement("div");
    footer.className = "rs-search-footer";
    footer.textContent = `RawShuffle v1.4.2 · ${lastEntropySource} · ${formatNumber(playlistTracks.length)} tracks loaded`;

    modal.appendChild(body);
    modal.appendChild(footer);
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
  }

  function renderUI(indexingProgress = null) {
    if (isDraggingBar) return;
    syncMediaSessionState();
    const pid = getPlaylistIdFromUrl();
    let bar = document.getElementById("rawshuffle-bar");

    if (!pid) {
      if (bar) bar.remove();
      api.runtime.sendMessage({ type: "SET_TAB_BADGE", active: false }).catch(() => {});
      return;
    }

    api.runtime.sendMessage({ type: "SET_TAB_BADGE", active: Boolean(settings.enabled) }).catch(() => {});

    const panelHeader = isYouTubeMusic
      ? null
      : document.querySelector("ytd-playlist-panel-renderer #header-contents") ||
        document.querySelector("ytd-playlist-header-renderer .metadata-action-bar");

    const floating = shouldFloatBar(panelHeader);
    const compact = isCompactMobileViewport();

    if (!bar) {
      bar = document.createElement("div");
      bar.id = "rawshuffle-bar";
    }

    if (!floating && panelHeader && bar.parentElement !== panelHeader) {
      panelHeader.appendChild(bar);
    } else if (floating && bar.parentElement !== document.body) {
      document.body.appendChild(bar);
    }

    const total = playlistTracks.length;
    const curIdx = getCurrentTrackIndex();
    const posText =
      curIdx >= 0 && total > 0
        ? compact
          ? `#${formatNumber(curIdx + 1)}/${formatNumber(total)}`
          : `#${formatNumber(curIdx + 1)} / ${formatNumber(total)}`
        : total > 0
        ? `${formatNumber(total)} songs`
        : "Loading…";

    const classes = [];
    if (floating) classes.push("rawshuffle-floating");
    if (floating && isYouTubeMusic) classes.push("rawshuffle-ytmusic-floating");
    if (floating && !isYouTubeMusic && !compact) classes.push("rawshuffle-yt-floating");
    if (compact) classes.push("rawshuffle-mobile");
    if (floating && isBarCollapsed) classes.push("rawshuffle-collapsed");
    classes.push(settings.enabled ? "is-active" : "is-inactive");
    bar.className = classes.join(" ");

    bar.textContent = "";

    // Collapsed compact pill mode (floating only)
    if (floating && isBarCollapsed) {
      const dragHandle = document.createElement("span");
      dragHandle.className = "rs-drag-handle";
      dragHandle.title = "Drag to move · Double-tap to reset";
      dragHandle.textContent = "⋮⋮";
      bar.appendChild(dragHandle);

      const expandBtn = document.createElement("button");
      expandBtn.className = "rs-btn rs-expand";
      expandBtn.title = "Expand RawShuffle bar";
      const ic = document.createElement("span");
      ic.className = settings.enabled ? "rs-check" : "rs-dot";
      ic.textContent = settings.enabled ? "✓" : "";
      const lbl = document.createElement("span");
      lbl.className = "rs-label rs-pos-compact";
      lbl.textContent = curIdx >= 0 && total > 0 ? `#${formatNumber(curIdx + 1)}/${formatNumber(total)}` : "RS";
      expandBtn.appendChild(ic);
      expandBtn.appendChild(lbl);
      bar.appendChild(expandBtn);

      attachBarDrag(dragHandle, bar);
      expandBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleBarCollapsed();
      });
      applySavedBarPosition(bar, true);
      return;
    }

    if (floating) {
      const dragHandle = document.createElement("span");
      dragHandle.className = "rs-drag-handle";
      dragHandle.title = "Drag to move RawShuffle bar (double-click to reset position)";
      dragHandle.textContent = "⋮⋮";
      bar.appendChild(dragHandle);
      attachBarDrag(dragHandle, bar);
    }

    let statusLabel = "";
    if (isIndexing) {
      const targetSuffix = declaredPlaylistTotal ? ` / ${formatNumber(declaredPlaylistTotal)}` : "";
      statusLabel = compact
        ? indexingProgress
          ? `${formatNumber(indexingProgress)}${targetSuffix}…`
          : "Loading…"
        : indexingProgress
        ? `Loading (${formatNumber(indexingProgress)}${targetSuffix} songs)…`
        : "Loading full playlist…";
    } else if (indexError) {
      statusLabel = compact ? `Error: ${indexError}` : `Could not load playlist: ${indexError}`;
    } else if (settings.enabled) {
      statusLabel = compact ? posText : `RawShuffle · ${posText}`;
    } else {
      statusLabel = compact
        ? total > 0
          ? `Off · ${formatNumber(total)}`
          : "Off"
        : `RawShuffle Off · ${total > 0 ? `${formatNumber(total)} songs` : "Click to turn on"}`;
    }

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
    labelSpan.className = compact ? "rs-label rs-pos-compact" : "rs-label";
    labelSpan.textContent = statusLabel;

    toggleBtn.appendChild(iconSpan);
    toggleBtn.appendChild(labelSpan);
    bar.appendChild(toggleBtn);

    if (settings.enabled || total > 0 || floating) {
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

        const curVidEl = document.querySelector("video.html5-main-video") || document.querySelector("video");
        const isPlayingNow = Boolean(curVidEl && !curVidEl.paused && !curVidEl.ended);
        const playPauseBtn = document.createElement("button");
        playPauseBtn.className = "rs-icon-btn rs-playpause";
        playPauseBtn.title = isPlayingNow ? "Pause" : "Play";
        playPauseBtn.textContent = isPlayingNow ? "⏸" : "▶";

        const nextBtn = document.createElement("button");
        nextBtn.className = "rs-icon-btn rs-next";
        nextBtn.title = "Next Random Song";
        nextBtn.textContent = "⏭";

        controlsDiv.appendChild(prevBtn);
        controlsDiv.appendChild(playPauseBtn);
        controlsDiv.appendChild(nextBtn);

        if (!compact) {
          const refreshBtn = document.createElement("button");
          refreshBtn.className = "rs-icon-btn rs-refresh";
          refreshBtn.title = "Reload Full Playlist List";
          refreshBtn.textContent = "↻";
          controlsDiv.appendChild(refreshBtn);
        }
      }

      if (!window.__rawshuffleInLiveContainer && (document.querySelector("video") || window.location.pathname === "/watch")) {
        const pipBtn = document.createElement("button");
        pipBtn.className = "rs-icon-btn rs-pip";
        pipBtn.title = "Miniplayer (Picture-in-Picture) for uninterrupted background audio";
        pipBtn.textContent = "⧉";
        controlsDiv.appendChild(pipBtn);
      }

      const settingsBtn = document.createElement("button");
      settingsBtn.className = "rs-icon-btn rs-settings";
      settingsBtn.title = "RawShuffle Settings";
      settingsBtn.textContent = "⚙";
      controlsDiv.appendChild(settingsBtn);

      if (floating) {
        const hideBtn = document.createElement("button");
        hideBtn.className = "rs-icon-btn rs-collapse";
        hideBtn.title = "Minimize RawShuffle bar";
        hideBtn.textContent = "—";
        controlsDiv.appendChild(hideBtn);
      }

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
    bar.querySelector(".rs-playpause")?.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePlayPause();
    });
    bar.querySelector(".rs-next")?.addEventListener("click", (e) => {
      e.stopPropagation();
      playNextRandomTrack();
    });
    bar.querySelector(".rs-refresh")?.addEventListener("click", (e) => {
      e.stopPropagation();
      indexFullPlaylist(pid, true);
    });
    bar.querySelector(".rs-collapse")?.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleBarCollapsed();
    });
    bar.querySelector(".rs-pip")?.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePictureInPicture();
    });
    bar.querySelector(".rs-settings")?.addEventListener("click", (e) => {
      e.stopPropagation();
      openStandaloneSettings();
    });

    applySavedBarPosition(bar, floating);
  }

  const lastCmdExecutedAt = new Map();
  function runLocalControlCommand(command) {
    const now = Date.now();
    if (command === "prev-track" || command === "toggle-pause" || command === "next-track" || command === "toggle-shuffle") {
      const prev = lastCmdExecutedAt.get(command) || 0;
      if (now - prev < 260) return;
      lastCmdExecutedAt.set(command, now);
    }
    switch (command) {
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
          document.querySelector(".ytp-next-button, ytmusic-player-bar .next-button")?.click();
        }
        break;
      case "toggle-shuffle":
        toggleRawShuffle();
        break;
      case "open-search":
        openPlaylistSearch();
        break;
      case "reset-bar-position":
        resetBarPosition(true);
        break;
    }
  }

  function syncCustomHotkeyListener() {
    if (!window.RawShuffleHotkeys) return;
    if (!customHotkeyListener) {
      customHotkeyListener = window.RawShuffleHotkeys.attachPageListener({
        onTrigger: (action) => runLocalControlCommand(action)
      });
    }
    const map = settings.customHotkeys || settings.companionHotkeys || null;
    customHotkeyListener.update(map, {
      companionConnected: Boolean(settings.companionEnabled && companionConnected),
      enabled: true
    });
  }

  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "SETTINGS_CHANGED") {
      settings = { ...settings, ...msg.settings };
      if (typeof msg.companionConnected === "boolean") {
        companionConnected = msg.companionConnected;
      }
      syncCustomHotkeyListener();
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
      runLocalControlCommand(msg.command);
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
    if (typeof res?.companionConnected === "boolean") {
      companionConnected = res.companionConnected;
    }
    syncCustomHotkeyListener();

    interceptYouTubePlayerButtons();
    await handlePageChange();

    window.addEventListener("yt-navigate-finish", () => handlePageChange());

    // Recover cleanly on Safari browser Back/Forward (popstate) and bfcache restore (pageshow)
    window.addEventListener("popstate", () => {
      isNavigating = false;
      livePlayerVideoId = null;
      setTimeout(() => {
        window.postMessage({ type: "RAWSHUFFLE_GET_PLAYER_STATE" }, window.location.origin);
        handlePageChange();
      }, 420);
    });

    const persistPlayingStateBeforeReload = () => {
      try {
        if (!settings.enabled || window.__rsUserPaused) return;
        const v = findBestVideoForPiP() || document.querySelector("video.html5-main-video") || document.querySelector("video");
        if (v && !v.paused && !v.ended) {
          sessionStorage.setItem(
            AUTOPLAY_FLAG_KEY,
            JSON.stringify({ ts: Date.now(), videoId: getActiveVideoId() || null, fromReload: true })
          );
        }
      } catch (_) {}
    };
    window.addEventListener("beforeunload", persistPlayingStateBeforeReload);
    window.addEventListener("pagehide", persistPlayingStateBeforeReload);

    window.addEventListener("pageshow", (e) => {
      if (e.persisted) {
        isNavigating = false;
        attachedVideo = null;
        livePlayerVideoId = null;
        window.postMessage({ type: "RAWSHUFFLE_GET_PLAYER_STATE" }, window.location.origin);
        handlePageChange();
      }
    });

    window.postMessage({ type: "RAWSHUFFLE_GET_PLAYER_STATE" }, window.location.origin);

    let lastObservedUrl = window.location.href;
    let lastObservedVid = getActiveVideoId();
    setInterval(() => {
      const curUrl = window.location.href;
      const curVid = getActiveVideoId();
      if (curUrl !== lastObservedUrl || curVid !== lastObservedVid) {
        const pid = getPlaylistIdFromUrl(curUrl);
        lastObservedUrl = curUrl;
        lastObservedVid = curVid;
        if (Date.now() - lastNavStartedAt > 1800) {
          isNavigating = false;
        }
        if (pid && pid !== currentPlaylistId) {
          handlePageChange();
        } else {
          syncManualTrackToHistory();
          attachVideoListeners();
          enforceAutoplayIfFlagged();
          renderUI();
        }
      }
      syncBarPlayPauseIcon();
    }, 500);

    setInterval(() => {
      attachVideoListeners();
      syncMediaSessionState();
      if (syncManualTrackToHistory()) {
        renderUI();
      }
      if (settings.enabled && getPlaylistIdFromUrl()) {
        killYouTubeNativeShuffle();
        autoDismissBlockingPopups();
      }
      if (getPlaylistIdFromUrl() && !document.getElementById("rawshuffle-bar")) {
        renderUI();
      }
    }, 1500);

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
    prev: () => playPrevShuffledTrack(),
    togglePlayPause: () => togglePlayPause(),
    play: () => {
      window.__rsUserPaused = false;
      ensureUnmuted();
      const v = findBestVideoForPiP();
      if (v && v.paused) v.play().catch(() => {});
    },
    pause: () => {
      window.__rsUserPaused = true;
      lastUserPauseAt = Date.now();
      clearPendingAutoplay();
      const v = findBestVideoForPiP();
      if (v && !v.paused) v.pause();
    },
    togglePiP: () => togglePictureInPicture(),
    enterPiPIfPlaying: () => {
      const v = findBestVideoForPiP();
      if (!v || v.paused || v.videoWidth <= 0) return;
      if (isVideoInPiP(v)) return;
      setPiPMode(v, "enter");
    },
    resumeIfSystemPaused: () => {
      const v = findBestVideoForPiP();
      if (!v || isVideoInPiP(v)) return;
      if (v.paused && !v.ended && !isUserPausedRecently()) {
        ensureUnmuted();
        try {
          window.postMessage({ type: "RAWSHUFFLE_FORCE_PLAY" }, window.location.origin);
        } catch (_) {}
        v.play().catch(() => {});
      }
    },
    isPlaying: () => {
      const v = findBestVideoForPiP();
      return Boolean(v && !v.paused && !v.ended);
    },
    hasActiveVideo: () => {
      const v = findBestVideoForPiP();
      return Boolean(v && !v.paused && v.videoWidth > 0 && v.videoHeight > 0);
    },
    setPiPChromeHidden: (hidden) => {
      const bar = document.getElementById("rawshuffle-bar");
      if (bar) bar.style.display = hidden ? "none" : "";
    },
    prepareVideoForAndroidPiP: () => {
      window.__rsUserPaused = false;
      ensureUnmuted();
      if (isYouTubeMusic) {
        const playerPage = document.querySelector("ytmusic-player-page");
        const isPlayerOpen = Boolean(playerPage && playerPage.hasAttribute("player-page-open"));
        if (!isPlayerOpen) {
          const openBtn = document.querySelector(
            'ytmusic-player-bar .toggle-player-page-button, ytmusic-player-bar button[aria-label*="player page" i], ytmusic-player-bar .middle-controls'
          );
          if (openBtn) { try { openBtn.click(); } catch (_) {} }
        }
        const v = findBestVideoForPiP();
        if (v && v.videoWidth === 0) {
          const videoBtn = document.querySelector(
            'ytmusic-av-toggle .video-button:not([disabled]), ytmusic-player-page button[aria-label="Video"], ytmusic-av-toggle [aria-label="Video"]'
          );
          if (videoBtn) { try { videoBtn.click(); } catch (_) {} }
        }
      }
      const v = findBestVideoForPiP();
      if (v && v.paused) v.play().catch(() => {});
      return Boolean(v && v.videoWidth > 0);
    },
    resetBarPosition: () => resetBarPosition(true)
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
}

// === RawShuffle Spotify Web Controller ===
if (window.location.hostname === "open.spotify.com") {
(() => {
  const bootSp = () => {
/**
 * RawShuffle Spotify Web Content Script (runs in ISOLATED world on open.spotify.com)
 * - Coordinates with spotify-bridge.js (MAIN world) for full playlist indexing and
 *   instant track jumps without any API key.
 * - Uses the shared window.RawShuffleRNG engine (Web Crypto CSPRNG + optional
 *   Cloudflare LavaRand XOR + optional session repeat decay).
 * - Zero innerHTML usage (safe DOM construction only).
 */
(() => {
  if (window.__rawshuffleSpotifyContentReady) return;
  window.__rawshuffleSpotifyContentReady = true;

  const api = window.__rawshuffleStandaloneApi;
  const SESSION_KEY_PREFIX = "rawshuffle_sp_state_v3_";
  const BAR_POS_STORAGE_KEY = "rawshuffle_sp_bar_pos_v1";

  let settings = {
    enabled: false,
    autoDisableYtShuffle: true,
    reduceRepeats: false,
    lavaRandEnabled: false,
    spotifyEnabled: true,
    spotifyBarHidden: false,
    customHotkeys: null
  };
  let companionConnected = false;
  let customHotkeyListener = null;

  let currentCollection = null; // { kind: "playlist"|"liked"|"album", id, key, contextUri }
  let playlistTracks = [];
  let expectedTotalCount = 0;
  let completedFullScanKey = null;
  let isIndexing = false;
  let indexingProgress = 0;
  let indexError = "";
  let needsRefreshHint = false;
  let historyStack = [];
  let historyPointer = -1;
  let playCounts = {};
  let lastEntropySource = "True Random";
  let lavaLocalPool = [];
  let nativeShuffleBlockedCount = 0;
  let shuffleNoticeShownForKey = null;
  let isNavigating = false;
  let isKillingShuffle = false;
  let lastJumpAt = 0;
  let lastUserRowClickAt = 0;
  let lastShuffleKillAt = 0;
  let lastObservedTrackId = null;
  let lastObservedTrackKey = null;
  let lastObservedProgressSec = 0;
  let lastObservedDurationSec = 0;
  let expectedTrackId = null;
  let pendingExpectedUntil = 0;
  let prevTrackIdxBeforeJump = -1;
  let bridgeNowPlaying = { trackId: null, title: null, artist: null, album: null, updatedAt: 0 };

  let reqCounter = 0;
  const pendingRequests = new Map();

  function sendBridgeRequest(type, payload = {}, timeoutMs = 20000) {
    return new Promise((resolve) => {
      const reqId = `rs_${Date.now()}_${++reqCounter}`;
      const timer = setTimeout(() => {
        pendingRequests.delete(reqId);
        resolve({ ok: false, reason: "BRIDGE_TIMEOUT", error: "Bridge timed out" });
      }, timeoutMs);

      pendingRequests.set(reqId, (data) => {
        clearTimeout(timer);
        pendingRequests.delete(reqId);
        resolve(data);
      });

      window.postMessage({ type, reqId, ...payload }, "*");
    });
  }

  function getHeaderExpectedSongCount() {
    try {
      const main = document.querySelector("main") || document.body;
      const headerText = (main?.innerText || "").slice(0, 1400);
      const m = headerText.match(/\b(\d{1,3}(?:,\d{3})*|\d+)\s+songs?\b/i);
      if (m) {
        const n = parseInt(m[1].replace(/,/g, ""), 10);
        if (!Number.isNaN(n) && n > 0) return n;
      }
    } catch (_) {}
    return 0;
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || typeof msg.type !== "string" || !msg._fromBridge) return;

    if (msg.type === "RAWSHUFFLE_SP_INDEX_PROGRESS") {
      indexingProgress = msg.count || 0;
      if (msg.total && msg.total > expectedTotalCount) {
        expectedTotalCount = msg.total;
      }
      renderUI();
      return;
    }

    if (msg.type === "RAWSHUFFLE_SP_NOW_PLAYING") {
      const prevTitle = bridgeNowPlaying.title;
      const prevId = bridgeNowPlaying.trackId;
      bridgeNowPlaying = {
        trackId: msg.trackId || null,
        title: msg.title || null,
        artist: msg.artist || null,
        album: msg.album || null,
        updatedAt: Date.now()
      };
      // If bridge reports a genuinely different track, clear stale expectedTrackId if mismatched
      if (
        (msg.trackId && msg.trackId !== prevId && expectedTrackId && msg.trackId !== expectedTrackId) ||
        (msg.title && msg.title !== prevTitle && !msg.trackId && Date.now() >= pendingExpectedUntil)
      ) {
        expectedTrackId = msg.trackId || null;
      }
      if (currentCollection && playlistTracks.length > 0) {
        const updated = syncManualTrackToHistory();
        if (updated || msg.trackId !== prevId || msg.title !== prevTitle) {
          renderUI();
        }
      }
      return;
    }

    if (msg.type === "RAWSHUFFLE_SP_MEDIA_SESSION_ACTION") {
      if (settings.enabled && settings.spotifyEnabled && currentCollection) {
        if (msg.action === "nexttrack") playNextRandomTrack();
        else if (msg.action === "previoustrack") playPrevShuffledTrack();
      }
      return;
    }

    if (msg.type === "RAWSHUFFLE_SP_BRIDGE_STATE") {
      const hasPlaylistOp =
        (Array.isArray(msg.playlistOps) && msg.playlistOps.length > 0) ||
        (Array.isArray(msg.knownOps) &&
          msg.knownOps.some((op) => /playlist/i.test(op)));
      const domExpected = getHeaderExpectedSongCount();
      const targetTotal = Math.max(expectedTotalCount, domExpected);
      const isPartial = targetTotal > 0 && playlistTracks.length < targetTotal * 0.95;

      if (
        msg.hasToken &&
        currentCollection &&
        !isIndexing &&
        completedFullScanKey !== currentCollection.key &&
        (needsRefreshHint || playlistTracks.length === 0 || (hasPlaylistOp && isPartial))
      ) {
        needsRefreshHint = false;
        indexFullCollection(currentCollection, true, false);
      }
      return;
    }

    if (msg.type.endsWith("_RESULT") && msg.reqId && pendingRequests.has(msg.reqId)) {
      pendingRequests.get(msg.reqId)(msg);
    }
  });

  function parseCollectionFromUrl(urlStr = window.location.href) {
    try {
      const u = new URL(urlStr);
      if (u.hostname !== "open.spotify.com") return null;

      const plMatch = u.pathname.match(/^\/playlist\/([a-zA-Z0-9]+)/);
      if (plMatch) {
        const id = plMatch[1];
        return {
          kind: "playlist",
          id,
          key: `playlist:${id}`,
          contextUri: `spotify:playlist:${id}`
        };
      }

      if (/^\/collection\/tracks\/?$/.test(u.pathname)) {
        return {
          kind: "liked",
          id: "__liked_songs__",
          key: "liked:__liked_songs__",
          contextUri: null
        };
      }

      const alMatch = u.pathname.match(/^\/album\/([a-zA-Z0-9]+)/);
      if (alMatch) {
        const id = alMatch[1];
        return {
          kind: "album",
          id,
          key: `album:${id}`,
          contextUri: `spotify:album:${id}`
        };
      }
    } catch (_) {}
    return null;
  }

  function formatNumber(n) {
    return typeof n === "number" ? n.toLocaleString() : String(n);
  }

  function parseTimeToSeconds(str) {
    if (!str) return 0;
    const parts = String(str).trim().split(":").map((p) => parseInt(p, 10));
    if (parts.some((n) => Number.isNaN(n))) return 0;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
  }

  function normalizeTrackText(str) {
    return String(str || "")
      .normalize("NFKC")
      .replace(/[‘’′]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[–—]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function dedupeMarqueeText(str) {
    const s = String(str || "").trim();
    if (s.length >= 6 && s.length % 2 === 0) {
      const half = s.slice(0, s.length / 2);
      if (half === s.slice(s.length / 2)) return half.trim();
    }
    return s;
  }

  function getTrackBaseName(t) {
    if (t?.name) return t.name;
    const raw = t?.title || "";
    const idx = raw.indexOf(" — ");
    return idx > 0 ? raw.slice(0, idx) : raw;
  }

  function extractTrackIdFromRow(row) {
    if (!row) return null;
    const link = row.querySelector('a[href*="/track/"]');
    if (!link) return null;
    const m = (link.getAttribute("href") || "").match(/\/track\/([a-zA-Z0-9]+)/);
    return m ? m[1] : null;
  }

  function getActivePlayingRowTrackId() {
    const pauseBtn = document.querySelector('[data-testid="tracklist-row"] button[aria-label^="Pause "]');
    if (pauseBtn) {
      const row = pauseBtn.closest('[data-testid="tracklist-row"]');
      const tid = extractTrackIdFromRow(row);
      if (tid) return tid;
    }
    return null;
  }

  function getNowPlayingInfo() {
    const widget = document.querySelector('[data-testid="now-playing-widget"]');
    let trackId = null;
    let title = null;
    let artist = null;

    // 1. Check active playing row in the visible playlist DOM (exact trackId when visible)
    const activeRowId = getActivePlayingRowTrackId();
    if (activeRowId) trackId = activeRowId;

    // 2. Check MAIN-world bridge metadata (MediaSession.metadata & connect-state)
    if (!trackId && bridgeNowPlaying.trackId) {
      trackId = bridgeNowPlaying.trackId;
    }
    if (bridgeNowPlaying.title) {
      title = bridgeNowPlaying.title;
    }
    if (bridgeNowPlaying.artist) {
      artist = bridgeNowPlaying.artist;
    }

    // 3. Read DOM now-playing-widget (handles aria-label + link/title/artist selectors)
    if (widget) {
      const widgetAria = widget.getAttribute("aria-label") || "";
      const ariaMatch = widgetAria.match(/^Now playing:\s*(.+?)\s+by\s+(.+)$/i);

      const trackLink =
        widget.querySelector('a[href*="/track/"]') ||
        widget.querySelector('[data-testid="context-item-link"]');
      if (trackLink) {
        const href = trackLink.getAttribute("href") || "";
        const m = href.match(/\/track\/([a-zA-Z0-9]+)/);
        if (m && !trackId) trackId = m[1];
        if (!title) {
          const domTitle = dedupeMarqueeText(trackLink.textContent || "");
          if (domTitle) title = domTitle;
        }
      }
      if (!title) {
        const titleEl = widget.querySelector('[data-testid="context-item-info-title"]');
        if (titleEl) {
          const firstLink = titleEl.querySelector("a");
          const domTitle = dedupeMarqueeText((firstLink || titleEl).textContent || "");
          if (domTitle) title = domTitle;
        }
      }
      if (!title && ariaMatch) {
        title = ariaMatch[1].trim();
      }
      if (!artist) {
        const artistLinks = widget.querySelectorAll(
          'a[data-testid="context-item-info-artist"], [data-testid="context-item-info-subtitles"] a, a[href*="/artist/"]'
        );
        if (artistLinks.length) {
          const seenA = new Set();
          const names = [];
          for (const a of artistLinks) {
            const nm = (a.textContent || "").trim();
            if (nm && !seenA.has(nm)) {
              seenA.add(nm);
              names.push(nm);
            }
          }
          if (names.length) artist = names.join(", ");
        } else if (ariaMatch) {
          artist = ariaMatch[2].trim();
        }
      }
    }

    // 4. Fallback to document.title ("Song Title • Artist Name") while playing
    if (!title && document.title && document.title.includes(" • ")) {
      const parts = document.title.split(" • ");
      if (parts.length >= 2 && !/^Spotify/i.test(parts[0].trim())) {
        title = parts[0].trim();
        if (!artist) artist = parts[1].trim();
      }
    }

    const posEl = document.querySelector('[data-testid="playback-position"]');
    const durEl = document.querySelector('[data-testid="playback-duration"]');
    let positionSec = parseTimeToSeconds(posEl?.textContent);
    let durationSec = parseTimeToSeconds(durEl?.textContent);

    if (!durationSec) {
      const slider = document.querySelector('[data-testid="playback-progressbar"] input[type="range"]');
      if (slider) {
        const v = Number(slider.value || slider.getAttribute("aria-valuenow") || 0);
        const max = Number(slider.max || slider.getAttribute("aria-valuemax") || 0);
        if (max > 1000) {
          positionSec = v / 1000;
          durationSec = max / 1000;
        } else if (max > 0) {
          positionSec = v;
          durationSec = max;
        }
      }
    }

    const playPauseBtn = document.querySelector('button[data-testid="control-button-playpause"]');
    const ariaLabel = (playPauseBtn?.getAttribute("aria-label") || "").toLowerCase();
    const isPlaying = ariaLabel.includes("pause");

    return { trackId, title, artist, positionSec, durationSec, isPlaying };
  }

  function getLiveNowPlayingTrackIndex(np = getNowPlayingInfo()) {
    if (!playlistTracks.length) return -1;
    if (np.trackId) {
      const byId = playlistTracks.findIndex((t) => t.trackId === np.trackId);
      if (byId >= 0) return byId;
    }
    if (np.title) {
      const needleTitle = normalizeTrackText(dedupeMarqueeText(np.title));
      if (!needleTitle) return -1;

      if (np.artist) {
        const firstArtist = normalizeTrackText(np.artist.split(",")[0]);
        if (firstArtist) {
          const byTitleAndArtist = playlistTracks.findIndex(
            (t) =>
              normalizeTrackText(getTrackBaseName(t)) === needleTitle &&
              normalizeTrackText(t.artist || t.title || "").includes(firstArtist)
          );
          if (byTitleAndArtist >= 0) return byTitleAndArtist;
        }
      }

      const byName = playlistTracks.findIndex(
        (t) => normalizeTrackText(getTrackBaseName(t)) === needleTitle
      );
      if (byName >= 0) return byName;
    }
    return -1;
  }

  function getCurrentTrackIndex() {
    const liveIdx = getLiveNowPlayingTrackIndex();
    if (liveIdx >= 0) return liveIdx;
    if (expectedTrackId && playlistTracks.length) {
      const byExp = playlistTracks.findIndex((t) => t.trackId === expectedTrackId);
      if (byExp >= 0) return byExp;
    }
    return -1;
  }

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
      const tid = playlistTracks[trackIdx].trackId;
      playCounts[tid] = (playCounts[tid] || 0) + 1;
    }
    if (currentCollection) {
      saveSessionState(currentCollection.key);
    }
    return true;
  }

  function syncManualTrackToHistory(np = getNowPlayingInfo()) {
    if (isNavigating || !currentCollection || !playlistTracks.length) return false;
    const liveIdx = getLiveNowPlayingTrackIndex(np);
    if (liveIdx < 0) return false;

    if (Date.now() < pendingExpectedUntil) {
      if (expectedTrackId && playlistTracks[liveIdx]?.trackId === expectedTrackId) {
        // Spotify DOM caught up to our RawShuffle jump
        pendingExpectedUntil = 0;
        prevTrackIdxBeforeJump = -1;
        return false;
      }
      if (liveIdx === prevTrackIdxBeforeJump) {
        // Spotify DOM is still showing the pre-jump track momentarily; wait
        return false;
      }
      // User switched to a completely different track right after our jump
      pendingExpectedUntil = 0;
      expectedTrackId = null;
      prevTrackIdxBeforeJump = -1;
    }

    if (historyPointer >= 0 && historyStack[historyPointer] === liveIdx) {
      return false;
    }

    return recordTrackInHistory(liveIdx, true);
  }

  function extractDomTracks() {
    const rows = document.querySelectorAll('[data-testid="tracklist-row"]');
    const tracks = [];
    const seen = new Set();
    for (const row of rows) {
      const link = row.querySelector('a[href*="/track/"]');
      if (!link) continue;
      const m = (link.getAttribute("href") || "").match(/\/track\/([a-zA-Z0-9]+)/);
      if (!m || seen.has(m[1])) continue;
      seen.add(m[1]);

      const name = (link.textContent || "").trim() || "Untitled Track";
      const artistLinks = row.querySelectorAll('a[href*="/artist/"]');
      const artistNames = [];
      const seenA = new Set();
      for (const a of artistLinks) {
        const nm = (a.textContent || "").trim();
        if (nm && !seenA.has(nm)) {
          seenA.add(nm);
          artistNames.push(nm);
        }
      }
      const artist = artistNames.join(", ");
      const albumLink = row.querySelector('a[href*="/album/"]');
      const album = (albumLink?.textContent || "").trim();
      const rowHolder = row.closest('[role="row"][aria-rowindex]');
      const rowIndex = parseInt(rowHolder?.getAttribute("aria-rowindex") || "0", 10) || 0;

      tracks.push({
        videoId: m[1],
        trackId: m[1],
        uri: `spotify:track:${m[1]}`,
        name,
        artist,
        album,
        title: artist ? `${name} — ${artist}` : name,
        rowIndex
      });
    }
    return tracks;
  }

  function mergeTracksPreserveOrder(existingList, incomingList) {
    const byId = new Map();
    for (const t of existingList || []) {
      if (t?.trackId) byId.set(t.trackId, t);
    }
    for (const t of incomingList || []) {
      if (!t?.trackId) continue;
      const prev = byId.get(t.trackId);
      if (!prev) {
        byId.set(t.trackId, t);
      } else {
        byId.set(t.trackId, {
          ...prev,
          ...t,
          artist: t.artist || prev.artist || "",
          album: t.album || prev.album || "",
          name: t.name || prev.name || prev.title,
          title: (t.artist || prev.artist)
            ? `${t.name || prev.name || prev.title} — ${t.artist || prev.artist}`
            : (t.name || prev.name || prev.title),
          rowIndex: t.rowIndex || prev.rowIndex || 0
        });
      }
    }
    const merged = Array.from(byId.values());
    const hasRows = merged.some((t) => t.rowIndex > 0);
    if (hasRows && merged.every((t) => t.rowIndex > 0)) {
      merged.sort((a, b) => a.rowIndex - b.rowIndex);
    }
    return merged;
  }

  function findPlaylistScrollContainer() {
    const firstRow = document.querySelector('[data-testid="tracklist-row"]');
    if (!firstRow) return null;
    let el = firstRow.parentElement;
    while (el && el !== document.body) {
      const style = window.getComputedStyle(el);
      const oy = style.overflowY;
      if ((oy === "auto" || oy === "scroll" || oy === "overlay") && el.scrollHeight > el.clientHeight + 120) {
        return el;
      }
      el = el.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  async function scanPlaylistViaVirtualScroll(colKey, targetTotal) {
    const scroller = findPlaylistScrollContainer();
    if (!scroller) return [];

    const origScrollTop = scroller.scrollTop;
    const collected = new Map();
    const absorbVisible = () => {
      for (const t of extractDomTracks()) {
        if (!collected.has(t.trackId)) {
          collected.set(t.trackId, t);
        }
      }
    };

    absorbVisible();
    const step = Math.max(320, Math.floor(scroller.clientHeight * 0.78));
    let pos = 0;
    let stagnant = 0;
    let lastCount = collected.size;

    try {
      scroller.scrollTop = 0;
      await new Promise((r) => setTimeout(r, 90));
      absorbVisible();

      for (let iter = 0; iter < 450; iter++) {
        // Abort if user navigated to another playlist
        if (parseCollectionFromUrl()?.key !== colKey) break;

        const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        pos = Math.min(maxScroll, pos + step);
        scroller.scrollTop = pos;

        await new Promise((r) => setTimeout(r, 75));
        absorbVisible();

        indexingProgress = collected.size;
        if (iter % 3 === 0) renderUI();

        if (targetTotal > 0 && collected.size >= targetTotal) break;

        if (pos >= maxScroll) {
          // Give Spotify one extra beat to append more virtual rows at bottom
          await new Promise((r) => setTimeout(r, 180));
          absorbVisible();
          if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 20) {
            if (collected.size === lastCount) {
              stagnant++;
              if (stagnant >= 3) break;
            } else {
              stagnant = 0;
            }
          }
        }
        lastCount = collected.size;
      }
    } finally {
      scroller.scrollTop = origScrollTop;
    }

    const list = Array.from(collected.values());
    if (list.some((t) => t.rowIndex > 0)) {
      list.sort((a, b) => (a.rowIndex || 999999) - (b.rowIndex || 999999));
    }
    return list;
  }

  function saveSessionState(key) {
    if (!key) return;
    // Do not persist clearly incomplete indexes so refresh can fetch full list
    if (expectedTotalCount > 0 && playlistTracks.length < expectedTotalCount * 0.9) return;
    try {
      const payload = {
        ts: Date.now(),
        tracks: playlistTracks,
        expectedTotalCount,
        historyStack: historyStack.slice(-400),
        historyPointer,
        playCounts,
        lastEntropySource
      };
      sessionStorage.setItem(SESSION_KEY_PREFIX + key, JSON.stringify(payload));
    } catch (_) {}
  }

  function loadSessionState(key) {
    if (!key) return false;
    try {
      const raw = sessionStorage.getItem(SESSION_KEY_PREFIX + key);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (Array.isArray(data.tracks) && data.tracks.length > 0 && Date.now() - data.ts < 30 * 60 * 1000) {
        const domExpected = getHeaderExpectedSongCount();
        if (domExpected > 0 && data.tracks.length < domExpected * 0.9) return false;
        playlistTracks = data.tracks;
        expectedTotalCount = data.expectedTotalCount || data.tracks.length;
        historyStack = Array.isArray(data.historyStack) ? data.historyStack : [];
        historyPointer = typeof data.historyPointer === "number" ? data.historyPointer : historyStack.length - 1;
        playCounts = data.playCounts && typeof data.playCounts === "object" ? data.playCounts : {};
        lastEntropySource = data.lastEntropySource || "True Random";
        return true;
      }
    } catch (_) {}
    return false;
  }

  let toastTimer = null;
  function showToast(message) {
    let toast = document.getElementById("rawshuffle-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "rawshuffle-toast";
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 3600);
  }

  async function refillLocalLavaPoolIfNeeded() {
    if (!settings.lavaRandEnabled) return;
    if (lavaLocalPool.length >= 16) return;
    try {
      const res = await api.runtime.sendMessage({ type: "POP_LAVA_BYTES", count: 32 });
      if (Array.isArray(res?.bytes) && res.bytes.length > 0) {
        lavaLocalPool.push(...res.bytes);
      }
    } catch (_) {}
  }

  function getShuffleButton() {
    return (
      document.querySelector('button[data-testid="control-button-shuffle"]') ||
      document.querySelector('footer button[aria-label*="shuffle" i]')
    );
  }

  function isSpotifyShuffleActive(btn) {
    if (!btn) return false;
    const checked = (btn.getAttribute("aria-checked") || "").toLowerCase();
    if (checked === "true" || checked === "mixed") return true;
    const label = (btn.getAttribute("aria-label") || "").toLowerCase();
    if (label.includes("disable")) return true;
    return false;
  }

  async function killSpotifyNativeShuffle() {
    if (!settings.enabled || !settings.autoDisableYtShuffle) return;
    if (isKillingShuffle || Date.now() - lastShuffleKillAt < 1800) return;

    const btn = getShuffleButton();
    if (!isSpotifyShuffleActive(btn)) return;

    isKillingShuffle = true;
    lastShuffleKillAt = Date.now();

    try {
      // 1. Try API + Connect State disable first (turns off both Shuffle & Smart Shuffle cleanly)
      await sendBridgeRequest("RAWSHUFFLE_SP_DISABLE_SHUFFLE", {}, 4000);
      await new Promise((r) => setTimeout(r, 320));

      // 2. DOM fallback: Spotify's 3-state button cycles Shuffle -> Smart Shuffle -> Off
      for (let attempt = 0; attempt < 2; attempt++) {
        const currentBtn = getShuffleButton();
        if (!isSpotifyShuffleActive(currentBtn)) break;
        currentBtn.click();
        await new Promise((r) => setTimeout(r, 360));
      }

      const finalBtn = getShuffleButton();
      if (!isSpotifyShuffleActive(finalBtn)) {
        nativeShuffleBlockedCount++;
        if (currentCollection && shuffleNoticeShownForKey !== currentCollection.key) {
          shuffleNoticeShownForKey = currentCollection.key;
          showToast("✓ Disabled Spotify Shuffle / Smart Shuffle");
        }
      }
    } finally {
      isKillingShuffle = false;
    }
  }

  async function indexFullCollection(col, forceRefresh = false, allowScrollFallback = true) {
    if (!col || isIndexing) return;
    const initialDomExpected = getHeaderExpectedSongCount();
    if (!forceRefresh && currentCollection?.key === col.key && playlistTracks.length > 0) {
      const goal = Math.max(expectedTotalCount, initialDomExpected);
      if (!goal || playlistTracks.length >= goal * 0.95) return;
    }

    currentCollection = col;
    if (!forceRefresh && loadSessionState(col.key)) {
      indexError = "";
      needsRefreshHint = false;
      renderUI();
      return;
    }

    isIndexing = true;
    indexingProgress = playlistTracks.length;
    indexError = "";
    needsRefreshHint = false;
    renderUI();

    try {
      const res = await sendBridgeRequest(
        "RAWSHUFFLE_SP_FETCH_PLAYLIST",
        { kind: col.kind, id: col.id },
        45000
      );

      const domExpected = getHeaderExpectedSongCount();
      expectedTotalCount = Math.max(expectedTotalCount, res?.totalCount || 0, domExpected);

      if (res?.ok && Array.isArray(res.tracks) && res.tracks.length > 0) {
        playlistTracks =
          forceRefresh || res.tracks.length >= playlistTracks.length
            ? res.tracks
            : mergeTracksPreserveOrder(playlistTracks, res.tracks);
        if (res.reachedEnd) {
          completedFullScanKey = col.key;
          expectedTotalCount = playlistTracks.length;
        } else {
          expectedTotalCount = Math.max(expectedTotalCount, playlistTracks.length);
        }
        indexError = "";
        needsRefreshHint = Boolean(res?.needsRefresh && expectedTotalCount > playlistTracks.length);
      } else {
        const domTracks = extractDomTracks();
        if (domTracks.length > 0) {
          playlistTracks = mergeTracksPreserveOrder(playlistTracks, domTracks);
          expectedTotalCount = Math.max(expectedTotalCount, playlistTracks.length);
          needsRefreshHint = Boolean(res?.needsRefresh);
        } else {
          needsRefreshHint = Boolean(res?.needsRefresh);
          indexError = res?.error || res?.reason || "Could not load playlist";
        }
      }

      // Last-resort guaranteed loader: if API still returned fewer than 90% of songs,
      // scan Spotify's virtualized list quickly and restore scroll position.
      const targetTotal = Math.max(expectedTotalCount, getHeaderExpectedSongCount());
      if (
        allowScrollFallback &&
        completedFullScanKey !== col.key &&
        targetTotal > 40 &&
        playlistTracks.length < targetTotal * 0.9 &&
        parseCollectionFromUrl()?.key === col.key
      ) {
        const scanned = await scanPlaylistViaVirtualScroll(col.key, targetTotal);
        if (scanned.length > playlistTracks.length) {
          playlistTracks = mergeTracksPreserveOrder(playlistTracks, scanned);
          expectedTotalCount = Math.max(expectedTotalCount, playlistTracks.length);
          needsRefreshHint = false;
          indexError = "";
        }
      }

      if (playlistTracks.length > 0) {
        saveSessionState(col.key);
      }
    } finally {
      isIndexing = false;
      renderUI();
    }
  }

  function clickDomTrackIfVisible(trackId) {
    const link = document.querySelector(`[data-testid="tracklist-row"] a[href*="/track/${trackId}"]`);
    if (!link) return false;
    const row = link.closest('[data-testid="tracklist-row"]');
    if (!row) return false;
    const playBtn =
      row.querySelector('button[aria-label^="Play "]') ||
      row.querySelector('button[data-testid="play-button"]') ||
      row.querySelector('[aria-colindex="1"] button');
    if (playBtn) {
      playBtn.click();
      return true;
    }
    row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    return true;
  }

  async function scrollAndClickTrackRow(track, trackIndex) {
    if (clickDomTrackIfVisible(track.trackId)) return true;

    const scroller = findPlaylistScrollContainer();
    if (!scroller || playlistTracks.length === 0) return false;

    const origScrollTop = scroller.scrollTop;
    const targetRow = track.rowIndex || (trackIndex + 2); // Spotify header row is aria-rowindex=1
    const totalRows = Math.max(playlistTracks.length, expectedTotalCount || 0) + 1;
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    if (maxScroll <= 0) return false;

    // Estimate header offset + ~56px row height, refine using live aria-rowindex feedback
    let guessScroll = Math.min(
      maxScroll,
      Math.max(0, Math.round((trackIndex / Math.max(1, totalRows)) * maxScroll))
    );

    try {
      for (let hop = 0; hop < 8; hop++) {
        scroller.scrollTop = guessScroll;
        await new Promise((r) => setTimeout(r, 110));

        if (clickDomTrackIfVisible(track.trackId)) {
          return true;
        }

        const visibleHolders = Array.from(
          document.querySelectorAll('[role="row"][aria-rowindex]')
        )
          .map((el) => parseInt(el.getAttribute("aria-rowindex") || "0", 10))
          .filter((n) => n >= 2)
          .sort((a, b) => a - b);

        if (visibleHolders.length === 0) {
          guessScroll = Math.min(maxScroll, guessScroll + Math.round(scroller.clientHeight * 0.6));
          continue;
        }

        const minVis = visibleHolders[0];
        const maxVis = visibleHolders[visibleHolders.length - 1];
        const midVis = Math.round((minVis + maxVis) / 2);
        const diffRows = targetRow - midVis;

        if (Math.abs(diffRows) <= 2) {
          // Nudge gently around target area in case rowIndex shifted by unavailable rows
          const nudge = hop % 2 === 0 ? 180 : -220;
          guessScroll = Math.min(maxScroll, Math.max(0, guessScroll + nudge));
        } else {
          const avgRowHeight = Math.max(48, Math.min(68, scroller.scrollHeight / Math.max(1, totalRows)));
          guessScroll = Math.min(
            maxScroll,
            Math.max(0, Math.round(scroller.scrollTop + diffRows * avgRowHeight))
          );
        }
      }
      return false;
    } finally {
      setTimeout(() => {
        scroller.scrollTop = origScrollTop;
      }, 160);
    }
  }

  async function wakeWebPlayerIfNeeded() {
    const np = getNowPlayingInfo();
    if (np.isPlaying) return false;

    const mainPlayBtn =
      document.querySelector('[data-testid="action-bar-row"] button[data-testid="play-button"]') ||
      document.querySelector('button[data-testid="play-button"]');
    const playPauseBtn = document.querySelector('button[data-testid="control-button-playpause"]');

    if (mainPlayBtn) {
      mainPlayBtn.click();
      await new Promise((r) => setTimeout(r, 900));
      return true;
    }
    if (playPauseBtn) {
      playPauseBtn.click();
      await new Promise((r) => setTimeout(r, 900));
      return true;
    }
    return false;
  }

  async function jumpToTrack(track, trackIndex) {
    if (!track || !currentCollection) return false;
    const preJumpIdx = getLiveNowPlayingTrackIndex();
    isNavigating = true;
    lastJumpAt = Date.now();

    try {
      let res = await sendBridgeRequest(
        "RAWSHUFFLE_SP_PLAY_TRACK",
        {
          trackUri: track.uri,
          trackId: track.trackId,
          contextUri: currentCollection.contextUri,
          positionIndex: trackIndex
        },
        7000
      );

      // If Spotify reports no active player (404), wake the Web Player once and retry
      if (!res?.ok && res?.status === 404) {
        const woke = await wakeWebPlayerIfNeeded();
        if (woke) {
          res = await sendBridgeRequest(
            "RAWSHUFFLE_SP_PLAY_TRACK",
            {
              trackUri: track.uri,
              trackId: track.trackId,
              contextUri: currentCollection.contextUri,
              positionIndex: trackIndex
            },
            7000
          );
        }
      }

      // Tier 3 fallback: directly locate and click the track row in Spotify's playlist UI
      if (!res?.ok) {
        const clicked = await scrollAndClickTrackRow(track, trackIndex);
        if (!clicked) {
          const detail = res?.reason || res?.error || "inactive player";
          if (res?.status === 403 || /premium/i.test(detail)) {
            showToast("Spotify Premium is required to jump anywhere in large playlists.");
          } else if (detail === "NO_TOKEN" || detail === "BRIDGE_TIMEOUT") {
            needsRefreshHint = true;
            showToast("Refresh this Spotify tab once (F5) so RawShuffle can control playback.");
          } else {
            showToast(`Could not switch Spotify track (${detail}). Try refreshing Spotify once.`);
          }
          renderUI();
          return false;
        }
      }

      expectedTrackId = track.trackId;
      prevTrackIdxBeforeJump = preJumpIdx;
      pendingExpectedUntil = Date.now() + 3500;
      playCounts[track.trackId] = (playCounts[track.trackId] || 0) + 1;
      saveSessionState(currentCollection.key);
      renderUI();
      setTimeout(() => {
        killSpotifyNativeShuffle();
        renderUI();
      }, 900);
      return true;
    } finally {
      setTimeout(() => {
        isNavigating = false;
      }, 450);
    }
  }

  async function playNextRandomTrack() {
    const col = currentCollection || parseCollectionFromUrl();
    if (!col) {
      showToast("Open a Spotify playlist or Liked Songs first.");
      return;
    }
    if (isNavigating) return;

    if (!playlistTracks.length) {
      await indexFullCollection(col, true);
      if (!playlistTracks.length) return;
    }

    // Capture any manually selected track into history before stepping/shuffling
    syncManualTrackToHistory();

    if (historyPointer >= 0 && historyPointer < historyStack.length - 1) {
      const nextPtr = historyPointer + 1;
      const nextIdx = historyStack[nextPtr];
      const track = playlistTracks[nextIdx];
      if (track) {
        const ok = await jumpToTrack(track, nextIdx);
        if (ok) {
          historyPointer = nextPtr;
          saveSessionState(currentCollection.key);
          showToast(`⏭ #${formatNumber(nextIdx + 1)} / ${formatNumber(playlistTracks.length)} · ${track.title}`);
        }
        return;
      }
    }

    await refillLocalLavaPoolIfNeeded();
    const curIdx = getCurrentTrackIndex();

    if (curIdx >= 0 && historyStack.length === 0) {
      recordTrackInHistory(curIdx, false);
    }

    const pick = window.RawShuffleRNG.pickNextIndex({
      totalCount: playlistTracks.length,
      currentIndex: curIdx,
      reduceRepeats: Boolean(settings.reduceRepeats),
      playCounts,
      tracks: playlistTracks,
      lavaPool: settings.lavaRandEnabled ? lavaLocalPool : null
    });

    if (pick.index < 0 || !playlistTracks[pick.index]) return;
    lastEntropySource = pick.entropySource;

    const chosen = playlistTracks[pick.index];
    const ok = await jumpToTrack(chosen, pick.index);
    if (ok) {
      recordTrackInHistory(pick.index, false);
      showToast(
        `🎲 #${formatNumber(pick.index + 1)} / ${formatNumber(playlistTracks.length)} · ${chosen.title}`
      );
    }
  }

  async function playPrevShuffledTrack() {
    if (!currentCollection || !playlistTracks.length) {
      document.querySelector('button[data-testid="control-button-skip-back"]')?.click();
      return;
    }
    if (isNavigating) return;

    // Capture any manually selected track first so Prev goes back to the song before it
    syncManualTrackToHistory();

    if (historyPointer > 0) {
      const prevPtr = historyPointer - 1;
      const prevIdx = historyStack[prevPtr];
      const track = playlistTracks[prevIdx];
      if (track) {
        const ok = await jumpToTrack(track, prevIdx);
        if (ok) {
          historyPointer = prevPtr;
          saveSessionState(currentCollection.key);
          showToast(`⏮ #${formatNumber(prevIdx + 1)} / ${formatNumber(playlistTracks.length)} · ${track.title}`);
        }
        return;
      }
    }
    document.querySelector('button[data-testid="control-button-skip-back"]')?.click();
  }

  let observedPlayPauseEl = null;
  let playPauseObserver = null;

  function syncSpotifyPlayPauseIcon() {
    const rsBtn = document.querySelector("#rawshuffle-bar .rs-playpause");
    const natBtn = document.querySelector('button[data-testid="control-button-playpause"]');

    if (natBtn && natBtn !== observedPlayPauseEl) {
      if (playPauseObserver) {
        try { playPauseObserver.disconnect(); } catch (_) {}
      }
      observedPlayPauseEl = natBtn;
      playPauseObserver = new MutationObserver(() => syncSpotifyPlayPauseIcon());
      playPauseObserver.observe(natBtn, { attributes: true, attributeFilter: ["aria-label"] });
    }

    if (!rsBtn || !natBtn) return;
    const isPlaying = (natBtn.getAttribute("aria-label") || "").toLowerCase().includes("pause");
    const nextSym = isPlaying ? "⏸" : "▶";
    if (rsBtn.textContent !== nextSym) {
      rsBtn.textContent = nextSym;
      rsBtn.title = isPlaying ? "Pause" : "Play";
      rsBtn.setAttribute("aria-label", isPlaying ? "Pause" : "Play");
    }
  }

  function togglePlayPause() {
    const btn = document.querySelector('button[data-testid="control-button-playpause"]');
    if (btn) btn.click();
    setTimeout(syncSpotifyPlayPauseIcon, 120);
  }

  async function toggleRawShuffle() {
    const nextEnabled = !settings.enabled;
    settings.enabled = nextEnabled;
    await api.runtime.sendMessage({
      type: "UPDATE_SETTINGS",
      patch: { enabled: nextEnabled }
    });
    if (nextEnabled) {
      await killSpotifyNativeShuffle();
      const col = parseCollectionFromUrl();
      if (col && (!playlistTracks.length || (expectedTotalCount > 0 && playlistTracks.length < expectedTotalCount))) {
        await indexFullCollection(col, true);
      }
      showToast("✓ RawShuffle enabled on Spotify Web");
    } else {
      showToast("RawShuffle paused");
    }
    renderUI();
  }

  let isDraggingBar = false;

  function loadSavedBarPosition() {
    try {
      const raw = localStorage.getItem(BAR_POS_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (typeof parsed?.left === "number" && typeof parsed?.top === "number") {
        return parsed;
      }
    } catch (_) {}
    return null;
  }

  function saveBarPosition(left, top) {
    try {
      localStorage.setItem(BAR_POS_STORAGE_KEY, JSON.stringify({ left, top }));
    } catch (_) {}
  }

  function clearSavedBarPosition() {
    try {
      localStorage.removeItem(BAR_POS_STORAGE_KEY);
    } catch (_) {}
  }

  function clampBarPosition(bar, left, top) {
    const pad = 10;
    const w = bar.offsetWidth || 280;
    const h = bar.offsetHeight || 42;
    const maxLeft = Math.max(pad, window.innerWidth - w - pad);
    const maxTop = Math.max(pad, window.innerHeight - h - pad);
    return {
      left: Math.min(Math.max(pad, left), maxLeft),
      top: Math.min(Math.max(pad, top), maxTop)
    };
  }

  function applySavedBarPosition(bar) {
    const saved = loadSavedBarPosition();
    if (!saved) {
      bar.style.left = "";
      bar.style.top = "";
      bar.style.right = "";
      bar.style.bottom = "";
      return;
    }
    const clamped = clampBarPosition(bar, saved.left, saved.top);
    bar.style.left = `${Math.round(clamped.left)}px`;
    bar.style.top = `${Math.round(clamped.top)}px`;
    bar.style.right = "auto";
    bar.style.bottom = "auto";
  }

  function resetBarPosition(showNotice = true) {
    clearSavedBarPosition();
    const bar = document.getElementById("rawshuffle-bar");
    if (bar) applySavedBarPosition(bar);
    if (showNotice) showToast("✓ RawShuffle bar position reset");
  }

  function attachBarDrag(handle, bar) {
    let lastTapTs = 0;
    handle.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const now = Date.now();
      if (now - lastTapTs < 320) {
        lastTapTs = 0;
        resetBarPosition(true);
        return;
      }
      lastTapTs = now;

      const rect = bar.getBoundingClientRect();
      const offsetX = e.clientX - rect.left;
      const offsetY = e.clientY - rect.top;
      isDraggingBar = true;
      bar.classList.add("is-dragging");

      if (handle.setPointerCapture) {
        try { handle.setPointerCapture(e.pointerId); } catch (_) {}
      }

      const onMove = (ev) => {
        if (!isDraggingBar) return;
        const clamped = clampBarPosition(bar, ev.clientX - offsetX, ev.clientY - offsetY);
        bar.style.left = `${Math.round(clamped.left)}px`;
        bar.style.top = `${Math.round(clamped.top)}px`;
        bar.style.right = "auto";
        bar.style.bottom = "auto";
      };

      const onUp = () => {
        if (!isDraggingBar) return;
        isDraggingBar = false;
        bar.classList.remove("is-dragging");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        const finalRect = bar.getBoundingClientRect();
        const clamped = clampBarPosition(bar, finalRect.left, finalRect.top);
        saveBarPosition(Math.round(clamped.left), Math.round(clamped.top));
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });

    handle.addEventListener("dblclick", (e) => {
      e.preventDefault();
      e.stopPropagation();
      resetBarPosition(true);
    });
  }

  window.addEventListener("resize", () => {
    const bar = document.getElementById("rawshuffle-bar");
    if (bar && loadSavedBarPosition()) {
      applySavedBarPosition(bar);
    }
  });

  async function hideSpotifyBar() {
    settings.spotifyBarHidden = true;
    await api.runtime.sendMessage({
      type: "UPDATE_SETTINGS",
      patch: { spotifyBarHidden: true }
    });
    renderUI();
    showToast("RawShuffle bar hidden — reopen anytime from the RawShuffle popup");
  }

  async function openPlaylistSearch() {
    const col = currentCollection || parseCollectionFromUrl();
    if (!col) {
      showToast("Open a Spotify playlist, Liked Songs, or album to search.");
      return;
    }
    if (!playlistTracks.length) {
      await indexFullCollection(col, true);
    }
    if (!playlistTracks.length || !window.RawShuffleSearch) {
      showToast("Playlist songs are still loading…");
      return;
    }

    const label =
      col.kind === "liked"
        ? "Liked Songs"
        : col.kind === "album"
        ? "Spotify Album"
        : "Spotify Playlist";

    window.RawShuffleSearch.open({
      platform: label,
      tracks: playlistTracks,
      currentIndex: getCurrentTrackIndex(),
      onSelect: async (targetIdx) => {
        const chosen = playlistTracks[targetIdx];
        if (!chosen) return;
        syncManualTrackToHistory();
        const curIdx = getCurrentTrackIndex();
        if (curIdx >= 0 && historyStack.length === 0) {
          recordTrackInHistory(curIdx, false);
        }

        const ok = await jumpToTrack(chosen, targetIdx);
        if (ok) {
          recordTrackInHistory(targetIdx, false);
          showToast(`🔍 #${formatNumber(targetIdx + 1)} / ${formatNumber(playlistTracks.length)} · ${chosen.title}`);
        }
      }
    });
  }

  function syncSpotifyNativeNowPlaying() {
    try {
      const androidBridge = window.RawShuffleAndroid;
      if (!androidBridge || typeof androidBridge.updateNowPlaying !== "function") return;
      const np = getNowPlayingInfo();
      const curIdx = getCurrentTrackIndex();
      const track = curIdx >= 0 ? playlistTracks[curIdx] : null;
      const title = track?.title || np.title || "Spotify";
      const artist = track?.artist || np.artist || "Spotify";
      const ppBtn = document.querySelector('button[data-testid="control-button-playpause"]');
      const playing = Boolean(ppBtn && (ppBtn.getAttribute("aria-label") || "").toLowerCase().includes("pause"));
      androidBridge.updateNowPlaying(
        title,
        artist,
        playing,
        Number(np.durationSec) || 0,
        Number(np.positionSec) || 0,
        curIdx >= 0 ? curIdx + 1 : 0,
        playlistTracks.length
      );
    } catch (_) {}
  }

  function openStandaloneSpotifySettings() {
    const existing = document.getElementById("rawshuffle-settings-backdrop");
    if (existing) {
      existing.remove();
      return;
    }
    const backdrop = document.createElement("div");
    backdrop.id = "rawshuffle-settings-backdrop";
    if ((window.__rawshuffleInLiveContainer || window.__rawshuffleInAndroidApp) && window.innerWidth >= 700) {
      backdrop.className = "rawshuffle-app-zoom";
    }
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.remove();
    });

    const modal = document.createElement("div");
    modal.id = "rawshuffle-settings-modal";

    const header = document.createElement("div");
    header.className = "rs-search-header";
    const title = document.createElement("div");
    title.style.cssText = "flex:1;font-weight:700;font-size:15px;color:#34d399;";
    title.textContent = "RawShuffle Settings (Spotify)";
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
        desc: "Use true unbiased CSPRNG shuffling across 100% of your Spotify playlist."
      },
      {
        key: "autoDisableYtShuffle",
        title: "Auto-Disable Smart Shuffle",
        desc: "Automatically turns off Spotify's built-in Shuffle & Smart Shuffle."
      },
      {
        key: "reduceRepeats",
        title: "Reduce Session Repeats",
        desc: "Makes tracks you already heard this session much less likely to repeat."
      },
      {
        key: "lavaRandEnabled",
        title: "Lava Lamp Randomness",
        desc: "XOR-mixes extra Cloudflare LavaRand entropy with device CSPRNG."
      },
      {
        key: "spotifyBarHidden",
        title: "Hide Floating Bar",
        desc: "Hide the floating Spotify bar (you can still use toolbar Search/Settings)."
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
          killSpotifyNativeShuffle();
          const col = parseCollectionFromUrl();
          if (col && !playlistTracks.length) indexFullCollection(col, true);
        }
        renderUI();
      });

      row.appendChild(txt);
      row.appendChild(cb);
      body.appendChild(row);
    });

    const actions = document.createElement("div");
    actions.className = "rs-settings-actions";

    const btnReload = document.createElement("button");
    btnReload.type = "button";
    btnReload.className = "rs-action-btn";
    btnReload.textContent = "↻ Re-Index";
    btnReload.addEventListener("click", () => {
      const col = parseCollectionFromUrl();
      backdrop.remove();
      if (col) {
        completedFullScanKey = null;
        indexFullCollection(col, true, true);
      } else {
        window.location.reload();
      }
    });

    const btnResetPos = document.createElement("button");
    btnResetPos.type = "button";
    btnResetPos.className = "rs-action-btn";
    btnResetPos.textContent = "Reset Bar";
    btnResetPos.addEventListener("click", () => {
      backdrop.remove();
      settings.spotifyBarHidden = false;
      api.runtime.sendMessage({ type: "UPDATE_SETTINGS", patch: { spotifyBarHidden: false } }).catch(() => {});
      resetBarPosition(true);
    });

    actions.appendChild(btnReload);
    actions.appendChild(btnResetPos);
    body.appendChild(actions);

    const footer = document.createElement("div");
    footer.className = "rs-search-footer";
    footer.textContent = `RawShuffle v1.4.2 · Spotify Web · ${formatNumber(playlistTracks.length)} tracks loaded`;

    if (window.__rawshuffleInLiveContainer && !window.__rawshuffleInAndroidApp) {
      const note = document.createElement("div");
      note.className = "rs-ios-sp-note";
      note.textContent = "iOS Note: Apple WebKit blocks Widevine DRM for in-browser Spotify audio. Use the Connect button inside Spotify Web to play on your PC, speakers, or Spotify app — or install RawShuffleSpotify.dylib for direct native Spotify playback.";
      body.appendChild(note);
    }
    modal.appendChild(body);
    modal.appendChild(footer);
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
  }

  function renderUI() {
    const col = parseCollectionFromUrl();
    window.postMessage(
      {
        type: "RAWSHUFFLE_SP_MEDIA_SESSION_STATE",
        active: Boolean(settings.enabled && settings.spotifyEnabled && col)
      },
      "*"
    );
    let bar = document.getElementById("rawshuffle-bar");

    if (!settings.spotifyEnabled || !col) {
      if (bar) bar.remove();
      api.runtime.sendMessage({ type: "SET_TAB_BADGE", active: false }).catch(() => {});
      return;
    }

    api.runtime.sendMessage({ type: "SET_TAB_BADGE", active: Boolean(settings.enabled) }).catch(() => {});

    if (settings.spotifyBarHidden) {
      if (bar) bar.remove();
      return;
    }

    if (isDraggingBar) return;

    if (!bar) {
      bar = document.createElement("div");
      bar.id = "rawshuffle-bar";
    }

    if (bar.parentElement !== document.body) {
      document.body.appendChild(bar);
    }

    const total = playlistTracks.length;
    const curIdx = getCurrentTrackIndex();
    const posText =
      curIdx >= 0 && total > 0
        ? `#${formatNumber(curIdx + 1)} / ${formatNumber(total)}`
        : total > 0
        ? `${formatNumber(total)} songs`
        : "Loading playlist…";

    const isInMobileApp = Boolean(window.__rawshuffleInLiveContainer || window.__rawshuffleInAndroidApp);
    const compactSp = window.innerWidth <= 640 || isInMobileApp;
    const needsAppZoom = isInMobileApp && window.innerWidth >= 700;
    bar.className = `rawshuffle-floating rawshuffle-spotify-floating ${compactSp && !needsAppZoom ? "rawshuffle-mobile " : ""}${needsAppZoom ? "rawshuffle-spotify-app-zoom " : ""}${settings.enabled ? "is-active" : "is-inactive"}`;

    let statusLabel = "";
    if (isIndexing) {
      statusLabel = indexingProgress
        ? `Loading Spotify playlist (${formatNumber(indexingProgress)}${expectedTotalCount > indexingProgress ? ` / ${formatNumber(expectedTotalCount)}` : ""} songs)…`
        : "Loading Spotify playlist…";
    } else if (needsRefreshHint) {
      statusLabel = "RawShuffle · Refresh tab once to connect";
    } else if (indexError) {
      statusLabel = `RawShuffle · ${indexError}`;
    } else if (settings.enabled) {
      statusLabel = compactSp ? posText : `RawShuffle Active · ${posText}`;
    } else {
      statusLabel = `RawShuffle Off · ${total > 0 ? `${formatNumber(total)} songs ready` : "Click to turn on"}`;
    }

    bar.textContent = "";

    const dragHandle = document.createElement("span");
    dragHandle.className = "rs-drag-handle";
    dragHandle.title = "Drag to move bar · Double-click to reset position";
    dragHandle.setAttribute("aria-label", "Drag to move RawShuffle bar");
    dragHandle.textContent = "⋮⋮";
    bar.appendChild(dragHandle);
    attachBarDrag(dragHandle, bar);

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

      const spNativePP = document.querySelector('button[data-testid="control-button-playpause"]');
      const spPlaying = Boolean(
        spNativePP && (spNativePP.getAttribute("aria-label") || "").toLowerCase().includes("pause")
      );
      const playPauseBtn = document.createElement("button");
      playPauseBtn.className = "rs-icon-btn rs-playpause";
      playPauseBtn.title = spPlaying ? "Pause" : "Play";
      playPauseBtn.textContent = spPlaying ? "⏸" : "▶";

      const nextBtn = document.createElement("button");
      nextBtn.className = "rs-icon-btn rs-next";
      nextBtn.title = "Next Random Song";
      nextBtn.textContent = "⏭";

      controlsDiv.appendChild(prevBtn);
      controlsDiv.appendChild(playPauseBtn);
      controlsDiv.appendChild(nextBtn);
    }

    const refreshBtn = document.createElement("button");
    refreshBtn.className = "rs-icon-btn rs-refresh";
    refreshBtn.title = needsRefreshHint ? "Reload Spotify tab to connect" : "Reload Full Playlist";
    refreshBtn.textContent = "↻";
    controlsDiv.appendChild(refreshBtn);

    const spSettingsBtn = document.createElement("button");
    spSettingsBtn.className = "rs-icon-btn rs-settings";
    spSettingsBtn.title = "RawShuffle Settings";
    spSettingsBtn.textContent = "⚙";
    controlsDiv.appendChild(spSettingsBtn);

    const hideBtn = document.createElement("button");
    hideBtn.className = "rs-icon-btn rs-hide";
    hideBtn.title = "Hide bar (reopen anytime from RawShuffle popup)";
    hideBtn.textContent = "—";
    controlsDiv.appendChild(hideBtn);

    bar.appendChild(controlsDiv);
    applySavedBarPosition(bar);

    toggleBtn.addEventListener("click", (e) => {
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
    bar.querySelector(".rs-playpause")?.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePlayPause();
    });
    syncSpotifyPlayPauseIcon();
    bar.querySelector(".rs-next")?.addEventListener("click", (e) => {
      e.stopPropagation();
      playNextRandomTrack();
    });
    refreshBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (needsRefreshHint) {
        window.location.reload();
      } else {
        completedFullScanKey = null;
        indexFullCollection(col, true, true);
      }
    });
    spSettingsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openStandaloneSpotifySettings();
    });
    hideBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      hideSpotifyBar();
    });
  }

  document.addEventListener(
    "click",
    (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;

      const clickedRow = target.closest('[data-testid="tracklist-row"]');
      if (clickedRow) {
        lastUserRowClickAt = Date.now();
        const isPlayTrigger = Boolean(
          target.closest('button[aria-label^="Play "]') ||
          target.closest('button[data-testid="play-button"]') ||
          target.closest('[aria-colindex="1"] button')
        );
        if (isPlayTrigger) {
          const clickedTrackId = extractTrackIdFromRow(clickedRow);
          expectedTrackId = clickedTrackId;
          pendingExpectedUntil = 0;
          prevTrackIdxBeforeJump = -1;
          if (clickedTrackId && playlistTracks.length > 0) {
            const idx = playlistTracks.findIndex((t) => t.trackId === clickedTrackId);
            if (idx >= 0) {
              recordTrackInHistory(idx, true);
              renderUI();
            }
          }
        } else {
          // Even a regular click may be part of a double-click; clear stale jump guard
          pendingExpectedUntil = 0;
          prevTrackIdxBeforeJump = -1;
        }
        return;
      }

      if (!settings.enabled || !settings.spotifyEnabled || !currentCollection) return;

      const skipFwd = target.closest('button[data-testid="control-button-skip-forward"]');
      if (skipFwd) {
        e.preventDefault();
        e.stopImmediatePropagation();
        playNextRandomTrack();
        return;
      }

      const skipBack = target.closest('button[data-testid="control-button-skip-back"]');
      if (skipBack) {
        syncManualTrackToHistory();
        if (historyPointer > 0) {
          e.preventDefault();
          e.stopImmediatePropagation();
          playPrevShuffledTrack();
        }
      }
    },
    true
  );

  document.addEventListener(
    "dblclick",
    (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const row = target.closest('[data-testid="tracklist-row"]');
      if (!row) return;
      lastUserRowClickAt = Date.now();
      const clickedTrackId = extractTrackIdFromRow(row);
      if (clickedTrackId) {
        expectedTrackId = clickedTrackId;
        pendingExpectedUntil = 0;
        prevTrackIdxBeforeJump = -1;
        const idx = playlistTracks.findIndex((t) => t.trackId === clickedTrackId);
        if (idx >= 0) {
          recordTrackInHistory(idx, true);
          renderUI();
        }
      }
    },
    true
  );

  function tickPlaybackMonitor() {
    if (!settings.spotifyEnabled || !currentCollection) return;

    const np = getNowPlayingInfo();
    const curTrackId = np.trackId;

    if (settings.enabled) {
      killSpotifyNativeShuffle();

      if (
        np.isPlaying &&
        !isNavigating &&
        Date.now() - lastJumpAt > 3500 &&
        np.durationSec >= 5 &&
        np.positionSec >= np.durationSec - 1.4
      ) {
        playNextRandomTrack();
      }

      if (
        curTrackId &&
        lastObservedTrackId &&
        curTrackId !== lastObservedTrackId &&
        !isNavigating &&
        Date.now() - lastJumpAt > 3000 &&
        Date.now() - lastUserRowClickAt > 4000 &&
        lastObservedDurationSec >= 5 &&
        lastObservedProgressSec >= lastObservedDurationSec - 8
      ) {
        playNextRandomTrack();
      }
    }

    if (completedFullScanKey !== currentCollection.key) {
      const domExpected = getHeaderExpectedSongCount();
      if (domExpected > expectedTotalCount) expectedTotalCount = domExpected;
    }
    if (!isIndexing && completedFullScanKey !== currentCollection.key && expectedTotalCount > 0 && playlistTracks.length < expectedTotalCount) {
      const visibleDom = extractDomTracks();
      if (visibleDom.length > 0) {
        const merged = mergeTracksPreserveOrder(playlistTracks, visibleDom);
        if (merged.length > playlistTracks.length) {
          playlistTracks = merged;
          renderUI();
        }
      }
    }

    const liveIdx = getLiveNowPlayingTrackIndex(np);
    const liveKey =
      liveIdx >= 0
        ? playlistTracks[liveIdx].trackId
        : curTrackId || (np.title ? `${np.title}|${np.artist || ""}` : null);

    const historyUpdated = syncManualTrackToHistory(np);

    if ((curTrackId && curTrackId !== lastObservedTrackId) || (liveKey && liveKey !== lastObservedTrackKey) || historyUpdated) {
      if (curTrackId) lastObservedTrackId = curTrackId;
      if (liveKey) lastObservedTrackKey = liveKey;
      renderUI();
    }
    lastObservedProgressSec = np.positionSec;
    lastObservedDurationSec = np.durationSec;
  }

  let lastUrl = window.location.href;
  async function handleUrlChange() {
    const col = parseCollectionFromUrl();
    if (!col) {
      currentCollection = null;
      playlistTracks = [];
      expectedTotalCount = 0;
      completedFullScanKey = null;
      renderUI();
      return;
    }

    if (currentCollection?.key !== col.key) {
      playlistTracks = [];
      expectedTotalCount = 0;
      historyStack = [];
      historyPointer = -1;
      playCounts = {};
      expectedTrackId = null;
      pendingExpectedUntil = 0;
      prevTrackIdxBeforeJump = -1;
      lastObservedTrackKey = null;
      shuffleNoticeShownForKey = null;
      // Wait briefly on first load so Spotify's own fetchPlaylist request runs & populates the bridge
      await new Promise((r) => setTimeout(r, 700));
      await indexFullCollection(col, false, false);
      if (settings.enabled) {
        killSpotifyNativeShuffle();
      }
      const colKeySnapshot = col.key;
      setTimeout(() => {
        if (
          parseCollectionFromUrl()?.key !== colKeySnapshot ||
          isIndexing ||
          completedFullScanKey === colKeySnapshot
        ) {
          return;
        }
        const target = Math.max(expectedTotalCount, getHeaderExpectedSongCount());
        if (target > 0 && playlistTracks.length < target * 0.9) {
          indexFullCollection(col, true, true);
        }
      }, 1800);
    }
    renderUI();
  }

  const lastSpCmdAt = new Map();
  function runSpotifyControlCommand(command) {
    const now = Date.now();
    if (command === "prev-track" || command === "toggle-pause" || command === "next-track" || command === "toggle-shuffle") {
      const prev = lastSpCmdAt.get(command) || 0;
      if (now - prev < 260) return;
      lastSpCmdAt.set(command, now);
    }
    switch (command) {
      case "prev-track":
        playPrevShuffledTrack();
        break;
      case "toggle-pause":
        togglePlayPause();
        break;
      case "next-track":
        if (settings.enabled && currentCollection) {
          playNextRandomTrack();
        } else {
          document.querySelector('button[data-testid="control-button-skip-forward"]')?.click();
        }
        break;
      case "toggle-shuffle":
        toggleRawShuffle();
        break;
      case "open-search":
        openPlaylistSearch();
        break;
      case "reset-bar-position":
        resetBarPosition(true);
        break;
    }
  }

  function syncSpotifyCustomHotkeys() {
    if (!window.RawShuffleHotkeys) return;
    if (!customHotkeyListener) {
      customHotkeyListener = window.RawShuffleHotkeys.attachPageListener({
        onTrigger: (action) => runSpotifyControlCommand(action)
      });
    }
    const map = settings.customHotkeys || settings.companionHotkeys || null;
    customHotkeyListener.update(map, {
      companionConnected: Boolean(settings.companionEnabled && companionConnected),
      enabled: Boolean(settings.spotifyEnabled)
    });
  }

  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "SETTINGS_CHANGED") {
      settings = { ...settings, ...msg.settings };
      if (typeof msg.companionConnected === "boolean") {
        companionConnected = msg.companionConnected;
      }
      syncSpotifyCustomHotkeys();
      if (settings.enabled && settings.spotifyEnabled) {
        killSpotifyNativeShuffle();
        const col = parseCollectionFromUrl();
        if (col && !playlistTracks.length) indexFullCollection(col, false);
      }
      renderUI();
      sendResponse({ ok: true });
      return;
    }

    if (msg?.type === "RAWSHUFFLE_COMMAND") {
      runSpotifyControlCommand(msg.command);
      sendResponse({ ok: true });
      return;
    }

    if (msg?.type === "GET_PAGE_STATUS") {
      const col = parseCollectionFromUrl();
      const curIdx = getCurrentTrackIndex();
      const np = getNowPlayingInfo();
      sendResponse({
        ready: true,
        platform: "spotify",
        playlistId: col ? col.id : null,
        collectionKind: col ? col.kind : null,
        enabled: settings.enabled,
        isIndexing,
        needsRefreshHint,
        totalTracks: playlistTracks.length,
        currentIndex: curIdx >= 0 ? curIdx + 1 : null,
        currentTitle:
          curIdx >= 0
            ? playlistTracks[curIdx]?.title
            : np.title || null,
        uniquePlayedCount: Object.keys(playCounts).length,
        lastEntropySource,
        ytShuffleBlockedCount: nativeShuffleBlockedCount
      });
    }
  });

  async function init() {
    try {
      const res = await api.runtime.sendMessage({ type: "GET_SETTINGS" });
      if (res?.settings) {
        settings = { ...settings, ...res.settings };
      }
      if (typeof res?.companionConnected === "boolean") {
        companionConnected = res.companionConnected;
      }
    } catch (_) {}
    syncSpotifyCustomHotkeys();

    window.postMessage({ type: "RAWSHUFFLE_SP_PING" }, "*");
    await handleUrlChange();

    setInterval(() => {
      if (window.location.href !== lastUrl) {
        lastUrl = window.location.href;
        handleUrlChange();
      }
      tickPlaybackMonitor();
      syncSpotifyPlayPauseIcon();
      syncSpotifyNativeNowPlaying();
    }, 500);
  }

  window.__rawshuffleMobileControl = {
    openSearch: () => openPlaylistSearch(),
    openSettings: () => openStandaloneSpotifySettings(),
    toggle: () => toggleRawShuffle(),
    next: () => playNextRandomTrack(),
    prev: () => playPrevShuffledTrack(),
    togglePlayPause: () => togglePlayPause(),
    play: () => {
      const btn = document.querySelector('button[data-testid="control-button-playpause"]');
      if (btn && !(btn.getAttribute("aria-label") || "").toLowerCase().includes("pause")) {
        btn.click();
      }
    },
    pause: () => {
      const btn = document.querySelector('button[data-testid="control-button-playpause"]');
      if (btn && (btn.getAttribute("aria-label") || "").toLowerCase().includes("pause")) {
        btn.click();
      }
    },
    togglePiP: () => { showToast("Miniplayer PiP is for YouTube & YT Music video tracks."); return false; },
    enterPiPIfPlaying: () => {},
    resumeIfSystemPaused: () => {},
    isPlaying: () => {
      const btn = document.querySelector('button[data-testid="control-button-playpause"]');
      return Boolean(btn && (btn.getAttribute("aria-label") || "").toLowerCase().includes("pause"));
    },
    hasActiveVideo: () => false,
    setPiPChromeHidden: (hidden) => {
      const bar = document.getElementById("rawshuffle-bar");
      if (bar) bar.style.display = hidden ? "none" : "";
    },
    prepareVideoForAndroidPiP: () => false,
    resetBarPosition: () => {
      settings.spotifyBarHidden = false;
      api.runtime.sendMessage({ type: "UPDATE_SETTINGS", patch: { spotifyBarHidden: false } }).catch(() => {});
      resetBarPosition(true);
    }
  };

  init();
})();

  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootSp, { once: true });
  } else {
    bootSp();
  }
})();
}
