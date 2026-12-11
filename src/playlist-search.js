/**
 * RawShuffle Instant Playlist Search Overlay
 * - Shared across YouTube and Spotify Web content scripts.
 * - Searches 100% of loaded playlist tracks in memory across title, artist,
 *   YouTube channel/uploader, album, and #trackNumber.
 * - Full keyboard navigation (ArrowUp/ArrowDown/Enter/Escape) with key isolation so
 *   YouTube/Spotify page shortcuts never fire while typing.
 * - Zero innerHTML usage (safe DOM construction only).
 */
(() => {
  if (window.RawShuffleSearch) return;

  const MAX_VISIBLE = 80;
  let activeOverlay = null;
  let activeKeyHandler = null;

  function normalizeText(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  function formatNum(n) {
    return typeof n === "number" ? n.toLocaleString() : String(n);
  }

  function close() {
    if (activeKeyHandler) {
      window.removeEventListener("keydown", activeKeyHandler, true);
      activeKeyHandler = null;
    }
    if (activeOverlay) {
      activeOverlay.remove();
      activeOverlay = null;
    }
  }

  function isOpen() {
    return Boolean(activeOverlay && document.body.contains(activeOverlay));
  }

  function scoreTrack(entry, queryNorm, terms, numQuery) {
    if (numQuery !== null) {
      const posStr = String(entry.displayIndex);
      if (posStr === numQuery) return 1000;
      if (posStr.startsWith(numQuery)) return 700;
      if (posStr.includes(numQuery)) return 400;
      return -1;
    }

    if (!queryNorm) return 1;

    for (const term of terms) {
      if (!entry.haystack.includes(term)) return -1;
    }

    if (entry.titleNorm === queryNorm || entry.artistNorm === queryNorm) return 1000;
    if (entry.titleNorm.startsWith(queryNorm)) return 900;
    if (entry.artistNorm && entry.artistNorm.startsWith(queryNorm)) return 860;
    if (entry.titleNorm.includes(queryNorm)) return 750;
    if (entry.artistNorm && entry.artistNorm.includes(queryNorm)) return 720;
    if (entry.haystack.includes(queryNorm)) return 550;
    return 350;
  }

  function open({ platform = "Playlist", tracks = [], currentIndex = -1, onSelect }) {
    close();

    if (!Array.isArray(tracks) || tracks.length === 0) {
      return false;
    }

    const indexed = tracks.map((t, i) => {
      const displayIndex = i + 1;
      const rawTitle = t?.name || t?.title || "Untitled Track";
      const artist = (t?.artist || "").trim();
      const channel = (t?.channel || "").trim();
      const album = (t?.album || "").trim();

      // Clean subtitle: prefer artist/channel, avoid repeating if already in rawTitle verbatim
      const subtitle = artist || channel || "";
      const titleNorm = normalizeText(rawTitle);
      const artistNorm = normalizeText(`${artist} ${channel}`);
      const haystack = normalizeText(
        `${displayIndex} #${displayIndex} ${rawTitle} ${t?.title || ""} ${artist} ${channel} ${album}`
      );

      return {
        idx: i,
        displayIndex,
        displayTitle: rawTitle,
        subtitle,
        titleNorm,
        artistNorm,
        haystack
      };
    });

    const backdrop = document.createElement("div");
    backdrop.id = "rawshuffle-search-backdrop";

    const modal = document.createElement("div");
    modal.id = "rawshuffle-search-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-label", "Search playlist tracks");

    const header = document.createElement("div");
    header.className = "rs-search-header";

    const searchIcon = document.createElement("span");
    searchIcon.className = "rs-search-icon";
    searchIcon.setAttribute("aria-hidden", "true");
    searchIcon.textContent = "🔍";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "rs-search-input";
    input.placeholder = `Search ${formatNum(tracks.length)} songs by title, artist, channel, or #number…`;
    input.autocomplete = "off";
    input.spellcheck = false;

    const countBadge = document.createElement("span");
    countBadge.className = "rs-search-count";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "rs-search-close";
    closeBtn.title = "Close search (Esc)";
    closeBtn.textContent = "✕";

    header.appendChild(searchIcon);
    header.appendChild(input);
    header.appendChild(countBadge);
    header.appendChild(closeBtn);

    const listEl = document.createElement("div");
    listEl.className = "rs-search-results";
    listEl.setAttribute("role", "listbox");

    const footerEl = document.createElement("div");
    footerEl.className = "rs-search-footer";

    modal.appendChild(header);
    modal.appendChild(listEl);
    modal.appendChild(footerEl);
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
    activeOverlay = backdrop;

    let visibleMatches = [];
    let selectedPos = 0;

    function selectTrack(trackIdx) {
      close();
      if (typeof onSelect === "function") {
        onSelect(trackIdx);
      }
    }

    function updateHighlight() {
      const rows = listEl.querySelectorAll(".rs-search-row");
      rows.forEach((row, i) => {
        const active = i === selectedPos;
        row.classList.toggle("is-selected", active);
        if (active) {
          row.scrollIntoView({ block: "nearest" });
        }
      });
    }

    function renderResults() {
      const raw = input.value || "";
      const trimmed = raw.trim();
      const numMatch = trimmed.match(/^#(\d+)$/);
      const numQuery = numMatch ? numMatch[1] : null;
      const queryNorm = normalizeText(trimmed);
      const terms = queryNorm ? queryNorm.split(/\s+/).filter(Boolean) : [];

      let matches;
      if (!trimmed) {
        matches = indexed.map((entry) => ({ entry, score: 1 }));
      } else {
        matches = [];
        for (const entry of indexed) {
          const s = scoreTrack(entry, queryNorm, terms, numQuery);
          if (s >= 0) matches.push({ entry, score: s });
        }
        matches.sort((a, b) => b.score - a.score || a.entry.idx - b.entry.idx);
      }

      const totalMatched = matches.length;
      visibleMatches = matches.slice(0, MAX_VISIBLE);
      selectedPos = 0;

      countBadge.textContent = trimmed
        ? `${formatNum(totalMatched)} match${totalMatched === 1 ? "" : "es"}`
        : `${formatNum(tracks.length)} songs`;

      listEl.textContent = "";

      if (visibleMatches.length === 0) {
        const empty = document.createElement("div");
        empty.className = "rs-search-empty";
        empty.textContent = `No songs matching "${trimmed}" in this playlist.`;
        listEl.appendChild(empty);
      } else {
        const frag = document.createDocumentFragment();
        visibleMatches.forEach(({ entry }, pos) => {
          const row = document.createElement("button");
          row.type = "button";
          row.className = "rs-search-row";
          if (pos === 0) row.classList.add("is-selected");
          if (entry.idx === currentIndex) row.classList.add("is-playing");
          row.setAttribute("role", "option");

          const numSpan = document.createElement("span");
          numSpan.className = "rs-search-num";
          numSpan.textContent = `#${formatNum(entry.displayIndex)}`;

          const textWrap = document.createElement("span");
          textWrap.className = "rs-search-text";

          const titleSpan = document.createElement("span");
          titleSpan.className = "rs-search-title";
          titleSpan.textContent = entry.displayTitle;
          textWrap.appendChild(titleSpan);

          if (entry.subtitle) {
            const subSpan = document.createElement("span");
            subSpan.className = "rs-search-sub";
            subSpan.textContent = entry.subtitle;
            textWrap.appendChild(subSpan);
          }

          row.appendChild(numSpan);
          row.appendChild(textWrap);

          if (entry.idx === currentIndex) {
            const playingPill = document.createElement("span");
            playingPill.className = "rs-search-now";
            playingPill.textContent = "Playing";
            row.appendChild(playingPill);
          }

          row.addEventListener("mouseenter", () => {
            selectedPos = pos;
            updateHighlight();
          });

          row.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            selectTrack(entry.idx);
          });

          frag.appendChild(row);
        });
        listEl.appendChild(frag);
      }

      if (totalMatched > MAX_VISIBLE) {
        footerEl.textContent = `Showing top ${MAX_VISIBLE} of ${formatNum(totalMatched)} matches · ↑↓ to navigate · Enter to play · Esc to close`;
      } else {
        footerEl.textContent = "↑↓ to navigate · Enter to jump straight to song · Esc to close";
      }
    }

    activeKeyHandler = (e) => {
      if (!isOpen()) return;

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        close();
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (visibleMatches.length > 0) {
          selectedPos = (selectedPos + 1) % visibleMatches.length;
          updateHighlight();
        }
        return;
      }

      if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (visibleMatches.length > 0) {
          selectedPos = (selectedPos - 1 + visibleMatches.length) % visibleMatches.length;
          updateHighlight();
        }
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (visibleMatches[selectedPos]) {
          selectTrack(visibleMatches[selectedPos].entry.idx);
        }
        return;
      }

      e.stopPropagation();
    };

    window.addEventListener("keydown", activeKeyHandler, true);
    input.addEventListener("keyup", (e) => e.stopPropagation());
    input.addEventListener("keypress", (e) => e.stopPropagation());
    input.addEventListener("input", renderResults);

    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      close();
    });

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close();
    });

    renderResults();
    setTimeout(() => input.focus(), 10);
    return true;
  }

  window.RawShuffleSearch = {
    open,
    close,
    isOpen
  };
})();
