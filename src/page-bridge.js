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
  // The song the player held when the latest skip started, so the song being left is never
  // rewound or restarted while the next one is still loading (slow SPA swaps, e.g. WebView2)
  let skipOrigin = null; // { token, beforeVid, targetVid, armedAt }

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

  const INLINE_PREVIEW_SELECTOR = "#inline-preview-player, ytd-video-preview";

  function isElementVisiblyRendered(el) {
    if (!el || !document.contains(el)) return false;
    try {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 12 || rect.height <= 12) return false;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
      return true;
    } catch (_) {
      return false;
    }
  }

  function isGhostOrPreviewElement(el) {
    if (!el || typeof el.closest !== "function") return true;
    if (el.closest(INLINE_PREVIEW_SELECTOR)) return true;
    // Only treat miniplayer as hidden/ghost if it is genuinely NOT visibly rendered
    const mini = el.closest("ytd-miniplayer");
    if (mini && !mini.hasAttribute("active") && !isElementVisiblyRendered(mini)) return true;
    if (el.closest("[hidden]") && !isElementVisiblyRendered(el)) return true;
    return false;
  }

  function getMainVideoElement() {
    try {
      const host = window.location.hostname;
      if (host === "music.youtube.com") {
        const ytmSels = [
          "ytmusic-player #movie_player video.html5-main-video",
          "ytmusic-player video.html5-main-video",
          "ytmusic-player video",
          "#movie_player video.html5-main-video"
        ];
        for (const sel of ytmSels) {
          const v = document.querySelector(sel);
          if (v && !v.closest(INLINE_PREVIEW_SELECTOR)) return v;
        }
        return null;
      }

      if (host === "m.youtube.com") {
        const mobSels = [
          "#movie_player video.html5-main-video",
          "#player-container-id video.html5-main-video",
          "#player-container-id video"
        ];
        for (const sel of mobSels) {
          const v = document.querySelector(sel);
          if (v && !v.closest(INLINE_PREVIEW_SELECTOR)) return v;
        }
        return null;
      }

      // Desktop YouTube: check BOTH active watch player AND open Miniplayer, preferring whichever is visibly rendered!
      const desktopSels = [
        "ytd-watch-flexy:not([hidden]) #movie_player video.html5-main-video",
        "ytd-watch-grid:not([hidden]) #movie_player video.html5-main-video",
        "ytd-miniplayer #movie_player video.html5-main-video",
        "ytd-miniplayer video.html5-main-video",
        "ytd-miniplayer video",
        "#movie_player video.html5-main-video",
        "ytd-watch-flexy:not([hidden]) video.html5-main-video",
        "ytd-watch-grid:not([hidden]) video.html5-main-video"
      ];

      // Pass 1: visibly rendered primary or miniplayer video (never a hover preview!)
      for (const sel of desktopSels) {
        const v = document.querySelector(sel);
        if (v && !v.closest(INLINE_PREVIEW_SELECTOR) && isElementVisiblyRendered(v)) {
          return v;
        }
      }

      // Pass 2: fallback when tab is backgrounded/minimized (prefer non-preview #movie_player or playing video)
      const all = Array.from(document.querySelectorAll("video.html5-main-video, video")).filter(
        (v) => !v.closest(INLINE_PREVIEW_SELECTOR)
      );
      const playing = all.find((v) => !v.paused && !v.ended);
      if (playing) return playing;
      for (const sel of desktopSels) {
        const v = document.querySelector(sel);
        if (v && !isGhostOrPreviewElement(v)) return v;
      }
      return all[0] || null;
    } catch (_) {}
    return null;
  }

  function silenceGhostPlayers(keepVideo = null) {
    try {
      const mainVideo = keepVideo || getMainVideoElement();
      const mainPlaying = Boolean(mainVideo && !mainVideo.paused && !mainVideo.ended);

      // 1. Always silence hidden hover-preview player (#inline-preview-player) OR silence it when main player is playing
      const preview = document.getElementById("inline-preview-player");
      if (preview && (!mainVideo || !preview.contains(mainVideo))) {
        const previewHidden = !isElementVisiblyRendered(preview);
        if (previewHidden || mainPlaying) {
          try { if (typeof preview.mute === "function") preview.mute(); } catch (_) {}
          try { if (typeof preview.pauseVideo === "function") preview.pauseVideo(); } catch (_) {}
          try { if (typeof preview.stopVideo === "function") preview.stopVideo(); } catch (_) {}
        }
      }

      // 2. Silence ONLY hover-preview videos or invisible background duplicate videos emitting audio alongside mainVideo
      //    NEVER pause a visibly rendered Miniplayer, Shorts player, or channel trailer!
      const videos = document.querySelectorAll("video");
      videos.forEach((v) => {
        if (v === mainVideo) return;
        const inPreview = Boolean(v.closest(INLINE_PREVIEW_SELECTOR));
        if (inPreview) {
          if (!isElementVisiblyRendered(v) || mainPlaying) {
            if (!v.muted) v.muted = true;
            if (!v.paused) {
              try { v.pause(); } catch (_) {}
            }
          }
          return;
        }
        // Only silence non-preview secondary videos if mainVideo is actively playing AND the other video is invisible!
        if (mainPlaying && !isElementVisiblyRendered(v)) {
          if (!v.muted) v.muted = true;
          if (!v.paused) {
            try { v.pause(); } catch (_) {}
          }
        }
      });
    } catch (_) {}
  }

  function getLivePlayer() {
    try {
      const ytmPlayer = document.querySelector("ytmusic-player");
      if (ytmPlayer?.playerApi && typeof ytmPlayer.playerApi.getVideoData === "function") {
        return ytmPlayer.playerApi;
      }

      const candidateMps = [
        document.querySelector("ytd-watch-flexy:not([hidden]) #movie_player"),
        document.querySelector("ytd-watch-grid:not([hidden]) #movie_player"),
        document.querySelector("ytd-miniplayer #movie_player"),
        document.querySelector("ytmusic-player #movie_player"),
        document.getElementById("movie_player")
      ].filter((el) => el && !el.closest(INLINE_PREVIEW_SELECTOR));

      // Prefer a visibly rendered player (handles open Miniplayer cleanly!)
      for (const mp of candidateMps) {
        if (isElementVisiblyRendered(mp) && (typeof mp.getVideoData === "function" || typeof mp.playVideo === "function")) {
          return mp;
        }
      }
      for (const mp of candidateMps) {
        if (!isGhostOrPreviewElement(mp) && (typeof mp.getVideoData === "function" || typeof mp.playVideo === "function")) {
          return mp;
        }
      }

      const ytdPlayers = document.querySelectorAll("ytd-miniplayer ytd-player, ytd-watch-flexy:not([hidden]) ytd-player, ytd-watch-grid:not([hidden]) ytd-player");
      for (const ytdPlayer of ytdPlayers) {
        if (ytdPlayer.closest(INLINE_PREVIEW_SELECTOR)) continue;
        if (!isElementVisiblyRendered(ytdPlayer) && isGhostOrPreviewElement(ytdPlayer)) continue;
        const p = typeof ytdPlayer.getPlayer === "function" ? ytdPlayer.getPlayer() : null;
        if (p && typeof p.getVideoData === "function") return p;
      }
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

      const video = getMainVideoElement();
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
      const video = getMainVideoElement();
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
              window.postMessage({ type: "RAWSHUFFLE_MEDIA_SESSION_ACTION", action: "nexttrack" }, window.location.origin);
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
              window.postMessage({ type: "RAWSHUFFLE_MEDIA_SESSION_ACTION", action: "previoustrack" }, window.location.origin);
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
      const video = getMainVideoElement();
      if (video) {
        if (video.muted) video.muted = false;
        if (video.volume === 0) video.volume = 1.0;
        if (video.hasAttribute("disablepictureinpicture")) {
          video.removeAttribute("disablepictureinpicture");
        }
        try {
          if (video.disablePictureInPicture) video.disablePictureInPicture = false;
        } catch (_) {}
      }
      silenceGhostPlayers(video);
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
      const playerScope =
        document.querySelector("ytd-watch-flexy:not([hidden]) #movie_player") ||
        document.querySelector("ytd-watch-grid:not([hidden]) #movie_player") ||
        document.querySelector("ytmusic-player") ||
        document.getElementById("movie_player");
      if (playerScope && !isGhostOrPreviewElement(playerScope)) {
        for (const sel of unmuteSelectors) {
          const el = playerScope.querySelector(sel);
          if (!el || isGhostOrPreviewElement(el)) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            el.click();
            break;
          }
        }
      }
    } catch (_) {}
  }

  function forcePlayUnmuted() {
    if (window.__rsUserPaused) return;
    const video = getMainVideoElement();
    silenceGhostPlayers(video);
    forceUnmutePlayer();
    // Playing the song being skipped from would replay it (an ended video starts again at 0:00)
    if (isStillOnPreviousTrack()) return;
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
    if (isStillOnPreviousTrack()) return;
    try {
      const p = getLivePlayer();
      if (p && typeof p.seekTo === "function") {
        p.seekTo(0, true);
      }
    } catch (_) {}
    try {
      const v = getMainVideoElement();
      if (v && Number.isFinite(v.currentTime) && v.currentTime > 0.25) {
        v.currentTime = 0;
      }
    } catch (_) {}
  }

  let bridgeWatchedVideo = null;

  function ensureBridgeVideoZeroListeners() {
    try {
      const v = getMainVideoElement();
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
      // Nothing can have played from 0:00 before the next song began loading, so a slow swap
      // (e.g. WebView2) must not widen the window a resumed watch-history offset can hide in
      v.addEventListener(
        "loadstart",
        () => {
          const g = startZeroGuard;
          if (g && !g.firstLoadAt) g.firstLoadAt = Date.now();
        },
        true
      );
    } catch (_) {}
  }

  function getCurrentPlaybackSeconds() {
    const v = getMainVideoElement();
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
    skipOrigin = { token, beforeVid: beforeVid || null, targetVid, armedAt: now };
    ensureBridgeVideoZeroListeners();
  }

  // True while the player still holds the song RawShuffle is skipping away from. The URL can
  // already show the next song, and 1.2s can pass, before the player swaps; rewinding or
  // playing then replays the old song's opening before the next one starts.
  function isStillOnPreviousTrack() {
    const s = skipOrigin;
    if (!s || s.token !== navAttemptToken || Date.now() - s.armedAt > 15000) return false;
    // Automatic Song <-> Video counterpart swaps load a different id on purpose
    if (startZeroGuard && startZeroGuard.token === s.token && startZeroGuard.swapStartedAt) return false;
    const v = getMainVideoElement();
    if (v && v.ended) return true;
    if (!s.beforeVid || s.beforeVid === s.targetVid) return false;
    return getLivePlayerVideoId() === s.beforeVid;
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
    // Wait for the next song: keep the guard armed without spending a seek on the old one
    if (isStillOnPreviousTrack()) return false;

    ensureBridgeVideoZeroListeners();
    const curVid = getLivePlayerVideoId();
    const onNewTrack =
      Boolean(g.swapStartedAt) ||
      (curVid && curVid === g.targetVid) ||
      (curVid && g.beforeVid && curVid !== g.beforeVid) ||
      (g.targetVid && window.location.href.includes(`v=${g.targetVid}`)) ||
      now - g.startedAt >= 1200;
    if (!onNewTrack) return false;

    const v = getMainVideoElement();
    const p = getLivePlayer();
    const curTime = getCurrentPlaybackSeconds();
    const hasMetadata = Boolean((v && v.readyState >= 1) || (p && typeof p.getDuration === "function" && (p.getDuration() || 0) > 0));
    if (!hasMetadata) return false;

    // Compute maximum legitimate timestamp achievable by normal playback from 0:00 since skip/swap:
    // - Legit playback from 0:00 stays well below maxLegitTime (zero false restarts!)
    // - Any resumed watch-history / cached OMV offset (e.g. 0:49, 0:15, 0:06) exceeds it and snaps to 0:00!
    // - Counted from the first load after the skip when seen, else from the skip itself
    const countFrom = g.firstLoadAt && g.firstLoadAt > g.startedAt ? g.firstLoadAt : g.startedAt;
    const elapsedSinceNav = Math.max(0, (now - countFrom) / 1000);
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
        window.postMessage({ type: "RAWSHUFFLE_MEDIA_SESSION_ACTION", action }, window.location.origin);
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
      const video = getMainVideoElement();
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
      const videoEl = getMainVideoElement();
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

    silenceGhostPlayers();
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
      const video = getMainVideoElement();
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


  function readDiscordTrackMetadata() {
    try {
      const p = getLivePlayer();
      const vd = getLivePlayerData() || {};
      const video = getMainVideoElement();
      const urlVid = (() => {
        try { return new URL(window.location.href).searchParams.get("v"); } catch (_) { return null; }
      })();
      const videoId =
        (typeof vd.video_id === "string" && vd.video_id.length === 11 ? vd.video_id : null) ||
        (urlVid && urlVid.length === 11 ? urlVid : null);

      const isMusicHost = window.location.hostname === "music.youtube.com";
      const mpEl = document.getElementById("movie_player");
      const isAd = Boolean(
        mpEl && (mpEl.classList.contains("ad-showing") || mpEl.classList.contains("ad-interrupting"))
      );

      let playerResp = null;
      try {
        if (p && typeof p.getPlayerResponse === "function") {
          playerResp = p.getPlayerResponse();
        } else {
          const ytmPlayer = document.querySelector("ytmusic-player");
          if (ytmPlayer && typeof ytmPlayer.getPlayerResponse === "function") {
            playerResp = ytmPlayer.getPlayerResponse();
          }
        }
      } catch (_) {}

      // Only trust playerResp / ytInitialPlayerResponse if its videoId matches current videoId!
      if (!playerResp || (videoId && playerResp?.videoDetails?.videoId !== videoId)) {
        const initResp = window.ytInitialPlayerResponse;
        if (initResp && (!videoId || initResp?.videoDetails?.videoId === videoId)) {
          playerResp = initResp;
        } else {
          playerResp = null;
        }
      }

      const prDetails = playerResp?.videoDetails || {};
      const micro = playerResp?.microformat?.playerMicroformatRenderer || {};

      let category = typeof micro.category === "string" ? micro.category.trim() : "";
      const musicVideoType = typeof prDetails.musicVideoType === "string" ? prDetails.musicVideoType : "";
      const watchPageSynced = !videoId || !urlVid || urlVid === videoId;
      let rawAuthor = String(vd.author || prDetails.author || "").trim();
      if (!rawAuthor && !isMusicHost && watchPageSynced) {
        const domOwner = document.querySelector(
          "ytd-watch-metadata ytd-channel-name yt-formatted-string a, ytd-video-owner-renderer ytd-channel-name a, ytd-watch-metadata #channel-name a"
        )?.textContent?.trim();
        if (domOwner) rawAuthor = domOwner;
      }
      const isTopicOrVevo = /\s*-\s*Topic$/i.test(rawAuthor) || /VEVO$/i.test(rawAuthor);

      let hasArtistBadge = Boolean(
        document.querySelector(
          "ytd-watch-metadata .badge-style-type-verified-artist, ytd-video-owner-renderer .badge-style-type-verified-artist, ytd-watch-metadata [aria-label*='Official Artist Channel' i], ytd-video-owner-renderer [aria-label*='Official Artist Channel' i], ytd-watch-metadata [title*='Official Artist Channel' i]"
        )
      );

      if (!hasArtistBadge && !isMusicHost) {
        try {
          const ownerTips = document.querySelectorAll(
            "ytd-video-owner-renderer tp-yt-paper-tooltip, ytd-watch-metadata ytd-channel-name tp-yt-paper-tooltip, ytd-video-owner-renderer ytd-badge-supported-renderer, ytd-video-owner-renderer badge-shape"
          );
          for (const el of ownerTips) {
            const txt = String(el.textContent || el.getAttribute?.("aria-label") || el.getAttribute?.("title") || "").toLowerCase();
            if (txt.includes("official artist channel")) {
              hasArtistBadge = true;
              break;
            }
          }
        } catch (_) {}
      }

      // Check YouTube's structured "Music" attribution section & Official Artist badge (in-memory watch data AND DOM)
      let hasMusicAttributionCard = false;
      let attributedSong = "";
      let attributedArtist = "";
      if (!isMusicHost) {
        // 1. Read watch data from ytd-watch-flexy / ytInitialData (works before expanding "...more" or hovering badges!)
        try {
          const flexy = document.querySelector("ytd-watch-flexy");
          const candidates = [];
          const flexyData = flexy?.data || flexy?.__data?.data || null;
          if (flexyData && (!videoId || flexyData?.currentVideoEndpoint?.watchEndpoint?.videoId === videoId)) {
            candidates.push(flexyData);
          }
          if (window.ytInitialData && (!videoId || window.ytInitialData?.currentVideoEndpoint?.watchEndpoint?.videoId === videoId)) {
            candidates.push(window.ytInitialData);
          }

          // Check ownerBadges in structured watch data for Official Artist Channel
          if (!hasArtistBadge) {
            const detectOwnerArtistBadge = (rootObj) => {
              const results = rootObj?.contents?.twoColumnWatchNextResults?.results?.results?.contents;
              if (!Array.isArray(results)) return false;
              for (const item of results) {
                const owner = item?.videoSecondaryInfoRenderer?.owner?.videoOwnerRenderer;
                const badges = owner?.badges;
                if (!Array.isArray(badges)) continue;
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
                    return true;
                  }
                }
              }
              return false;
            };
            for (const cand of candidates) {
              if (detectOwnerArtistBadge(cand)) {
                hasArtistBadge = true;
                break;
              }
            }
          }

          const extractMusicFromItems = (items) => {
            if (!Array.isArray(items)) return null;
            const cardsOut = [];
            for (const item of items) {
              // Modern YouTube Music Attribution cards (horizontalCardListRenderer -> cards -> videoAttributeViewModel)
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
                      cardsOut.push({ song: vmTitle, artist: vmSub, album: vmAlbum });
                    }
                  }
                }
              }
              // Legacy YouTube Music Attribution section (videoDescriptionMusicSectionRenderer -> carouselLockups)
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
                  if (song && artist) cardsOut.push({ song, artist, album });
                }
              }
            }
            if (!cardsOut.length) return null;
            return { ...cardsOut[0], cardCount: cardsOut.length };
          };

          const extractAttrFromWatchData = (rootObj) => {
            const panels = rootObj?.engagementPanels;
            if (!Array.isArray(panels)) return null;
            for (const panel of panels) {
              const epsl = panel?.engagementPanelSectionListRenderer;
              const items = epsl?.content?.structuredDescriptionContentRenderer?.items;
              const found = extractMusicFromItems(items);
              if (found) return found;
            }
            return null;
          };

          for (const cand of candidates) {
            const found = extractAttrFromWatchData(cand);
            if (found) {
              hasMusicAttributionCard = true;
              attributedSong = found.song;
              attributedArtist = found.artist;
              break;
            }
          }

          // Also check live engagement panel Polymer element directly (handles SPA updates)
          if (!hasMusicAttributionCard && watchPageSynced) {
            const descPanelEl = document.querySelector(
              'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-structured-description"]'
            );
            const panelData = descPanelEl?.data || descPanelEl?.__data?.data || null;
            const panelItems = panelData?.content?.structuredDescriptionContentRenderer?.items;
            const found = extractMusicFromItems(panelItems);
            if (found) {
              hasMusicAttributionCard = true;
              attributedSong = found.song;
              attributedArtist = found.artist;
            }
          }
        } catch (_) {}

        // 2. Fallback to live DOM music section if description is expanded
        if (!hasMusicAttributionCard) {
          const musicSec = document.querySelector(
            "ytd-video-description-music-section-renderer, ytd-horizontal-card-list-renderer[is-music], #structured-description ytd-video-description-music-section-renderer"
          );
          const attrRoot = musicSec || document.querySelector("yt-video-attribute-view-model");
          if (attrRoot) {
            const rootTxt = (attrRoot.textContent || "").toLowerCase();
            if (musicSec || (rootTxt && !rootTxt.includes("podcast"))) {
              hasMusicAttributionCard = true;
              const attrTitle = attrRoot.querySelector(
                ".yt-video-attribute-view-model__title, h4, #video-title, [class*='attribute-view-model__title']"
              )?.textContent?.trim();
              const attrSub = attrRoot.querySelector(
                ".yt-video-attribute-view-model__subtitle, #subtitle, [class*='attribute-view-model__subtitle']"
              )?.textContent?.trim();
              if (attrTitle) attributedSong = attrTitle;
              if (attrSub) attributedArtist = attrSub;
            }
          }
        }
      }

      let descriptionSnippet =
        typeof prDetails.shortDescription === "string"
          ? prDetails.shortDescription.slice(0, 2500)
          : "";
      if (!descriptionSnippet && !isMusicHost && watchPageSynced) {
        const domDesc = document.querySelector(
          "ytd-watch-metadata #description-inline-expander, ytd-watch-metadata ytd-text-inline-expander, #description-inner"
        )?.textContent?.trim();
        if (domDesc) descriptionSnippet = domDesc.slice(0, 2500);
      }

      let title = String(vd.title || prDetails.title || getDisplayedTrackTitle() || "").trim();
      let artist = rawAuthor.replace(/\s*-\s*Topic$/i, "").trim();
      let album = "";
      let thumbnail = videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : "";

      if (isMusicHost) {
        const barTitle = document.querySelector(
          "ytmusic-player-bar yt-formatted-string.title, ytmusic-player-bar .title"
        )?.textContent?.trim();
        if (barTitle) title = barTitle;

        const bylineAnchors = Array.from(
          document.querySelectorAll("ytmusic-player-bar .byline a, ytmusic-player-bar .subtitle a")
        );
        if (bylineAnchors.length >= 1) {
          const artistNames = [];
          let albumName = "";
          for (const a of bylineAnchors) {
            const txt = (a.textContent || "").trim();
            if (!txt || /^\d{4}$/.test(txt)) continue;
            const href = String(a.getAttribute("href") || a.href || "");
            if (href.includes("browse/MPRE") || href.includes("playlist?list=")) {
              if (!albumName) albumName = txt;
            } else if (href.includes("channel/")) {
              if (!artistNames.includes(txt)) artistNames.push(txt);
            } else if (artistNames.length === 0) {
              artistNames.push(txt);
            } else if (!albumName) {
              albumName = txt;
            }
          }
          if (artistNames.length > 0) artist = artistNames.join(", ");
          if (albumName) album = albumName;
        } else {
          const bylineRaw = document.querySelector("ytmusic-player-bar .byline, ytmusic-player-bar .subtitle")?.textContent?.trim() || "";
          if (bylineRaw) {
            const parts = bylineRaw.split("•").map((s) => s.trim()).filter(Boolean);
            if (parts[0]) artist = parts[0];
            if (parts[1] && !/^\d{4}$/.test(parts[1])) album = parts[1];
          }
        }

        const barImg = document.querySelector("ytmusic-player-bar img.image, ytmusic-player-bar .thumbnail-image-wrapper img");
        if (barImg?.src && barImg.src.startsWith("https://")) {
          // Upgrade small square YT Music art (w60-h60) to crisp 512x512 for Discord!
          thumbnail = barImg.src.replace(/=w\d+-h\d+/i, "=w512-h512");
        }
      }

      const keywords = Array.isArray(prDetails.keywords) ? prDetails.keywords.slice(0, 15) : [];
      const isLive = Boolean(prDetails.isLiveContent || prDetails.isLive || (video && !Number.isFinite(video.duration)));
      let duration = 0;
      let currentTime = 0;
      if (video && Number.isFinite(video.duration) && video.duration > 0) {
        duration = video.duration;
      } else if (p && typeof p.getDuration === "function") {
        duration = Number(p.getDuration()) || 0;
      } else if (prDetails.lengthSeconds) {
        duration = Number(prDetails.lengthSeconds) || 0;
      }

      if (video && Number.isFinite(video.currentTime)) {
        currentTime = video.currentTime;
      } else if (p && typeof p.getCurrentTime === "function") {
        currentTime = Number(p.getCurrentTime()) || 0;
      }

      const state = getLivePlayerState();
      const isPlaying = Boolean(
        !isAd &&
        videoId &&
        ((video && !video.paused && !video.ended && video.readyState >= 1) || state === 1)
      );

      return {
        videoId,
        platform: isMusicHost ? "ytmusic" : "youtube",
        title,
        artist,
        channelName: rawAuthor,
        descriptionSnippet,
        album,
        thumbnail,
        category,
        musicVideoType,
        isTopicOrVevo,
        hasArtistBadge,
        hasMusicAttributionCard,
        attributedSong,
        attributedArtist,
        keywords,
        duration,
        currentTime,
        isPlaying,
        isLive,
        isAd,
        isShorts: window.location.pathname.startsWith("/shorts/")
      };
    } catch (_) {
      return null;
    }
  }

  // Expose synchronous direct navigation for same-world Userscript / iOS / Android builds
  window.__rawshuffleDirectNavigate = performNavigation;

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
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

    if (data.type === "RAWSHUFFLE_GET_TRACK_META") {
      window.postMessage(
        {
          type: "RAWSHUFFLE_TRACK_META_DATA",
          requestId: data.requestId,
          meta: readDiscordTrackMetadata()
        },
        window.location.origin
      );
      return;
    }

    if (data.type === "RAWSHUFFLE_SPA_NAVIGATE") {
      if (!data.videoId || !data.playlistId) return;
      performNavigation(data);
    }
  });
})();
