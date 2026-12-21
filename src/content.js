(() => {
  if (window.__rawshuffleContentReady) return;
  window.__rawshuffleContentReady = true;

  const api = typeof browser !== "undefined" ? browser : chrome;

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
    customHotkeys: null,
    discordRpcEnabled: false,
    discordShowPlaylistInfo: false
  };
  let companionConnected = false;
  let customHotkeyListener = null;

  let currentPlaylistId = null;
  let currentPlaylistTitle = "";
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
    if (document.getElementById("rawshuffle-page-bridge")) return;
    const s = document.createElement("script");
    s.id = "rawshuffle-page-bridge";
    s.src = api.runtime.getURL("page-bridge.js");
    (document.head || document.documentElement).appendChild(s);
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
        if (event.source !== window || event.origin !== window.location.origin) return;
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
    window.postMessage({ type: "RAWSHUFFLE_MEDIA_SESSION_STATE", active }, window.location.origin);
    syncNativeNowPlaying();
  }

  function syncNativeNowPlaying() {
    try {
      const iosHandler = window.webkit?.messageHandlers?.rawshuffleNowPlaying;
      const androidBridge = window.RawShuffleAndroid;
      if (!iosHandler && !androidBridge) return;
      const curIdx = getCurrentTrackIndex();
      const track = curIdx >= 0 ? playlistTracks[curIdx] : null;
      const video = getMainVideoElement();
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
        playlistTitle: currentPlaylistTitle,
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
        currentPlaylistTitle = typeof data.playlistTitle === "string" ? data.playlistTitle : "";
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

  // Extract playlist title from YouTube / YouTube Music playlist JSON
  function extractDeclaredPlaylistTitle(rootNode) {
    let found = "";
    const pick = (raw) => {
      const s = String(raw || "").replace(/\s+/g, " ").trim();
      if (s && !found) found = s;
    };
    const visit = (node) => {
      if (!node || typeof node !== "object" || found) return;
      if (Array.isArray(node)) {
        for (const el of node) visit(el);
        return;
      }
      if (node.playlistMetadataRenderer?.title) {
        pick(node.playlistMetadataRenderer.title);
        if (found) return;
      }
      const header =
        node.musicResponsiveHeaderRenderer ||
        node.musicDetailHeaderRenderer ||
        node.playlistHeaderRenderer;
      if (header?.title) {
        pick(extractTextNode(header.title));
        if (found) return;
      }
      if (node.pageHeaderViewModel?.title?.dynamicTextViewModel?.text) {
        pick(extractTextNode(node.pageHeaderViewModel.title.dynamicTextViewModel.text));
        if (found) return;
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

  function getCurrentPlaylistTitle(pid) {
    if (!pid) return "";
    if (currentPlaylistId === pid && currentPlaylistTitle) {
      return currentPlaylistTitle;
    }
    const selectors = isYouTubeMusic
      ? [
          "ytmusic-responsive-header-renderer h1",
          "ytmusic-detail-header-renderer h2",
          "ytmusic-queue-header-renderer .title",
          "ytmusic-player-queue .header .title"
        ]
      : [
          "ytd-playlist-panel-renderer h3.title a",
          "ytd-playlist-panel-renderer h3.title yt-formatted-string",
          "ytd-playlist-panel-renderer #header-description h3 a",
          "ytd-playlist-header-renderer h1 yt-formatted-string",
          "yt-page-header-renderer h1"
        ];
    for (const sel of selectors) {
      const txt = document.querySelector(sel)?.textContent?.replace(/\s+/g, " ")?.trim();
      if (txt && txt.length >= 2) {
        if (currentPlaylistId === pid) currentPlaylistTitle = txt;
        return txt;
      }
    }
    if (pid === "LM") return "Liked Music";
    if (pid === "LL") return isYouTubeMusic ? "Liked Music" : "Liked Videos";
    if (pid === "WL") return "Watch Later";
    return "";
  }

  function getFallbackPlaylistPosition() {
    if (isYouTubeMusic) return { index: 0, total: 0 };
    const txt = document.querySelector("ytd-playlist-panel-renderer .index-message-wrapper")?.textContent || "";
    const m = txt.match(/(\d[\d,]*)\s*\/\s*(\d[\d,]*)/);
    if (!m) return { index: 0, total: 0 };
    const idx = parseInt(m[1].replace(/,/g, ""), 10);
    const tot = parseInt(m[2].replace(/,/g, ""), 10);
    return {
      index: Number.isFinite(idx) && idx > 0 ? idx : 0,
      total: Number.isFinite(tot) && tot > 0 ? tot : 0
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
            currentPlaylistTitle = extractDeclaredPlaylistTitle(firstJson) || currentPlaylistTitle;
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
          currentPlaylistTitle = extractDeclaredPlaylistTitle(initialData) || currentPlaylistTitle;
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
            declaredPlaylistTotal = extractDeclaredPlaylistCount(firstJson);
            currentPlaylistTitle = extractDeclaredPlaylistTitle(firstJson) || currentPlaylistTitle;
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
    silenceGhostVideos();
    ensureUnmuted();
    try {
      const vidEl = getMainVideoElement();
      if (vidEl && vidEl.paused && !isGhostOrPreviewVideo(vidEl)) {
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
    const video = getMainVideoElement();
    if (video) {
      video.currentTime = 0;
      video.play().catch(() => {});
    }
  }

  function syncBarPlayPauseIcon() {
    const btn = document.querySelector("#rawshuffle-bar .rs-playpause");
    if (!btn) return;
    const video = getMainVideoElement();
    const playing = Boolean(video && !video.paused && !video.ended);
    const nextSym = playing ? "⏸" : "▶";
    if (btn.textContent !== nextSym) {
      btn.textContent = nextSym;
      btn.title = playing ? "Pause" : "Play";
      btn.setAttribute("aria-label", playing ? "Pause" : "Play");
    }
  }

  function togglePlayPause() {
    const video = getMainVideoElement();
    if (!video) return;
    if (video.paused) {
      window.__rsUserPaused = false;
      video.play().catch(() => {});
    } else {
      window.__rsUserPaused = true;
      lastUserPauseAt = Date.now();
      clearPendingAutoplay();
      video.pause();
      silenceGhostVideos(video);
    }
    syncBarPlayPauseIcon();
    syncNativeNowPlaying();
  }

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

  function isGhostOrPreviewVideo(el) {
    if (!el || typeof el.closest !== "function") return true;
    if (el.closest(INLINE_PREVIEW_SELECTOR)) return true;
    const mini = el.closest("ytd-miniplayer");
    if (mini && !mini.hasAttribute("active") && !isElementVisiblyRendered(mini)) return true;
    if (el.closest("[hidden]") && !isElementVisiblyRendered(el)) return true;
    return false;
  }

  function getMainVideoElement() {
    try {
      if (isYouTubeMusic) {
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

      if (isMobileYouTube) {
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

      // Pass 1: visibly rendered watch player or open Miniplayer
      for (const sel of desktopSels) {
        const v = document.querySelector(sel);
        if (v && !v.closest(INLINE_PREVIEW_SELECTOR) && isElementVisiblyRendered(v)) {
          return v;
        }
      }

      // Pass 2: backgrounded/minimized tab fallback
      const candidates = Array.from(document.querySelectorAll("video.html5-main-video, video")).filter(
        (v) => !v.closest(INLINE_PREVIEW_SELECTOR)
      );
      const playing = candidates.find((v) => !v.paused && !v.ended);
      if (playing) return playing;
      for (const sel of desktopSels) {
        const v = document.querySelector(sel);
        if (v && !isGhostOrPreviewVideo(v)) return v;
      }
      return candidates[0] || null;
    } catch (_) {
      return null;
    }
  }

  function silenceGhostVideos(keepVideo = null) {
    try {
      const mainVideo = keepVideo || getMainVideoElement();
      const mainPlaying = Boolean(mainVideo && !mainVideo.paused && !mainVideo.ended);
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
        // Only silence secondary non-preview videos if mainVideo is actively playing AND the other video is invisible!
        if (mainPlaying && !isElementVisiblyRendered(v)) {
          if (!v.muted) v.muted = true;
          if (!v.paused) {
            try { v.pause(); } catch (_) {}
          }
        }
      });
    } catch (_) {}
  }

  function findBestVideoForPiP() {
    const primary = getMainVideoElement();
    if (primary && primary.videoWidth > 0 && primary.videoHeight > 0) return primary;
    const all = Array.from(document.querySelectorAll("video")).filter((v) => !isGhostOrPreviewVideo(v));
    if (!all.length) return primary;
    const withFrames = all.find((v) => v.videoWidth > 0 && v.videoHeight > 0);
    return withFrames || primary || all[0];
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
      const video = getMainVideoElement();
      if (video) {
        if (video.muted) video.muted = false;
        if (video.volume === 0) video.volume = 1.0;
      }
      silenceGhostVideos(video);
    } catch (_) {}

    // Click YouTube's "Tap to unmute" overlay ONLY inside the active main watch player
    try {
      const playerScope =
        document.querySelector("ytd-watch-flexy:not([hidden]) #movie_player") ||
        document.querySelector("ytd-watch-grid:not([hidden]) #movie_player") ||
        document.querySelector("ytmusic-player") ||
        document.getElementById("movie_player");
      if (playerScope && !isGhostOrPreviewVideo(playerScope)) {
        const unmuteSelectors = [
          "button.ytp-unmute",
          ".ytp-unmute",
          'button[aria-label="Unmute"]',
          'button[aria-label="Tap to unmute"]',
          'button[aria-label*="Unmute" i]',
          ".ytm-mute-button"
        ];
        for (const sel of unmuteSelectors) {
          const el = playerScope.querySelector(sel);
          if (!el || isGhostOrPreviewVideo(el)) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            el.click();
            break;
          }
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
        const video = getMainVideoElement();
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
      const v = getMainVideoElement();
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
        if (isGhostOrPreviewVideo(btn)) continue;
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
      const video = getMainVideoElement();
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
          if (video.paused && !isLeftoverSkippedTrack(video)) {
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

  // True while <video> still holds the song a skip is leaving: it has ended, or still sits in
  // the last moments where the end-of-track skip paused it. A new track loads near 0:00, so
  // playing or rewinding this element would only replay the old song (play() on an ended
  // video starts it again from 0:00) until the slower SPA swap (e.g. WebView2) catches up.
  function isLeftoverSkippedTrack(video) {
    if (!video || !pendingAutoplay || pendingAutoplay.fromReload) return false;
    if (Date.now() > pendingAutoplay.expiresAt) return false;
    if (video.ended) return true;
    const d = video.duration;
    return Number.isFinite(d) && d > 3 && d - video.currentTime <= 1.5;
  }

  function enforceTrackStartZeroOnVideo(video) {
    if (!settings.enabled || !video || !pendingAutoplay) return;
    if (pendingAutoplay.fromReload) return;
    if (!pendingAutoplay.navConfirmed) return;
    if (isLeftoverSkippedTrack(video)) return;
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
    const video = getMainVideoElement();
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
      reportDiscordPresence(true);
    });

    video.addEventListener("play", () => {
      window.__rsUserPaused = false;
      if (settings.enabled && Date.now() - lastNavCompletedAt < 8000) {
        ensureUnmuted();
      }
      syncBarPlayPauseIcon();
      syncNativeNowPlaying();
      reportDiscordPresence(true);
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
      setTimeout(() => reportDiscordPresence(false), 350);
    });

    video.addEventListener("pause", () => {
      syncBarPlayPauseIcon();
      syncNativeNowPlaying();
      reportDiscordPresence(true);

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
            if (isUserPausedRecently() || !video.paused || video.ended || isLeftoverSkippedTrack(video)) return;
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
          const v = getMainVideoElement();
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
      if (event.source !== window || event.origin !== window.location.origin) return;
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
        setTimeout(() => reportDiscordPresence(false), 600);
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
    try {
      await api.storage.local.set({ enabled: newEnabled });
    } catch (_) {}
    await api.runtime.sendMessage({
      type: "UPDATE_SETTINGS",
      patch: { enabled: newEnabled }
    }).catch(() => {});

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
    const nextClassName = classes.join(" ");
    if (bar.className !== nextClassName) {
      bar.className = nextClassName;
    }

    let statusLabel = "";
    if (floating && isBarCollapsed) {
      statusLabel = curIdx >= 0 && total > 0 ? `#${formatNumber(curIdx + 1)}/${formatNumber(total)}` : "RS";
    } else if (isIndexing) {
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

    // Fast in-place text update when bar structure hasn't changed — prevents button hover flicker!
    const structureSig = [
      floating ? 1 : 0,
      compact ? 1 : 0,
      floating && isBarCollapsed ? 1 : 0,
      settings.enabled ? 1 : 0,
      total > 0 ? 1 : 0
    ].join("|");
    if (bar.dataset.rsStructure === structureSig && bar.childElementCount > 0) {
      const lbl = bar.querySelector(".rs-label");
      if (lbl && lbl.textContent !== statusLabel) {
        lbl.textContent = statusLabel;
      }
      syncBarPlayPauseIcon();
      return;
    }
    bar.dataset.rsStructure = structureSig;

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
      lbl.textContent = statusLabel;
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

        const curVidEl = getMainVideoElement();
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
      case "refresh-playlist": {
        const pid = getPlaylistIdFromUrl();
        if (pid) {
          indexFullPlaylist(pid, true);
        }
        break;
      }
      case "reset-bar-position":
        resetBarPosition(true);
        break;
    }
  }


  // -------------------------------------------------------------------------
  // Desktop Discord Rich Presence Reporter (YouTube & YouTube Music only)
  // -------------------------------------------------------------------------
  let lastRpcSentSig = "";
  let lastRpcSentAt = 0;
  let lastRpcSentPos = 0;
  let rpcReportInFlight = false;

  function requestTrackMetaFromBridge(timeoutMs = 350) {
    return new Promise((resolve) => {
      injectPageBridge();
      const requestId = `meta_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        window.removeEventListener("message", onMsg);
        resolve(null);
      }, timeoutMs);

      function onMsg(event) {
        if (event.source !== window || event.origin !== window.location.origin) return;
        const d = event.data;
        if (!d || d.type !== "RAWSHUFFLE_TRACK_META_DATA" || d.requestId !== requestId) return;
        if (done) return;
        done = true;
        clearTimeout(timer);
        window.removeEventListener("message", onMsg);
        resolve(d.meta || null);
      }

      window.addEventListener("message", onMsg);
      window.postMessage({ type: "RAWSHUFFLE_GET_TRACK_META", requestId }, window.location.origin);
    });
  }

  async function reportDiscordPresence(force = false) {
    if (window.__rawshuffleInLiveContainer || window.__rawshuffleInAndroidApp || isMobileYouTube) return;
    if (!settings.discordRpcEnabled) return;
    if (rpcReportInFlight) return;
    rpcReportInFlight = true;

    try {
      const meta = await requestTrackMetaFromBridge(350);
      const pid = getPlaylistIdFromUrl();
      const curIdx = getCurrentTrackIndex();
      const indexedTrack = curIdx >= 0 ? playlistTracks[curIdx] : null;

      if (!meta || !meta.videoId || !meta.isPlaying || meta.isAd) {
        if (lastRpcSentSig !== "IDLE" || force) {
          lastRpcSentSig = "IDLE";
          lastRpcSentAt = Date.now();
          api.runtime
            .sendMessage({
              type: "DISCORD_RPC_HEARTBEAT",
              payload: { isPlaying: false }
            })
            .catch(() => {});
        }
        return;
      }

      const title = meta.title || indexedTrack?.title || "";
      const artist = meta.artist || indexedTrack?.artist || indexedTrack?.channel || "";
      const album = meta.album || indexedTrack?.album || "";
      const thumbnail = meta.thumbnail || indexedTrack?.thumbnail || `https://i.ytimg.com/vi/${meta.videoId}/hqdefault.jpg`;
      const rawshuffleOnPlaylist = Boolean(settings.enabled && pid);
      const playlistTitle = pid ? getCurrentPlaylistTitle(pid) : "";
      let playlistIndex = pid && curIdx >= 0 ? curIdx + 1 : 0;
      let playlistTotal = pid && playlistTracks.length > 0 ? playlistTracks.length : 0;
      if (pid && playlistTotal === 0) {
        const fbPos = getFallbackPlaylistPosition();
        playlistIndex = fbPos.index;
        playlistTotal = fbPos.total;
      }

      const sig = [
        meta.platform,
        meta.videoId,
        title,
        artist,
        meta.channelName || "",
        meta.hasArtistBadge ? 1 : 0,
        meta.isTopicOrVevo ? 1 : 0,
        meta.attributedArtist || "",
        meta.attributedSong || "",
        meta.descriptionSnippet ? 1 : 0,
        meta.category || "",
        settings.discordShowPlaylistInfo ? `${playlistTitle}#${playlistIndex}/${playlistTotal}` : ""
      ].join("|");
      const now = Date.now();
      const prevVid = lastRpcSentSig ? lastRpcSentSig.split("|")[1] : "";
      const isNewVideo = meta.videoId !== prevVid;
      const expectedPos = lastRpcSentPos + (now - lastRpcSentAt) / 1000;
      const seekDrifted =
        !meta.isLive &&
        lastRpcSentSig === sig &&
        lastRpcSentAt > 0 &&
        Math.abs((meta.currentTime || 0) - expectedPos) > 4.0;

      if (!force && sig === lastRpcSentSig && !seekDrifted) {
        return;
      }

      lastRpcSentSig = sig;
      lastRpcSentAt = now;
      lastRpcSentPos = meta.currentTime || 0;

      if (isNewVideo && !isYouTubeMusic) {
        setTimeout(() => reportDiscordPresence(false), 1800);
      }

      api.runtime
        .sendMessage({
          type: "DISCORD_RPC_HEARTBEAT",
          payload: {
            ...meta,
            title,
            artist,
            album,
            thumbnail,
            rawshuffleActive: rawshuffleOnPlaylist,
            playlistId: pid || null,
            playlistTitle,
            playlistIndex,
            playlistTotal
          }
        })
        .catch(() => {});
    } finally {
      rpcReportInFlight = false;
    }
  }

  let lastTaskbarSentSig = "";
  let lastTaskbarSentAt = 0;

  async function reportTaskbarWidget(force = false) {
    if (window.__rawshuffleInLiveContainer || window.__rawshuffleInAndroidApp || isMobileYouTube) return;
    if (!settings.taskbarWidgetEnabled) return;
    try {
      const video = getMainVideoElement();
      const vid = getActiveVideoId();
      const curIdx = getCurrentTrackIndex();
      const indexedTrack = curIdx >= 0 ? playlistTracks[curIdx] : null;

      if (!video || !vid) {
        if (lastTaskbarSentSig !== "IDLE" || force) {
          lastTaskbarSentSig = "IDLE";
          lastTaskbarSentAt = Date.now();
          api.runtime.sendMessage({ type: "TASKBAR_HEARTBEAT", payload: null }).catch(() => {});
        }
        return;
      }

      const meta = await requestTrackMetaFromBridge(260);
      if (meta?.isAd) return;

      const title =
        meta?.title ||
        indexedTrack?.title ||
        document.querySelector("ytmusic-player-bar .title, ytd-watch-metadata h1 yt-formatted-string, h1.ytd-video-primary-info-renderer")?.textContent?.trim() ||
        document.title.replace(/\s*-\s*YouTube(\s+Music)?$/i, "").trim();
      if (!title) return;

      const artist =
        meta?.artist ||
        meta?.channelName ||
        indexedTrack?.artist ||
        indexedTrack?.channel ||
        document.querySelector("ytmusic-player-bar .byline, ytd-channel-name a")?.textContent?.trim() ||
        "";

      const curTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (meta?.duration || 0);
      const paused = Boolean(video.paused || video.ended);
      const isLive = Boolean(meta?.isLive);
      const isPip = Boolean(document.pictureInPictureElement || window.documentPictureInPicture?.window);
      const platform = isYouTubeMusic ? "ytmusic" : "youtube";

      const sig = `${platform}|${vid}|${title}|${artist}|${paused ? 1 : 0}|${isPip ? 1 : 0}|${settings.enabled ? 1 : 0}|${playlistTracks.length}`;
      const now = Date.now();
      if (!force && sig === lastTaskbarSentSig && now - lastTaskbarSentAt < 4500) {
        return;
      }
      lastTaskbarSentSig = sig;
      lastTaskbarSentAt = now;

      api.runtime
        .sendMessage({
          type: "TASKBAR_HEARTBEAT",
          payload: {
            platform,
            title,
            artist,
            trackId: vid,
            currentTime: curTime,
            duration,
            paused,
            isLive,
            isPip,
            enabled: Boolean(settings.enabled),
            playlistCount: playlistTracks.length
          }
        })
        .catch(() => {});
    } catch (_) {}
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

  if (api.storage?.onChanged) {
    api.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local" || !changes) return;
      let changed = false;
      let discordChanged = false;
      for (const [k, v] of Object.entries(changes)) {
        if (v && "newValue" in v) {
          settings[k] = v.newValue;
          changed = true;
          if (k.startsWith("discord")) discordChanged = true;
          if (k.startsWith("taskbar")) {
            lastTaskbarSentSig = "";
            setTimeout(() => reportTaskbarWidget(true), 80);
          }
        }
      }
      if (changed) {
        syncCustomHotkeyListener();
        if (discordChanged) {
          lastRpcSentSig = "";
          reportDiscordPresence(true);
        }
        if (settings.enabled) {
          killYouTubeNativeShuffle();
          const pid = getPlaylistIdFromUrl();
          if (pid && playlistTracks.length === 0) indexFullPlaylist(pid);
        }
        renderUI();
      }
    });
  }

  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "SETTINGS_CHANGED") {
      settings = { ...settings, ...msg.settings };
      if (typeof msg.companionConnected === "boolean") {
        companionConnected = msg.companionConnected;
      }
      syncCustomHotkeyListener();
      lastRpcSentSig = "";
      reportDiscordPresence(true);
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

    if (msg?.type === "GET_PLAYLIST_TRACKS") {
      const tracks = playlistTracks.map((t, i) => ({
        index: i,
        id: t.videoId || "",
        title: t.title || "Untitled",
        artist: t.artist || t.channel || "",
        duration: t.durationText || ""
      }));
      sendResponse({ tracks });
      return;
    }

    if (msg?.type === "RAWSHUFFLE_PLAY_TRACK") {
      let targetIdx = typeof msg.index === "number" ? msg.index : -1;
      if ((targetIdx < 0 || targetIdx >= playlistTracks.length) && msg.trackId) {
        targetIdx = playlistTracks.findIndex((t) => t.videoId === msg.trackId);
      }
      if (targetIdx >= 0 && targetIdx < playlistTracks.length) {
        syncManualTrackToHistory();
        jumpToTrackIndex(targetIdx, true);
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
        currentPlaylistTitle = "";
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
      currentPlaylistTitle = "";
      playlistTracks = [];
    }

    attachVideoListeners();
    enforceAutoplayIfFlagged();
    renderUI();
  }

  async function readInitialSettings() {
    let localStored = null;
    try {
      const raw = await api.storage.local.get(null);
      if (raw && typeof raw === "object") {
        localStored = raw;
      }
    } catch (_) {}

    // Apply storage.local immediately so page reloads never wait on a cold MV3 background wake
    if (localStored) {
      settings = { ...settings, ...localStored };
    }

    // Request background settings & companion state with a short timeout so init() can never hang
    const msgRes = await Promise.race([
      api.runtime.sendMessage({ type: "GET_SETTINGS" }).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 1500))
    ]);

    if (msgRes?.settings && typeof msgRes.settings === "object") {
      settings = { ...settings, ...msgRes.settings };
      if (localStored && typeof localStored.enabled === "boolean") {
        settings.enabled = localStored.enabled;
      }
    }
    if (typeof msgRes?.companionConnected === "boolean") {
      companionConnected = msgRes.companionConnected;
    }
  }

  async function init() {
    injectPageBridge();
    await readInitialSettings();
    syncCustomHotkeyListener();

    // Immediately render active bar & sync green toolbar badge before playlist indexing finishes
    if (getPlaylistIdFromUrl()) {
      renderUI();
    }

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
        const v = getMainVideoElement();
        if (v && !v.paused && !v.ended) {
          sessionStorage.setItem(
            AUTOPLAY_FLAG_KEY,
            JSON.stringify({ ts: Date.now(), videoId: getActiveVideoId() || null, fromReload: true })
          );
        }
      } catch (_) {}
    };

    window.addEventListener("beforeunload", () => {
      persistPlayingStateBeforeReload();
      if (settings.discordRpcEnabled) {
        api.runtime.sendMessage({ type: "DISCORD_RPC_HEARTBEAT", payload: { isPlaying: false } }).catch(() => {});
      }
      if (settings.taskbarWidgetEnabled) {
        api.runtime.sendMessage({ type: "TASKBAR_HEARTBEAT", payload: null }).catch(() => {});
      }
    });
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
      silenceGhostVideos();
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
      reportDiscordPresence(false);
      reportTaskbarWidget(false);
    }, 1500);

    setInterval(() => {
      if (!settings.enabled || isNavigating || !getPlaylistIdFromUrl()) return;
      const video = getMainVideoElement();
      if (!video || video.loop) return;
      if (video.ended || (video.duration > 3 && !video.paused && video.duration - video.currentTime <= 1.2)) {
        triggerEndOfTrackShuffle(video);
      }
    }, 300);
  }

  init();
})();
