/**
 * @name ActivityPriority
 * @author ZEKEyo
 * @version 1.1.1
 * @description Keeps running games (Playing) pinned ahead of Listening activities (RawShuffle YouTube/YT Music RPC) and formats Discord Mobile's Messages carousel as 'Song - Artist' like Spotify.
 * @website https://github.com/ZEKEyo/RawShuffle
 * @source https://github.com/ZEKEyo/RawShuffle/blob/main/vencord-plugin/betterdiscord/ActivityPriority.plugin.js
 */

const RAWSHUFFLE_APP_IDS = new Set([
    "1581646881447223368", // RawShuffle YouTube
    "1581646950430675119"  // RawShuffle YouTube Music
]);

module.exports = class ActivityPriority {
    constructor(meta) {
        this.meta = meta;
        this.api = new BdApi(meta?.name || "ActivityPriority");
        this.lastGameActivity = null;
        this.lastRawShuffleTrackSig = "";
        this.lastRawShuffleTrackCreatedAt = 0;
        this.memoByKey = new Map();
        const saved = this.api.Data.load("settings") || {};
        this.settings = {
            mobileCarouselSongTitle: saved.mobileCarouselSongTitle !== false
        };
    }

    saveSettings() {
        this.api.Data.save("settings", this.settings);
        this.memoByKey.clear();
    }

    getSettingsPanel() {
        const panel = document.createElement("div");
        panel.style.padding = "8px 4px";

        const row = document.createElement("label");
        row.style.display = "flex";
        row.style.alignItems = "flex-start";
        row.style.justifyContent = "space-between";
        row.style.gap = "12px";
        row.style.cursor = "pointer";

        const textWrap = document.createElement("div");
        const title = document.createElement("div");
        title.textContent = "Mobile Carousel: Show 'Song - Artist' (Match Spotify)";
        title.style.fontWeight = "600";
        title.style.color = "var(--header-primary, #fff)";
        title.style.marginBottom = "4px";

        const desc = document.createElement("div");
        desc.textContent = "Formats RawShuffle YouTube/YT Music activity name as 'Song - Artist' so Discord Mobile's Messages activity carousel matches Spotify's medium card (also updates the full profile header to 'Listening to Song - Artist').";
        desc.style.fontSize = "12px";
        desc.style.color = "var(--text-muted, #b5bac1)";

        textWrap.appendChild(title);
        textWrap.appendChild(desc);

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = Boolean(this.settings.mobileCarouselSongTitle);
        checkbox.style.marginTop = "3px";
        checkbox.style.width = "18px";
        checkbox.style.height = "18px";
        checkbox.addEventListener("change", () => {
            this.settings.mobileCarouselSongTitle = checkbox.checked;
            this.saveSettings();
        });

        row.appendChild(textWrap);
        row.appendChild(checkbox);
        panel.appendChild(row);
        return panel;
    }

    isRawShuffleListening(a) {
        if (!a || a.type !== 2) return false;
        if (a.application_id && RAWSHUFFLE_APP_IDS.has(String(a.application_id))) return true;
        if (a.assets?.small_text === "via RawShuffle") return true;
        return false;
    }

    applyMobileCarouselName(a) {
        if (!this.isRawShuffleListening(a)) return a;
        const details = String(a.details || "").trim();
        const state = String(a.state || "").trim();

        // Bump created_at on every real track change (matches native Spotify's per-song created_at
        // so Discord Mobile's Messages activity carousel recognizes a new song instead of reusing
        // the cached card from the first track on the same IPC pipe)
        const trackSig = `${a.application_id ?? ""}|${details}|${state}|${a.assets?.large_image ?? ""}`;
        if (trackSig !== this.lastRawShuffleTrackSig) {
            this.lastRawShuffleTrackSig = trackSig;
            this.lastRawShuffleTrackCreatedAt = Date.now();
        }

        let nextName = a.name;
        if (this.settings.mobileCarouselSongTitle && details) {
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

        const nextCreatedAt = this.lastRawShuffleTrackCreatedAt || a.created_at;
        if (a.name === nextName && a.created_at === nextCreatedAt) return a;
        return { ...a, name: nextName, created_at: nextCreatedAt };
    }

    normalizeName(s) {
        return String(s || "").trim().toLowerCase();
    }

    isGameStillRunning(gameActivity) {
        try {
            const RunningGameStore = this.api.Webpack.getStore("RunningGameStore");
            const running = RunningGameStore?.getRunningGames?.();
            if (!Array.isArray(running) || running.length === 0) return false;
            const targetId = gameActivity.application_id ? String(gameActivity.application_id) : "";
            const targetName = this.normalizeName(gameActivity.name);
            return running.some((g) => {
                if (!g) return false;
                if (targetId && g.id && String(g.id) === targetId) return true;
                if (targetName && g.name && this.normalizeName(g.name) === targetName) return true;
                return false;
            });
        } catch {
            return false;
        }
    }

    activityRank(type) {
        // 0 = Playing (games) ALWAYS first, 1 = Streaming, 5 = Competing, 3 = Watching, 2 = Listening last
        if (type === 0) return 0;
        if (type === 1) return 1;
        if (type === 5) return 2;
        if (type === 3) return 3;
        if (type === 2) return 4;
        if (type === 4) return 5; // Custom status
        return 6;                 // Hang status / other
    }

    buildSig(list) {
        return list
            .map((a) => `${a?.type ?? ""}|${a?.application_id ?? ""}|${a?.name ?? ""}|${a?.details ?? ""}|${a?.state ?? ""}|${a?.assets?.large_image ?? ""}|${a?.assets?.large_text ?? ""}|${a?.created_at ?? ""}|${a?.timestamps?.start ?? ""}`)
            .join(";;");
    }

    prioritizeList(activities, cacheKey) {
        if (!Array.isArray(activities)) return activities;

        let working = activities;
        const currentGame = working.find((a) => a && a.type === 0);
        if (currentGame) {
            this.lastGameActivity = currentGame;
        } else if (this.lastGameActivity) {
            if (working.length > 0 && this.isGameStillRunning(this.lastGameActivity)) {
                working = [this.lastGameActivity, ...working];
            } else if (!this.isGameStillRunning(this.lastGameActivity)) {
                this.lastGameActivity = null;
            }
        }

        let renamed = false;
        const formatted = working.map((a) => {
            const next = this.applyMobileCarouselName(a);
            if (next !== a) renamed = true;
            return next;
        });
        if (renamed) {
            working = formatted;
        }

        if (working.length < 2) {
            const sig = this.buildSig(working);
            const prev = this.memoByKey.get(cacheKey);
            if (prev && prev.sig === sig && prev.list.length === working.length) {
                return prev.list;
            }
            this.memoByKey.set(cacheKey, { sig, list: working });
            return working;
        }

        let alreadySorted = true;
        for (let i = 1; i < working.length; i++) {
            if (this.activityRank(working[i - 1]?.type) > this.activityRank(working[i]?.type)) {
                alreadySorted = false;
                break;
            }
        }

        const sorted = alreadySorted
            ? working
            : [...working].sort((a, b) => this.activityRank(a?.type) - this.activityRank(b?.type));

        const sig = this.buildSig(sorted);
        const prev = this.memoByKey.get(cacheKey);
        if (prev && prev.sig === sig && prev.list.length === sorted.length) {
            return prev.list;
        }
        this.memoByKey.set(cacheKey, { sig, list: sorted });
        return sorted;
    }

    pickPrimaryNonCustom(list) {
        if (!Array.isArray(list) || !list.length) return undefined;
        return list.find((a) => a && a.type !== 4 && a.type !== 6) || list[0];
    }

    start() {
        const { Patcher, Webpack } = this.api;
        const LocalActivityStore = Webpack.getStore("LocalActivityStore");
        const SelfPresenceStore = Webpack.getStore("SelfPresenceStore");
        const PresenceStore = Webpack.getStore("PresenceStore");
        const UserStore = Webpack.getStore("UserStore");

        const hooked = [];

        if (LocalActivityStore?.getActivities) {
            Patcher.after(LocalActivityStore, "getActivities", (_thisObj, args, ret) => {
                return this.prioritizeList(ret, `local_${args?.[0] ? 1 : 0}`);
            });
            hooked.push("LocalActivityStore.getActivities");
        }

        if (LocalActivityStore?.getPrimaryActivity) {
            Patcher.after(LocalActivityStore, "getPrimaryActivity", () => {
                const list = this.prioritizeList(LocalActivityStore.getActivities?.() ?? [], "local_primary");
                return this.pickPrimaryNonCustom(list);
            });
            hooked.push("LocalActivityStore.getPrimaryActivity");
        }

        if (SelfPresenceStore?.getActivities) {
            Patcher.after(SelfPresenceStore, "getActivities", (_thisObj, _args, ret) => {
                return this.prioritizeList(ret, "self_presence");
            });
            hooked.push("SelfPresenceStore.getActivities");
        }

        if (PresenceStore?.getActivities) {
            Patcher.after(PresenceStore, "getActivities", (_thisObj, args, ret) => {
                const myId = UserStore?.getCurrentUser?.()?.id;
                if (myId && args?.[0] === myId) {
                    return this.prioritizeList(ret, "presence_self");
                }
                return ret;
            });
            hooked.push("PresenceStore.getActivities");
        }

        if (PresenceStore?.getPrimaryActivity) {
            Patcher.after(PresenceStore, "getPrimaryActivity", (_thisObj, args, ret) => {
                const myId = UserStore?.getCurrentUser?.()?.id;
                if (myId && args?.[0] === myId) {
                    const list = PresenceStore.getActivities?.(myId) ?? [];
                    const primary = this.pickPrimaryNonCustom(this.prioritizeList(list, "presence_self_primary"));
                    if (primary) return primary;
                }
                return ret;
            });
            hooked.push("PresenceStore.getPrimaryActivity");
        }

        console.log("[ActivityPriority] BetterDiscord plugin active — hooked:", hooked);
    }

    stop() {
        this.api.Patcher.unpatchAll();
        this.memoByKey.clear();
        this.lastGameActivity = null;
        this.lastRawShuffleTrackSig = "";
        this.lastRawShuffleTrackCreatedAt = 0;
    }
};
