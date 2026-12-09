/**
 * RawShuffle Page Bridge (runs in YouTube page context)
 * Uses window.postMessage (works across both Chrome and Firefox isolated worlds)
 * to trigger YouTube's built-in SPA navigation without reloading the tab.
 */
(() => {
  if (window.__rawshuffleBridgeReady) return;
  window.__rawshuffleBridgeReady = true;

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.type !== "RAWSHUFFLE_SPA_NAVIGATE") return;

    const { videoId, playlistId, index } = data;
    if (!videoId || !playlistId) return;

    const url = `/watch?v=${encodeURIComponent(videoId)}&list=${encodeURIComponent(playlistId)}&index=${index}`;

    try {
      const ytdApp = document.querySelector("ytd-app");
      if (ytdApp) {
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

        ytdApp.dispatchEvent(
          new CustomEvent("yt-navigate", {
            bubbles: true,
            composed: true,
            detail: { endpoint }
          })
        );
        return;
      }
    } catch (_) {}

    // Fallback if ytd-app is unavailable (e.g. YouTube Music)
    window.location.assign(`https://${window.location.host}${url}`);
  });
})();
