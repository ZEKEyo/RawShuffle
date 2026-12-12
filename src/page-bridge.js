/**
 * RawShuffle Page Bridge (runs in YouTube / YT Music MAIN world at document_start)
 * 1. Triggers full native SPA navigation (ytd-app, ytm-app, ytmusic-app) so video, audio,
 *    title, comments, lyrics, and playlist state ALWAYS stay in sync (zero reload on m.youtube.com
 *    so iOS Safari keeps autoplay & audio unlocked!).
 * 2. Hooks MediaSession.prototype.setActionHandler AND player.nextVideo/previousVideo so
 *    native YT Music controls, PiP, CarPlay/Bluetooth steering-wheel buttons, and media keys
 *    always route through RawShuffle.
 * 3. Suppresses YouTube Music's "Leave site?" beforeunload prompt during intentional skips.
 * 4. Reports live HTML5 player videoId for YouTube Music & Mobile YouTube.
 * 5. Reads live window.ytcfg.data_ for authenticated private playlists, Liked Videos, and YouTube Music.
 */
(() => {
  if (window.__rawshuffleBridgeReady) return;
  window.__rawshuffleBridgeReady = true;

  let rawshuffleActive = false;
  let suppressBeforeUnloadUntil = 0;
  let navAttemptToken = 0;
  let lastReportedVideoId = null;
  let lastInterceptedPlayerSkipAt = 0;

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

  function getDisplayedTrackTitle() {
    try {
      if (window.location.hostname === "music.youtube.com") {
        return document.querySelector("ytmusic-player-bar yt-formatted-string.title")?.textContent?.trim() || "";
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
    forceUnmutePlayer();
    try {
      const p = getLivePlayer();
      if (p && typeof p.playVideo === "function") {
        p.playVideo();
      }
    } catch (_) {}
    try {
      const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
      if (video && video.paused) {
        video.play().catch(() => {});
      }
    } catch (_) {}
  }

  function reportPlayerState(force = false) {
    hookLivePlayerMethods();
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

  // Periodically re-assert MediaSession & player hooks on YT Music (keeps CarPlay/steering wheel controls locked to RawShuffle)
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

  function notifyNavDone(videoId) {
    forcePlayUnmuted();
    setTimeout(forcePlayUnmuted, 250);
    setTimeout(forcePlayUnmuted, 750);
    reportPlayerState(true);
    try {
      window.postMessage({ type: "RAWSHUFFLE_SPA_NAV_DONE", videoId }, window.location.origin);
    } catch (_) {}
  }

  function dispatchPolymerNavigate(appEl, endpoint, isMusic) {
    try {
      if (isMusic && typeof appEl.navigate === "function") {
        appEl.navigate(endpoint);
        return true;
      }
    } catch (_) {}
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
    } catch (_) {
      return false;
    }
  }

  function triggerMobileInPageLink(url, videoId) {
    try {
      // 1. Prefer an existing playlist item anchor already wired to m.youtube.com's SPA router
      const existing = document.querySelector(`a[href*="/watch?v=${CSS.escape(videoId)}"]`);
      if (existing) {
        existing.click();
        return true;
      }
    } catch (_) {}

    try {
      // 2. Create a clean relative anchor inside ytm-app (or body) so m.youtube.com's delegated router intercepts it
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

  function performNavigation({ videoId, playlistId, index }) {
    const myToken = ++navAttemptToken;
    const url = `/watch?v=${encodeURIComponent(videoId)}&list=${encodeURIComponent(playlistId)}&index=${index}`;
    const fullUrl = `${window.location.origin}${url}`;
    const beforeHref = window.location.href;
    const beforeTitle = getDisplayedTrackTitle();
    const isMusic = window.location.hostname === "music.youtube.com";
    const isMobile = window.location.hostname === "m.youtube.com";

    // Unmute immediately inside the user's tap gesture
    forceUnmutePlayer();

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

    // -----------------------------------------------------------------------
    // Mobile YouTube (m.youtube.com):
    // Try ytm-app SPA event first; if URL does NOT change within 140ms (ytm-app often
    // ignores CustomEvent yt-navigate), trigger an in-page <a> click so m.youtube.com's
    // delegated SPA router navigates cleanly WITHOUT reloading the page (keeps iOS Safari autoplay unlocked!).
    // -----------------------------------------------------------------------
    if (isMobile) {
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

    const ytdApp = document.querySelector("ytd-app");
    const ytmApp = document.querySelector("ytmusic-app");
    const appEl = ytdApp || ytmApp;

    if (!appEl) {
      safeLocationNavigate(fullUrl);
      return;
    }

    // -----------------------------------------------------------------------
    // YouTube Music (music.youtube.com):
    // -----------------------------------------------------------------------
    if (isMusic) {
      dispatchPolymerNavigate(ytmApp, endpoint, true);

      const checkYtmComplete = (attempt) => {
        if (myToken !== navAttemptToken) return;
        const curVid = getLivePlayerVideoId();
        const curTitle = getDisplayedTrackTitle();
        const titleUpdated = !beforeTitle || (curTitle && curTitle !== beforeTitle);

        if (curVid === videoId && titleUpdated) {
          notifyNavDone(videoId);
          return;
        }

        if (attempt === 1) {
          try {
            ytmApp.dispatchEvent(
              new CustomEvent("yt-navigate", {
                bubbles: true,
                composed: true,
                detail: { endpoint }
              })
            );
          } catch (_) {}
          setTimeout(() => checkYtmComplete(2), 1100);
          return;
        }

        if (curVid !== videoId || !titleUpdated) {
          safeLocationNavigate(fullUrl);
        } else {
          notifyNavDone(videoId);
        }
      };

      setTimeout(() => checkYtmComplete(1), 1150);
      return;
    }

    // -----------------------------------------------------------------------
    // Desktop YouTube (www.youtube.com):
    // -----------------------------------------------------------------------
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
