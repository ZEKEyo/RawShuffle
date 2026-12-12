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
