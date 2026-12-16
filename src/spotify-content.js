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

  const api = typeof browser !== "undefined" ? browser : chrome;
  const SESSION_KEY_PREFIX = "rawshuffle_sp_state_v3_";
  const BAR_POS_STORAGE_KEY = "rawshuffle_sp_bar_pos_v1";

  let settings = {
    enabled: false,
    autoDisableYtShuffle: true,
    reduceRepeats: false,
    lavaRandEnabled: false,
    spotifyEnabled: false,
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

      window.postMessage({ type, reqId, ...payload }, window.location.origin);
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
    if (event.source !== window || event.origin !== window.location.origin) return;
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

  function renderUI() {
    const col = parseCollectionFromUrl();
    window.postMessage(
      {
        type: "RAWSHUFFLE_SP_MEDIA_SESSION_STATE",
        active: Boolean(settings.enabled && settings.spotifyEnabled && col)
      },
      window.location.origin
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

    const nextClassName = `rawshuffle-floating rawshuffle-spotify-floating ${settings.enabled ? "is-active" : "is-inactive"}`;
    if (bar.className !== nextClassName) {
      bar.className = nextClassName;
    }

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
      statusLabel = `RawShuffle Active · ${posText}`;
    } else {
      statusLabel = `RawShuffle Off · ${total > 0 ? `${formatNumber(total)} songs ready` : "Click to turn on"}`;
    }

    const structureSig = `${settings.enabled ? 1 : 0}|${total > 0 ? 1 : 0}`;
    if (bar.dataset.rsStructure === structureSig && bar.childElementCount > 0) {
      const lbl = bar.querySelector(".rs-label");
      if (lbl && lbl.textContent !== statusLabel) {
        lbl.textContent = statusLabel;
      }
      return;
    }
    bar.dataset.rsStructure = structureSig;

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
      case "refresh-playlist": {
        const col = currentCollection || parseCollectionFromUrl();
        if (col) {
          indexFullCollection(col, true);
        }
        break;
      }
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
      reportSpotifyTaskbarWidget(true);
      sendResponse({ ok: true });
      return;
    }

    if (msg?.type === "RAWSHUFFLE_COMMAND") {
      runSpotifyControlCommand(msg.command);
      sendResponse({ ok: true });
      return;
    }

    if (msg?.type === "GET_PLAYLIST_TRACKS") {
      const tracks = playlistTracks.map((t, i) => ({
        index: i,
        id: t.trackId || t.uri || "",
        title: t.title || "Untitled",
        artist: t.artist || "",
        duration: t.durationText || ""
      }));
      sendResponse({ tracks });
      return;
    }

    if (msg?.type === "RAWSHUFFLE_PLAY_TRACK") {
      let targetIdx = typeof msg.index === "number" ? msg.index : -1;
      if ((targetIdx < 0 || targetIdx >= playlistTracks.length) && msg.trackId) {
        targetIdx = playlistTracks.findIndex((t) => t.trackId === msg.trackId || t.uri === msg.trackId);
      }
      const chosen = targetIdx >= 0 ? playlistTracks[targetIdx] : null;
      if (chosen) {
        syncManualTrackToHistory();
        const curIdx = getCurrentTrackIndex();
        if (curIdx >= 0 && historyStack.length === 0) {
          recordTrackInHistory(curIdx, false);
        }
        jumpToTrack(chosen, targetIdx).then((ok) => {
          if (ok) recordTrackInHistory(targetIdx, false);
        });
      }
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

  if (api.storage?.onChanged) {
    api.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local" || !changes) return;
      let changed = false;
      for (const [k, v] of Object.entries(changes)) {
        if (v && "newValue" in v) {
          settings[k] = v.newValue;
          changed = true;
        }
      }
      if (changed) {
        syncSpotifyCustomHotkeys();
        if (settings.enabled && settings.spotifyEnabled) {
          killSpotifyNativeShuffle();
          const col = parseCollectionFromUrl();
          if (col && !playlistTracks.length) indexFullCollection(col, false);
        }
        renderUI();
      }
    });
  }

  let lastSpTaskbarSig = "";
  let lastSpTaskbarAt = 0;

  function reportSpotifyTaskbarWidget(force = false) {
    if (!settings.taskbarWidgetEnabled || !settings.spotifyEnabled) return;
    try {
      const np = getNowPlayingInfo();
      const title = np.title || "";
      if (!title) {
        if (lastSpTaskbarSig !== "IDLE" || force) {
          lastSpTaskbarSig = "IDLE";
          lastSpTaskbarAt = Date.now();
          api.runtime.sendMessage({ type: "TASKBAR_HEARTBEAT", payload: null }).catch(() => {});
        }
        return;
      }
      const ppBtn = document.querySelector('button[data-testid="control-button-playpause"]');
      const ppLabel = (ppBtn?.getAttribute("aria-label") || "").toLowerCase();
      const paused = ppLabel ? ppLabel.includes("play") && !ppLabel.includes("pause") : !np.isPlaying;
      const curTime = Number.isFinite(np.positionSec) ? np.positionSec : 0;
      const duration = Number.isFinite(np.durationSec) ? np.durationSec : 0;

      const sig = `spotify|${np.trackId || title}|${title}|${np.artist || ""}|${paused ? 1 : 0}|${settings.enabled ? 1 : 0}|${playlistTracks.length}`;
      const now = Date.now();
      if (!force && sig === lastSpTaskbarSig && now - lastSpTaskbarAt < 4500) {
        return;
      }
      lastSpTaskbarSig = sig;
      lastSpTaskbarAt = now;

      api.runtime
        .sendMessage({
          type: "TASKBAR_HEARTBEAT",
          payload: {
            platform: "spotify",
            title,
            artist: np.artist || "",
            trackId: np.trackId || "",
            currentTime: curTime,
            duration,
            paused,
            isLive: false,
            enabled: Boolean(settings.enabled),
            playlistCount: playlistTracks.length
          }
        })
        .catch(() => {});
    } catch (_) {}
  }

  window.addEventListener("beforeunload", () => {
    if (settings.taskbarWidgetEnabled) {
      api.runtime.sendMessage({ type: "TASKBAR_HEARTBEAT", payload: null }).catch(() => {});
    }
  });

  async function init() {
    try {
      const localAll = await api.storage.local.get(null);
      if (localAll && typeof localAll === "object") {
        settings = { ...settings, ...localAll };
      }
    } catch (_) {}
    try {
      const msgRes = await Promise.race([
        api.runtime.sendMessage({ type: "GET_SETTINGS" }).catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 1500))
      ]);
      if (msgRes?.settings) {
        settings = { ...settings, ...msgRes.settings };
      }
      if (typeof msgRes?.companionConnected === "boolean") {
        companionConnected = msgRes.companionConnected;
      }
    } catch (_) {}
    syncSpotifyCustomHotkeys();

    window.postMessage({ type: "RAWSHUFFLE_SP_PING" }, window.location.origin);
    await handleUrlChange();

    setInterval(() => {
      if (window.location.href !== lastUrl) {
        lastUrl = window.location.href;
        handleUrlChange();
      }
      tickPlaybackMonitor();
      syncSpotifyPlayPauseIcon();
      reportSpotifyTaskbarWidget(false);
    }, 500);
  }

  init();
})();
