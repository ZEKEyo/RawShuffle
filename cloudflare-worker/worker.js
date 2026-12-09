/**
 * Optional Cloudflare Worker for RawShuffle Lava Lamp Randomness.
 * Cloudflare's edge runtime seeds crypto.getRandomValues() using Cloudflare's
 * LavaRand (wall of lava lamps) + hardware entropy.
 */
export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, OPTIONS"
        }
      });
    }

    const bytes = new Uint8Array(64);
    crypto.getRandomValues(bytes);

    return new Response(
      JSON.stringify({
        source: "cloudflare-lavarand-worker",
        bytes: Array.from(bytes)
      }),
      {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*"
        }
      }
    );
  }
};
