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
        window.postMessage({ _fromBridge: true, type: "RAWSHUFFLE_SP_MEDIA_SESSION_ACTION", action }, window.location.origin);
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
            window.location.origin
          );
        } else if (isPrev) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          window.postMessage(
            { _fromBridge: true, type: "RAWSHUFFLE_SP_MEDIA_SESSION_ACTION", action: "previoustrack" },
            window.location.origin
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
      window.location.origin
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
      window.location.origin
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
        window.location.origin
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
    if (event.source !== window || event.origin !== window.location.origin) return;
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
        window.location.origin
      );
      return;
    }

    if (msg.type === "RAWSHUFFLE_SP_PLAY_TRACK") {
      const res = await playTrackViaApi(msg);
      window.postMessage(
        { _fromBridge: true, type: "RAWSHUFFLE_SP_PLAY_TRACK_RESULT", reqId: msg.reqId, ...res },
        window.location.origin
      );
      return;
    }

    if (msg.type === "RAWSHUFFLE_SP_DISABLE_SHUFFLE") {
      const res = await disableShuffleViaApi();
      window.postMessage(
        { _fromBridge: true, type: "RAWSHUFFLE_SP_DISABLE_SHUFFLE_RESULT", reqId: msg.reqId, ...res },
        window.location.origin
      );
    }
  });
})();
