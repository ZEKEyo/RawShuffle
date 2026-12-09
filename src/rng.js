/**
 * RawShuffle RNG Engine
 * - Mathematically unbiased integer selection via Web Crypto CSPRNG + rejection sampling.
 * - Optional XOR-mixing with external Cloudflare LavaRand entropy bytes.
 * - Never picks the same track back-to-back (when playlist size > 1).
 * - Optional session repeat reduction (OFF by default).
 */
(() => {
  const MAX_UINT32 = 0x100000000;

  function nextUint32(lavaPool) {
    const localBuf = new Uint32Array(1);
    crypto.getRandomValues(localBuf);
    let val = localBuf[0];

    if (Array.isArray(lavaPool) && lavaPool.length >= 4) {
      const b0 = lavaPool.shift() & 0xff;
      const b1 = lavaPool.shift() & 0xff;
      const b2 = lavaPool.shift() & 0xff;
      const b3 = lavaPool.shift() & 0xff;
      const lavaUint32 = (((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0);
      val = (val ^ lavaUint32) >>> 0;
    }
    return val;
  }

  function randomInt(maxExclusive, lavaPool) {
    if (maxExclusive <= 1) return 0;
    const limit = Math.floor(MAX_UINT32 / maxExclusive) * maxExclusive;
    let r;
    do {
      r = nextUint32(lavaPool);
    } while (r >= limit);
    return r % maxExclusive;
  }

  function randomFloat(lavaPool) {
    const high = nextUint32(lavaPool) >>> 5;
    const low = nextUint32(lavaPool) >>> 6;
    return (high * 67108864 + low) / 9007199254740992;
  }

  function pickNextIndex({
    totalCount,
    currentIndex = -1,
    reduceRepeats = false,
    playCounts = {},
    tracks = [],
    lavaPool = null
  }) {
    if (totalCount <= 0) return { index: -1, entropySource: "Device Random" };
    if (totalCount === 1) return { index: 0, entropySource: "Single Track" };

    const usedLava = Array.isArray(lavaPool) && lavaPool.length >= 4;
    const entropySource = usedLava ? "Lava Lamp + Device" : "True Random";

    const candidates = [];
    for (let i = 0; i < totalCount; i++) {
      if (i !== currentIndex) candidates.push(i);
    }

    if (!reduceRepeats) {
      const chosenPos = randomInt(candidates.length, lavaPool);
      return { index: candidates[chosenPos], entropySource };
    }

    const DECAY = 0.25;
    let totalWeight = 0;
    const weights = new Float64Array(candidates.length);

    for (let i = 0; i < candidates.length; i++) {
      const idx = candidates[i];
      const vid = tracks[idx]?.videoId || String(idx);
      const plays = playCounts[vid] || 0;
      const w = Math.pow(DECAY, plays);
      weights[i] = w;
      totalWeight += w;
    }

    let threshold = randomFloat(lavaPool) * totalWeight;
    for (let i = 0; i < candidates.length; i++) {
      threshold -= weights[i];
      if (threshold <= 0) {
        return { index: candidates[i], entropySource };
      }
    }

    return { index: candidates[candidates.length - 1], entropySource };
  }

  window.RawShuffleRNG = {
    randomInt,
    randomFloat,
    pickNextIndex
  };
})();
