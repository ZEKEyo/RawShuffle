import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType } from "@utils/types";
import { findStore, findStoreLazy } from "@webpack";
import { UserStore } from "@webpack/common";

interface Activity {
    type?: number;
    name?: string;
    application_id?: string;
    session_id?: string;
    created_at?: number;
    details?: string;
    state?: string;
    assets?: { large_image?: string; large_text?: string; small_image?: string; small_text?: string };
    timestamps?: { start?: number; end?: number };
    buttons?: unknown[];
}

const RAWSHUFFLE_APP_IDS = new Set([
    "1581646881447223368", // RawShuffle YouTube
    "1581646950430675119"  // RawShuffle YouTube Music
]);

const settings = definePluginSettings({
    mobileCarouselSongTitle: {
        type: OptionType.BOOLEAN,
        description: "Show 'Song - Artist' on Discord Mobile's Messages activity carousel to match Spotify's medium card (also changes the full profile header to 'Listening to Song - Artist').",
        default: true
    }
});

interface RunningGame {
    id?: string;
    name?: string;
    exePath?: string;
    pid?: number;
}

const RunningGameStore = findStoreLazy("RunningGameStore") as {
    getRunningGames?: () => RunningGame[];
    getVisibleRunningGames?: () => RunningGame[];
};

let lastGameActivity: Activity | null = null;
let lastRawShuffleTrackSig = "";
let lastRawShuffleTrackCreatedAt = 0;
let webpackPatchHits = 0;

// Keep stable per-store memoized output references so React 18 useSyncExternalStore never thrashes
const memoByKey = new Map<string, { sig: string; list: Activity[] }>();
const restores: Array<() => void> = [];

function normalizeName(s?: string): string {
    return String(s || "").trim().toLowerCase();
}

function isGameStillRunning(gameActivity: Activity): boolean {
    try {
        const running = RunningGameStore?.getRunningGames?.();
        if (!Array.isArray(running) || running.length === 0) return false;
        const targetId = gameActivity.application_id ? String(gameActivity.application_id) : "";
        const targetName = normalizeName(gameActivity.name);
        return running.some((g) => {
            if (!g) return false;
            if (targetId && g.id && String(g.id) === targetId) return true;
            if (targetName && g.name && normalizeName(g.name) === targetName) return true;
            return false;
        });
    } catch {
        return false;
    }
}

function activityRank(type?: number): number {
    // 0 = Playing (games) ALWAYS first, 1 = Streaming, 5 = Competing, 3 = Watching, 2 = Listening last
    if (type === 0) return 0;
    if (type === 1) return 1;
    if (type === 5) return 2;
    if (type === 3) return 3;
    if (type === 2) return 4;
    if (type === 4) return 5; // Custom status
    return 6;                 // Hang status / other
}

function isRawShuffleListening(a?: Activity): boolean {
    if (!a || a.type !== 2) return false;
    if (a.application_id && RAWSHUFFLE_APP_IDS.has(String(a.application_id))) return true;
    if (a.assets?.small_text === "via RawShuffle") return true;
    return false;
}

function applyMobileCarouselName(a: Activity): Activity {
    if (!isRawShuffleListening(a)) return a;
    const details = String(a.details || "").trim();
    const state = String(a.state || "").trim();

    // Bump created_at on every real track change (matches native Spotify's per-song created_at
    // so Discord Mobile's Messages activity carousel recognizes a new song instead of reusing
    // the cached card from the first track on the same IPC pipe)
    const trackSig = `${a.application_id ?? ""}|${details}|${state}|${a.assets?.large_image ?? ""}`;
    if (trackSig !== lastRawShuffleTrackSig) {
        lastRawShuffleTrackSig = trackSig;
        lastRawShuffleTrackCreatedAt = Date.now();
    }

    let nextName = a.name;
    if (settings.store.mobileCarouselSongTitle && details) {
        let formatted = details;
        if (
            state &&
            state !== "YouTube" &&
            state !== "YouTube Music" &&
            state.toLowerCase() !== details.toLowerCase()
        ) {
            formatted = `${details} - ${state}`;
        }
        if (formatted.length > 128) {
            formatted = formatted.slice(0, 127).trimEnd() + "…";
        }
        nextName = formatted;
    }

    const nextCreatedAt = lastRawShuffleTrackCreatedAt || a.created_at;
    if (a.name === nextName && a.created_at === nextCreatedAt) return a;
    return { ...a, name: nextName, created_at: nextCreatedAt };
}

function buildSig(list: Activity[]): string {
    return list
        .map((a) => `${a?.type ?? ""}|${a?.application_id ?? ""}|${a?.name ?? ""}|${a?.details ?? ""}|${a?.state ?? ""}|${a?.assets?.large_image ?? ""}|${a?.assets?.large_text ?? ""}|${a?.created_at ?? ""}|${a?.timestamps?.start ?? ""}`)
        .join(";;");
}

function prioritizeList(activities: Activity[], cacheKey: string): Activity[] {
    if (!Array.isArray(activities)) return activities;

    let working = activities;

    // Track active Playing (type 0) game activity; retain it if Discord momentarily drops it
    // while RunningGameStore still reports the game process open (clears immediately on game exit)
    const currentGame = working.find((a) => a && a.type === 0);
    if (currentGame) {
        lastGameActivity = currentGame;
    } else if (lastGameActivity) {
        if (working.length > 0 && isGameStillRunning(lastGameActivity)) {
            working = [lastGameActivity, ...working];
        } else if (!isGameStillRunning(lastGameActivity)) {
            lastGameActivity = null;
        }
    }

    // Optionally format RawShuffle Listening activity.name as "Song - Artist" so Discord Mobile's
    // Messages activity carousel matches Spotify's medium card layout
    let renamed = false;
    const formatted = working.map((a) => {
        const next = applyMobileCarouselName(a);
        if (next !== a) renamed = true;
        return next;
    });
    if (renamed) {
        working = formatted;
    }

    if (working.length < 2) {
        const sig = buildSig(working);
        const prev = memoByKey.get(cacheKey);
        if (prev && prev.sig === sig && prev.list.length === working.length) {
            return prev.list;
        }
        memoByKey.set(cacheKey, { sig, list: working });
        return working;
    }

    let alreadySorted = true;
    for (let i = 1; i < working.length; i++) {
        if (activityRank(working[i - 1]?.type) > activityRank(working[i]?.type)) {
            alreadySorted = false;
            break;
        }
    }

    const sorted = alreadySorted
        ? working
        : [...working].sort((a, b) => activityRank(a?.type) - activityRank(b?.type));

    const sig = buildSig(sorted);
    const prev = memoByKey.get(cacheKey);
    if (prev && prev.sig === sig && prev.list.length === sorted.length) {
        return prev.list;
    }
    memoByKey.set(cacheKey, { sig, list: sorted });
    return sorted;
}

function pickPrimaryNonCustom(list: Activity[]): Activity | undefined {
    if (!Array.isArray(list) || !list.length) return undefined;
    // Skip Custom Status (4) & Hang Status (6) just like Discord's getPrimaryActivity
    return list.find((a) => a && a.type !== 4 && a.type !== 6) || list[0];
}

function wrapStoreMethod(storeName: string, methodName: string, wrapperFactory: (orig: Function, store: any) => Function): boolean {
    try {
        const store: any = findStore(storeName);
        if (!store || typeof store[methodName] !== "function") return false;
        const orig: Function = store[methodName];
        const wrapped = wrapperFactory(orig, store);
        store[methodName] = wrapped;
        restores.push(() => {
            try {
                if (store[methodName] === wrapped) {
                    store[methodName] = orig;
                }
            } catch {}
        });
        return true;
    } catch {
        return false;
    }
}

export default definePlugin({
    name: "ActivityPriority",
    description: "Keeps running games (Playing) pinned ahead of Listening activities (YouTube/YT Music RPC) and formats RawShuffle's mobile Messages carousel as 'Song - Artist'.",
    authors: [{ name: "ZEKEyo", id: 0n }],
    settings,

    // Layer 1: Exact unique LocalActivityStore anchor (same anchor used by Vencord's IgnoreActivities)
    // Sorts the internal activity array BEFORE SelfPresenceStore sends PRESENCE_UPDATE to Discord's Gateway!
    patches: [
        {
            find: '="LocalActivityStore",',
            replacement: [
                {
                    match: /HANG_STATUS.+?(?=!\i\(\)\(\i,\i\)&&)(?<=(\i)\.push.+?)/,
                    replace: "$&$1=$self.sortActivities($1);"
                }
            ]
        }
    ],

    sortActivities(activities: Activity[]) {
        webpackPatchHits++;
        return prioritizeList(activities, "local_internal");
    },

    start() {
        const hooked: string[] = [];

        // Layer 2: Direct runtime store wrapping (zero regex fragility — works across Discord updates)
        if (wrapStoreMethod("LocalActivityStore", "getActivities", (orig) => function (this: any, ...args: any[]) {
            return prioritizeList(orig.apply(this, args), `local_${args[0] ? 1 : 0}`);
        })) {
            hooked.push("LocalActivityStore.getActivities");
        }

        if (wrapStoreMethod("LocalActivityStore", "getPrimaryActivity", (orig, store) => function (this: any, ...args: any[]) {
            const list = prioritizeList(store.getActivities?.() ?? [], "local_primary");
            return pickPrimaryNonCustom(list) ?? orig.apply(this, args);
        })) {
            hooked.push("LocalActivityStore.getPrimaryActivity");
        }

        if (wrapStoreMethod("SelfPresenceStore", "getActivities", (orig) => function (this: any, ...args: any[]) {
            return prioritizeList(orig.apply(this, args), "self_presence");
        })) {
            hooked.push("SelfPresenceStore.getActivities");
        }

        if (wrapStoreMethod("PresenceStore", "getActivities", (orig) => function (this: any, userId: string, ...rest: any[]) {
            const res = orig.apply(this, [userId, ...rest]);
            const myId = UserStore?.getCurrentUser?.()?.id;
            if (myId && userId === myId) {
                return prioritizeList(res, "presence_self");
            }
            return res;
        })) {
            hooked.push("PresenceStore.getActivities");
        }

        if (wrapStoreMethod("PresenceStore", "getPrimaryActivity", (orig, store) => function (this: any, userId: string, ...rest: any[]) {
            const myId = UserStore?.getCurrentUser?.()?.id;
            if (myId && userId === myId) {
                const list = store.getActivities?.(userId) ?? [];
                const primary = pickPrimaryNonCustom(prioritizeList(list, "presence_self_primary"));
                if (primary) return primary;
            }
            return orig.apply(this, [userId, ...rest]);
        })) {
            hooked.push("PresenceStore.getPrimaryActivity");
        }

        // Expose quick DevTools check: run __rsActivityPriorityDebug() in Discord Console
        (window as any).__rsActivityPriorityDebug = () => {
            const myId = UserStore?.getCurrentUser?.()?.id;
            const local: any = findStore("LocalActivityStore");
            const presence: any = findStore("PresenceStore");
            return {
                hooked,
                webpackPatchHits,
                runningGames: RunningGameStore?.getRunningGames?.()?.map((g) => g.name) ?? [],
                localActivities: local?.getActivities?.()?.map((a: Activity) => ({ type: a.type, name: a.name, details: a.details })) ?? [],
                presenceActivities: myId ? (presence?.getActivities?.(myId)?.map((a: Activity) => ({ type: a.type, name: a.name, details: a.details })) ?? []) : []
            };
        };

        console.log("[ActivityPriority] Active — hooked:", hooked);
    },

    stop() {
        while (restores.length) {
            const fn = restores.pop();
            try { fn?.(); } catch {}
        }
        memoByKey.clear();
        lastGameActivity = null;
        lastRawShuffleTrackSig = "";
        lastRawShuffleTrackCreatedAt = 0;
        delete (window as any).__rsActivityPriorityDebug;
    }
});
