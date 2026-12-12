(() => {
  const api = typeof browser !== "undefined" ? browser : chrome;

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
    if (document.getElementById("rawshuffle-page-bridge")) return;
    const s = document.createElement("script");
    s.id = "rawshuffle-page-bridge";
    s.src = api.runtime.getURL("page-bridge.js");
    (document.head || document.documentElement).appendChild(s);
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

    if (settings.enabled || total > 0) {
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

  init();
})();
