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
  let ytmNavInFlight = false;
  let lastYtmTarget = null; // { videoId, playlistId, index, title, dispatchedAt }
  const recentSkippedTitles = []; // Normalized titles of recently skipped tracks (catches out-of-order late /next responses)
  let driftMismatchStreak = 0;
  let lastAutoHealedKey = "";
  let popstateRecoveryTimer = null;
  let userTouchedYtmTabAt = 0;
  let userTouchedAvToggleAt = 0;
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
          "ytmusic-player-bar yt-formatted-string.title",
          "ytmusic-player-bar .content-info-wrapper .title",
          "ytmusic-player-bar .title"
        ];
        // Prefer a currently visible title element first (mobile YTM renders player-page while hiding desktop player-bar)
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


  // Patches frozen YouTube Music mobile/desktop title & artist DOM elements in-place
  // when #movie_player is already playing the new track — avoids a hard reload that
  // would kill iOS Safari autoplay ("Start playback")!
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
          // Never touch queue list row titles inside up-next renderer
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
            // Patch only if blank (common mobile YTM Video-mode glitch) or still showing an old artist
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


  function getYtmAvToggleState() {
    try {
      const toggle = document.querySelector("ytmusic-av-toggle");
      if (!toggle) return { exists: false, mode: null, canSwitchToVideo: false, videoBtn: null };

      const modeAttr = String(toggle.getAttribute("playback-mode") || toggle.playbackMode || "").toUpperCase();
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
      if (modeAttr.includes("OMV") || modeAttr.includes("VIDEO")) {
        mode = "video";
      } else if (modeAttr.includes("ATV") || modeAttr.includes("SONG")) {
        mode = "song";
      } else if (isBtnActive(videoBtn)) {
        mode = "video";
      } else if (isBtnActive(songBtn)) {
        mode = "song";
      } else {
        const v = document.querySelector("video.html5-main-video") || document.querySelector("video");
        if (v && v.videoWidth > 0 && v.videoHeight > 0) mode = "video";
      }

      const canSwitchToVideo = Boolean(
        !toggleDisabled &&
        videoBtn &&
        !isBtnDisabled(videoBtn) &&
        videoBtn.getBoundingClientRect().width > 0
      );

      return { exists: true, mode, canSwitchToVideo, videoBtn };
    } catch (_) {
      return { exists: false, mode: null, canSwitchToVideo: false, videoBtn: null };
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

  function notifyNavDone(videoId, requestedVideoId = null) {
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

  function executeYtmNavigation(ytmApp, { videoId, playlistId, index, title: expectedTitle, artist: expectedArtist }, myToken) {
    const { url, endpoint } = buildWatchEndpoint(videoId, playlistId, index);
    const fullUrl = `${window.location.origin}${url}`;
    const beforeVid = getLivePlayerVideoId();
    const beforeTitle = getDisplayedTrackTitle();
    const beforeNorm = normalizeTitle(beforeTitle);
    const expectedNorm = normalizeTitle(expectedTitle);
    const wasInVideoMode = getYtmAvToggleState().mode === "video";
    const navStartedAt = Date.now();
    lastYtmDispatchAt = navStartedAt;
    ytmNavInFlight = true;
    driftMismatchStreak = 0;
    rememberSkippedTitle(beforeTitle);
    lastYtmTarget = {
      videoId,
      playlistId,
      index,
      title: expectedTitle || "",
      artist: expectedArtist || "",
      dispatchedAt: navStartedAt
    };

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
      if (userTouchedYtmTabAt > navStartedAt) return;
      setTimeout(() => {
        if (myToken !== navAttemptToken) return;
        if (userTouchedYtmTabAt > navStartedAt) return;
        selectYtmPlayerPageTab(savedTabIdx);
      }, 360);
    };

    // Preserve Video mode when skipping to an ATV song that also has a paired Music Video available
    let restoredVideoOnce = false;
    const restoreVideoModeIfNeeded = () => {
      if (!wasInVideoMode || restoredVideoOnce) return;
      const attemptRestore = (delayMs) => {
        setTimeout(() => {
          if (myToken !== navAttemptToken || restoredVideoOnce) return;
          if (userTouchedAvToggleAt > navStartedAt) return;
          const v = document.querySelector("video.html5-main-video") || document.querySelector("video");
          const av = getYtmAvToggleState();
          // If already in Video mode OR a real video stream is already rendering frames, don't touch the toggle!
          if (av.mode === "video" || (v && v.videoWidth > 0 && v.videoHeight > 0 && !av.canSwitchToVideo)) {
            restoredVideoOnce = true;
            return;
          }
          if (av.mode === "song" && av.canSwitchToVideo && av.videoBtn) {
            restoredVideoOnce = true;
            try {
              av.videoBtn.click();
            } catch (_) {}
            // Re-arm autoplay wake-ups across the Song -> Video stream swap
            setTimeout(() => {
              if (myToken !== navAttemptToken || window.__rsUserPaused) return;
              const resolvedVid = getLivePlayerVideoId() || videoId;
              notifyNavDone(resolvedVid, videoId);
            }, 350);
          }
        }, delayMs);
      };
      attemptRestore(380);
      attemptRestore(1050);
    };

    // 4. Poll until BOTH player videoId (exact OR paired OMV music video ID!) AND displayed title sync
    let elapsedMs = 0;
    let retriedSpaOnce = false;

    const pollYtm = () => {
      if (myToken !== navAttemptToken) return;
      elapsedMs += 300;

      const curVid = getLivePlayerVideoId();
      const state = getLivePlayerState();
      const curTitle = getDisplayedTrackTitle();
      const curNorm = normalizeTitle(curTitle);
      const vdTitle = getLivePlayerData()?.title || "";

      // Separate DOM UI title verification from #movie_player internal title!
      // Checking vdTitle === expectedTitle here previously masked a stale DOM player-bar title during rapid skips.
      const domMatchesExpected = Boolean(expectedNorm && curNorm && titlesMatchLoose(curTitle, expectedTitle));
      const domMatchesPlayer = Boolean(vdTitle && curNorm && titlesMatchLoose(curTitle, vdTitle));
      const playerVdMatchesExpected = Boolean(expectedNorm && vdTitle && titlesMatchLoose(vdTitle, expectedTitle));

      const isStuckOnRecentOldTitle = isRecentlySkippedTitle(curTitle, expectedTitle);
      const isStuckOnBeforeTitle = Boolean(
        beforeNorm && curNorm && curNorm === beforeNorm && (!expectedNorm || !titlesMatchLoose(expectedTitle, beforeTitle))
      );
      const isStuckOnOldTitle = isStuckOnBeforeTitle || isStuckOnRecentOldTitle;
      const titleChangedFromBefore = Boolean(beforeNorm && curNorm && curNorm !== beforeNorm && !isStuckOnRecentOldTitle);

      // DOM UI is genuinely synced ONLY when the visible player-bar title itself matches the new track
      const domTitleSynced = expectedNorm
        ? (domMatchesExpected || (domMatchesPlayer && !isStuckOnOldTitle))
        : (domMatchesPlayer || titleChangedFromBefore || (!beforeNorm && Boolean(curNorm)));

      // On YouTube Music in Video mode, navigating to a playlist's ATV (Song) videoId
      // frequently resolves automatically to its paired OMV (Official Music Video) videoId.
      const playerMatchesExactId = Boolean(curVid && curVid === videoId);
      const playerSwitchedToPairedVideo = Boolean(
        curVid &&
        beforeVid &&
        curVid !== beforeVid &&
        (playerVdMatchesExpected || domMatchesExpected || (titleChangedFromBefore && !isStuckOnOldTitle))
      );
      const arrivedAtTarget = playerMatchesExactId || playerSwitchedToPairedVideo;

      if (arrivedAtTarget) {
        if (!window.__rsUserPaused && (state === -1 || state === 2 || state === 5 || state === null)) {
          forcePlayUnmuted();
        }
        if (domTitleSynced && !isStuckOnOldTitle) {
          ytmNavInFlight = false;
          notifyNavDone(curVid || videoId, videoId);
          restoreVideoModeIfNeeded();
          restoreLyricsTabIfAppropriate();
          return;
        }
        // Player ALREADY switched to the new track and is playing/loading, while mobile YTM froze
        // the title text (e.g. after switching out of Video mode). Try one gentle SPA re-emit at 1.2s,
        // then patch the frozen title/artist DOM in-place at 2.1s — NEVER hard-reload on Safari,
        // because window.location.assign() kills active playback and forces "Start playback"!
        if (elapsedMs >= 1200 && !retriedSpaOnce) {
          retriedSpaOnce = true;
          selectYtmPlayerPageTab(0);
          dispatchPolymerNavigate(ytmApp, endpoint, true);
          setTimeout(pollYtm, 450);
          return;
        }
        if (elapsedMs >= 2100) {
          ytmNavInFlight = false;
          syncStuckYtmMetadataUi(expectedTitle || vdTitle, expectedArtist || getLivePlayerData()?.author || "");
          notifyNavDone(curVid || videoId, videoId);
          restoreVideoModeIfNeeded();
          restoreLyricsTabIfAppropriate();
          return;
        }
        setTimeout(pollYtm, 300);
        return;
      }

      // Player has not yet switched to target videoId (nor paired OMV videoId):
      if (!retriedSpaOnce && elapsedMs >= (state === 3 ? 2100 : 1500)) {
        retriedSpaOnce = true;
        selectYtmPlayerPageTab(0);
        dispatchPolymerNavigate(ytmApp, endpoint, true);
        setTimeout(pollYtm, 350);
        return;
      }

      if (elapsedMs >= 3900) {
        ytmNavInFlight = false;
        // Never hard-reload if #movie_player already moved to a new track — patch frozen title in-place instead!
        if (curVid && beforeVid && curVid !== beforeVid) {
          if (!domTitleSynced || isStuckOnOldTitle) {
            syncStuckYtmMetadataUi(expectedTitle || vdTitle, expectedArtist || getLivePlayerData()?.author || "");
          }
          notifyNavDone(curVid, videoId);
          restoreVideoModeIfNeeded();
          restoreLyricsTabIfAppropriate();
          return;
        }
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
      if (lastYtmTarget?.title && lastYtmTarget.videoId !== videoId) {
        rememberSkippedTitle(lastYtmTarget.title);
      }
      const msSinceLast = Date.now() - lastYtmDispatchAt;
      const shouldCoalesce = (ytmNavInFlight && msSinceLast < 1600) || msSinceLast < 1100;
      if (shouldCoalesce) {
        ytmCoalesceTimer = setTimeout(() => {
          ytmCoalesceTimer = null;
          if (myToken !== navAttemptToken) return;
          executeYtmNavigation(ytmApp, payload, myToken);
        }, 420);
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
        const inAvToggle = path.some((n) => (n?.tagName?.toLowerCase?.() || "") === "ytmusic-av-toggle");
        if (inAvToggle) {
          userTouchedAvToggleAt = Date.now();
          return;
        }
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


  // Passive UI-vs-Player Drift Watchdog on YouTube Music:
  // Catches late out-of-order /youtubei/v1/next responses after rapid skipping that overwrite
  // ytmusic-player-bar / ytmusic-player-page back to an older track even if the user never clicks the player!
  if (window.location.hostname === "music.youtube.com") {
    setInterval(() => {
      if (!rawshuffleActive) {
        driftMismatchStreak = 0;
        return;
      }
      // Wait until active skip / coalesce settles
      if (ytmCoalesceTimer || ytmNavInFlight) {
        driftMismatchStreak = 0;
        return;
      }
      if (Date.now() - lastYtmDispatchAt < 1400) {
        driftMismatchStreak = 0;
        return;
      }
      if (Date.now() - lastDesyncResyncAt < 4500) return;

      const vd = getLivePlayerData();
      const curVid = vd?.video_id;
      const vdTitle = (vd?.title || "").trim();
      const barTitle = getDisplayedTrackTitle();
      if (!curVid || curVid.length !== 11 || !vdTitle || !barTitle) {
        driftMismatchStreak = 0;
        return;
      }

      // Check if player-bar title drifted away from what #movie_player is actually playing
      const matchesPlayer = titlesMatchLoose(barTitle, vdTitle);
      const recentTarget = lastYtmTarget && (Date.now() - lastYtmTarget.dispatchedAt < 15000) ? lastYtmTarget : null;
      const matchesTarget = recentTarget?.title ? titlesMatchLoose(barTitle, recentTarget.title) : false;

      if (matchesPlayer || matchesTarget) {
        driftMismatchStreak = 0;
        return;
      }

      driftMismatchStreak++;
      if (driftMismatchStreak < 2) return; // Require 2 consecutive ticks (~1.8s) to avoid false triggers mid-render

      const healKey = `${curVid}|${normalizeTitle(barTitle)}`;
      if (lastAutoHealedKey === healKey) return;
      lastAutoHealedKey = healKey;
      driftMismatchStreak = 0;
      lastDesyncResyncAt = Date.now();

      try {
        const u = new URL(window.location.href);
        const list = recentTarget?.playlistId || u.searchParams.get("list");
        const idx = recentTarget?.index || parseInt(u.searchParams.get("index") || "1", 10) || 1;
        if (!list) return;
        const ytmApp = document.querySelector("ytmusic-app");
        if (!ytmApp) return;
        const savedTab = getYtmSelectedTabIndex();
        if (savedTab > 0) selectYtmPlayerPageTab(0);
        const { endpoint } = buildWatchEndpoint(curVid, list, idx);
        dispatchPolymerNavigate(ytmApp, endpoint, false);
        setTimeout(() => {
          const checkTitle = getDisplayedTrackTitle();
          if (!titlesMatchLoose(checkTitle, vdTitle)) {
            syncStuckYtmMetadataUi(
              recentTarget?.title || vdTitle,
              recentTarget?.artist || vd?.author || ""
            );
          }
          if (!window.__rsUserPaused) forcePlayUnmuted();
        }, 650);
      } catch (_) {}
    }, 900);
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
