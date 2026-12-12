/**
 * RawShuffle Page Bridge (runs in YouTube / YT Music MAIN world at document_start)
 * 1. Triggers native in-page SPA navigation (ytd-app & ytmusic-app) with zero reload.
 * 2. Suppresses YouTube Music's "Leave site?" beforeunload prompt during intentional RawShuffle skips.
 * 3. Reports the live HTML5 player's current videoId (essential for YouTube Music where the URL stays /playlist?list=...).
 * 4. Wraps MediaSession.prototype.setActionHandler so PiP, lock-screen, and media keys follow RawShuffle.
 * 5. Reads live window.ytcfg.data_ for authenticated private playlists, Liked Videos, and YouTube Music.
 */
(() => {
  if (window.__rawshuffleBridgeReady) return;
  window.__rawshuffleBridgeReady = true;

  let rawshuffleActive = false;
  let suppressBeforeUnloadUntil = 0;
  let navAttemptToken = 0;
  let lastReportedVideoId = null;

  const INTERCEPTED_ACTIONS = new Set(["nexttrack", "previoustrack"]);
  const nativeHandlers = { nexttrack: null, previoustrack: null };

  // Capture-phase beforeunload guard registered at document_start (runs before YouTube Music's own listeners)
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
      if (mp && typeof mp.getVideoData === "function") return mp;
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

  function getLivePlayerVideoId() {
    try {
      const p = getLivePlayer();
      const vd = p && typeof p.getVideoData === "function" ? p.getVideoData() : null;
      if (vd && typeof vd.video_id === "string" && vd.video_id.length === 11) {
        return vd.video_id;
      }
      if (p && typeof p.getVideoUrl === "function") {
        const u = new URL(p.getVideoUrl());
        const v = u.searchParams.get("v");
        if (v && v.length === 11) return v;
      }
    } catch (_) {}
    return null;
  }

  function reportPlayerState(force = false) {
    const vid = getLivePlayerVideoId();
    if (!force && vid === lastReportedVideoId) return;
    lastReportedVideoId = vid;
    try {
      window.postMessage(
        {
          type: "RAWSHUFFLE_PLAYER_STATE",
          videoId: vid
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
              'ytmusic-player-bar button[aria-label="Next"]',
              'button[aria-label="Next video"]',
              '.player-controls-middle button[aria-label*="Next" i]'
            ]
          : [
              ".ytp-prev-button",
              "ytmusic-player-bar .previous-button",
              'ytmusic-player-bar button[aria-label="Previous"]',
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

  function notifyNavDone(videoId) {
    reportPlayerState(true);
    try {
      window.postMessage({ type: "RAWSHUFFLE_SPA_NAV_DONE", videoId }, window.location.origin);
    } catch (_) {}
  }

  function performNavigation({ videoId, playlistId, index }) {
    const myToken = ++navAttemptToken;
    const url = `/watch?v=${encodeURIComponent(videoId)}&list=${encodeURIComponent(playlistId)}&index=${index}`;
    const fullUrl = `${window.location.origin}${url}`;
    const beforeHref = window.location.href;
    const isMusic = window.location.hostname === "music.youtube.com";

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

    const ytdApp = document.querySelector("ytd-app");
    const ytmApp = document.querySelector("ytmusic-app");
    const appEl = ytdApp || ytmApp;

    if (!appEl) {
      // Mobile YouTube (m.youtube.com) or fallback environment
      safeLocationNavigate(fullUrl);
      return;
    }

    // Tier 1: Native Polymer yt-navigate event (zero reload, updates title/art/lyrics)
    try {
      if (isMusic && typeof appEl.fire === "function") {
        appEl.fire("yt-navigate", { endpoint });
      } else {
        appEl.dispatchEvent(
          new CustomEvent("yt-navigate", {
            bubbles: true,
            composed: true,
            detail: { endpoint }
          })
        );
      }
    } catch (_) {}

    // Verify whether Tier 1 succeeded (either URL updated OR live HTML5 player switched to target videoId)
    setTimeout(() => {
      if (myToken !== navAttemptToken) return;
      const curVid = getLivePlayerVideoId();
      if (curVid === videoId || (!isMusic && window.location.href !== beforeHref)) {
        notifyNavDone(videoId);
        return;
      }

      // Tier 2 (YouTube Music): Try direct ytmusic-app.navigate or #movie_player.loadVideoById (still zero reload!)
      if (isMusic) {
        try {
          if (typeof ytmApp?.navigate === "function") {
            ytmApp.navigate(endpoint);
          }
        } catch (_) {}

        setTimeout(() => {
          if (myToken !== navAttemptToken) return;
          if (getLivePlayerVideoId() === videoId) {
            notifyNavDone(videoId);
            return;
          }
          const player = getLivePlayer();
          if (player && typeof player.loadVideoById === "function") {
            try {
              player.loadVideoById({ videoId });
            } catch (_) {
              try {
                player.loadVideoById(videoId);
              } catch (_) {}
            }
            setTimeout(() => {
              if (myToken !== navAttemptToken) return;
              if (getLivePlayerVideoId() === videoId) {
                notifyNavDone(videoId);
              } else {
                safeLocationNavigate(fullUrl);
              }
            }, 650);
            return;
          }
          safeLocationNavigate(fullUrl);
        }, 550);
        return;
      }

      // Tier 3 (Desktop YouTube fallback): Guarded full navigation with beforeunload suppressed
      if (window.location.href === beforeHref) {
        safeLocationNavigate(fullUrl);
      } else {
        notifyNavDone(videoId);
      }
    }, 750);
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data.type !== "string") return;

    if (data.type === "RAWSHUFFLE_MEDIA_SESSION_STATE") {
      applyMediaSessionState(data.active);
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
