/**
 * RawShuffle Page Bridge (runs in YouTube / YT Music MAIN world at document_start)
 * 1. Triggers clean native SPA navigation (ytd-app, ytm-app, ytmusic-app) so video, audio,
 *    title, thumbnail, comments, lyrics, and playlist state stay in sync.
 * 2. Fixes YouTube Music Lyrics-tab & vanilla-player desync by removing hasPersistentPlaylistPanel,
 *    cycling away from stale Lyrics/Related tabs during yt-navigate, and recovering cleanly if
 *    ytmusic-player-bar stays stuck on an old song title.
 * 3. Exposes synchronous window.__rawshuffleDirectNavigate for Userscript / iOS / Android builds so
 *    Safari keeps user-gesture autoplay unlocked.
 * 4. Hooks MediaSession.prototype.setActionHandler AND player.nextVideo/previousVideo so
 *    native YT Music controls, PiP, CarPlay/Bluetooth steering-wheel buttons, and media keys
 *    always route through RawShuffle.
 * 5. Recovers cleanly from Safari Back/Forward (popstate) & bfcache (pageshow) on YouTube Music.
 * 6. Suppresses YouTube Music's "Leave site?" beforeunload prompt during intentional skips.
 */
(() => {
  if (window.__rawshuffleBridgeReady) return;
  window.__rawshuffleBridgeReady = true;

  let rawshuffleActive = false;
  let suppressBeforeUnloadUntil = 0;
  let navAttemptToken = 0;
  let lastReportedVideoId = null;
  let lastInterceptedPlayerSkipAt = 0;
  let ytmCoalesceTimer = null;
  let lastYtmDispatchAt = 0;
  let popstateRecoveryTimer = null;
  let userTouchedYtmTabAt = 0;
  let lastDesyncResyncAt = 0;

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

  function getDisplayedTrackTitle() {
    try {
      if (window.location.hostname === "music.youtube.com") {
        const selectors = [
          "ytmusic-player-bar yt-formatted-string.title",
          "ytmusic-player-bar .content-info-wrapper .title",
          "ytmusic-player-bar .title",
          "ytmusic-player-page .song-title",
          "ytmusic-player-page .title.ytmusic-player-page"
        ];
        for (const sel of selectors) {
          const t = document.querySelector(sel)?.textContent?.trim();
          if (t) return t;
        }
        return "";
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
    // Never fight a player that is genuinely playing (1), or actively buffering (3) when not stalled-paused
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
    const tokenAtDone = navAttemptToken;
    const safeWake = () => {
      if (tokenAtDone !== navAttemptToken || window.__rsUserPaused) return;
      forcePlayUnmuted();
    };
    safeWake();
    setTimeout(safeWake, 250);
    setTimeout(safeWake, 650);
    setTimeout(safeWake, 1200);
    setTimeout(safeWake, 1900);
    reportPlayerState(true);
    try {
      window.postMessage({ type: "RAWSHUFFLE_SPA_NAV_DONE", videoId }, window.location.origin);
    } catch (_) {}
  }

  // Clean watchEndpoint WITHOUT hasPersistentPlaylistPanel: true so YouTube Music
  // always rebuilds player-bar title, artwork/video surface, and Lyrics tab fresh!
  function buildWatchEndpoint(videoId, playlistId, index) {
    const url = `/watch?v=${encodeURIComponent(videoId)}&list=${encodeURIComponent(playlistId)}&index=${index}`;
    const watchEndpoint = {
      videoId,
      playlistId,
      index: Math.max(0, (index || 1) - 1)
    };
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

  function executeYtmNavigation(ytmApp, { videoId, playlistId, index, title: expectedTitle }, myToken) {
    const { url, endpoint } = buildWatchEndpoint(videoId, playlistId, index);
    const fullUrl = `${window.location.origin}${url}`;
    const beforeTitle = getDisplayedTrackTitle();
    const beforeNorm = normalizeTitle(beforeTitle);
    const expectedNorm = normalizeTitle(expectedTitle);
    const navStartedAt = Date.now();
    lastYtmDispatchAt = navStartedAt;

    // 1. If the user is currently on the Lyrics (1) or Related (2) tab inside ytmusic-player-page,
    //    exit to UP NEXT (0) synchronously BEFORE yt-navigate so Polymer tears down stale Lyrics
    //    and cleanly binds the new track's title, artwork/video, and fresh Lyrics browseEndpoint!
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

    // 3. Dispatch clean yt-navigate (NO hasPersistentPlaylistPanel: true)
    dispatchPolymerNavigate(ytmApp, endpoint, false);

    const restoreLyricsTabIfAppropriate = () => {
      if (savedTabIdx <= 0) return;
      // Do NOT pull the user back to Lyrics if they manually tapped a tab/player while loading
      if (userTouchedYtmTabAt > navStartedAt) return;
      setTimeout(() => {
        if (myToken !== navAttemptToken) return;
        if (userTouchedYtmTabAt > navStartedAt) return;
        selectYtmPlayerPageTab(savedTabIdx);
      }, 320);
    };

    // 4. Poll strictly until BOTH player videoId AND player-bar/player-page title are in sync
    let elapsedMs = 0;
    let retriedSpaOnce = false;
    let wokePlayer = false;

    const pollYtm = () => {
      if (myToken !== navAttemptToken) return;
      elapsedMs += 300;

      const curVid = getLivePlayerVideoId();
      const state = getLivePlayerState();
      const curTitle = getDisplayedTrackTitle();
      const curNorm = normalizeTitle(curTitle);
      const vdTitle = getLivePlayerData()?.title || "";

      const titleMatchesExpected =
        (expectedNorm && titlesMatchLoose(curTitle, expectedTitle)) ||
        (vdTitle && titlesMatchLoose(curTitle, vdTitle));
      const titleChangedFromBefore = Boolean(beforeNorm && curNorm && curNorm !== beforeNorm);
      const isStuckOnOldTitle = Boolean(
        beforeNorm && curNorm && curNorm === beforeNorm && (!expectedNorm || expectedNorm !== beforeNorm)
      );

      const titleSynced =
        titleMatchesExpected ||
        titleChangedFromBefore ||
        (!beforeNorm && !expectedNorm && Boolean(curNorm));

      if (curVid === videoId) {
        if (!window.__rsUserPaused && (state === -1 || state === 2 || state === 5 || state === null)) {
          wokePlayer = true;
          forcePlayUnmuted();
        }
        if (titleSynced && !isStuckOnOldTitle) {
          notifyNavDone(videoId);
          restoreLyricsTabIfAppropriate();
          return;
        }
        // Player switched videoId, but vanilla UI title/lyrics is still stuck on old song!
        if (elapsedMs >= 1500 && !retriedSpaOnce) {
          retriedSpaOnce = true;
          selectYtmPlayerPageTab(0);
          dispatchPolymerNavigate(ytmApp, endpoint, true);
          setTimeout(pollYtm, 450);
          return;
        }
        // If vanilla UI is STILL confirmed stuck on the old song title after 3.3s, reset cleanly
        // so YouTube Music's Redux store cannot stay wedged and break subsequent skips/lyrics!
        if (elapsedMs >= 3300) {
          if (isStuckOnOldTitle) {
            safeLocationNavigate(fullUrl);
            return;
          }
          notifyNavDone(videoId);
          restoreLyricsTabIfAppropriate();
          return;
        }
        setTimeout(pollYtm, 300);
        return;
      }

      // Player has not yet switched to target videoId:
      if (!retriedSpaOnce && elapsedMs >= (state === 3 ? 2100 : 1500)) {
        retriedSpaOnce = true;
        selectYtmPlayerPageTab(0);
        dispatchPolymerNavigate(ytmApp, endpoint, true);
        setTimeout(pollYtm, 350);
        return;
      }

      if (elapsedMs >= 3900) {
        safeLocationNavigate(fullUrl);
        return;
      }

      setTimeout(pollYtm, 300);
    };

    setTimeout(pollYtm, 300);
  }

  function performNavigation(payload) {
    const { videoId, playlistId, index } = payload;
    const myToken = ++navAttemptToken;
    const isMusic = window.location.hostname === "music.youtube.com";
    const isMobile = window.location.hostname === "m.youtube.com";
    const { url, endpoint } = buildWatchEndpoint(videoId, playlistId, index);
    const fullUrl = `${window.location.origin}${url}`;
    const beforeHref = window.location.href;

    if (ytmCoalesceTimer) {
      clearTimeout(ytmCoalesceTimer);
      ytmCoalesceTimer = null;
    }

    // Unmute immediately inside the user's tap gesture
    forceUnmutePlayer();

    if (isMusic) {
      const ytmApp = document.querySelector("ytmusic-app");
      if (!ytmApp) {
        safeLocationNavigate(fullUrl);
        return;
      }
      const msSinceLast = Date.now() - lastYtmDispatchAt;
      if (msSinceLast < 700) {
        ytmCoalesceTimer = setTimeout(() => {
          ytmCoalesceTimer = null;
          if (myToken !== navAttemptToken) return;
          executeYtmNavigation(ytmApp, payload, myToken);
        }, 220);
      } else {
        executeYtmNavigation(ytmApp, payload, myToken);
      }
      return;
    }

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

  // Watch for manual taps inside ytmusic-player-page (e.g. going back to player from Lyrics)
  // and immediately heal any title/videoId mismatch between #movie_player and ytmusic-player-bar!
  if (window.location.hostname === "music.youtube.com") {
    window.addEventListener(
      "click",
      (e) => {
        if (!e.isTrusted) return;
        const path = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
        const inPlayerPage = path.some((n) => {
          const tag = n?.tagName?.toLowerCase?.() || "";
          return tag === "ytmusic-player-page" || tag === "tp-yt-paper-tab" || tag === "ytmusic-player-bar";
        });
        if (!inPlayerPage) return;
        userTouchedYtmTabAt = Date.now();

        // Short check after user switches back from Lyrics/tabs: if player bar title doesn't match
        // what #movie_player is actually playing, resync cleanly via yt-navigate!
        setTimeout(() => {
          if (Date.now() - lastYtmDispatchAt < 3500) return;
          if (Date.now() - lastDesyncResyncAt < 4000) return;
          const vd = getLivePlayerData();
          const curVid = vd?.video_id;
          const vdTitle = vd?.title;
          const barTitle = getDisplayedTrackTitle();
          if (!curVid || curVid.length !== 11 || !vdTitle || !barTitle) return;
          if (!titlesMatchLoose(barTitle, vdTitle)) {
            try {
              const u = new URL(window.location.href);
              const list = u.searchParams.get("list");
              const idx = parseInt(u.searchParams.get("index") || "1", 10) || 1;
              if (!list) return;
              const ytmApp = document.querySelector("ytmusic-app");
              if (!ytmApp) return;
              lastDesyncResyncAt = Date.now();
              const { endpoint } = buildWatchEndpoint(curVid, list, idx);
              dispatchPolymerNavigate(ytmApp, endpoint, false);
            } catch (_) {}
          }
        }, 350);
      },
      true
    );
  }

  // Recover playback if toggling fullscreen or Song/Video right around a skip causes Safari/YT Music to pause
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
    if (popstateRecoveryTimer) clearTimeout(popstateRecoveryTimer);
    popstateRecoveryTimer = setTimeout(() => {
      popstateRecoveryTimer = null;
      try {
        const u = new URL(window.location.href);
        if (u.pathname !== "/watch") return;
        const urlVid = u.searchParams.get("v");
        const urlList = u.searchParams.get("list");
        const urlIdx = parseInt(u.searchParams.get("index") || "1", 10) || 1;
        if (!urlVid || urlVid.length !== 11 || !urlList) return;
        const curVid = getLivePlayerVideoId();
        const state = getLivePlayerState();
        if (curVid !== urlVid || state === -1) {
          const ytmApp = document.querySelector("ytmusic-app");
          if (ytmApp) {
            selectYtmPlayerPageTab(0);
            const { endpoint } = buildWatchEndpoint(urlVid, urlList, urlIdx);
            dispatchPolymerNavigate(ytmApp, endpoint, false);
            setTimeout(forcePlayUnmuted, 450);
          }
        }
      } catch (_) {}
    }, 450);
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
