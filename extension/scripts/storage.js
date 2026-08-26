import { CACHE_STATE, LEGACY_CACHE_KEYS, STORAGE_KEYS } from "./constants.js";
import { storage } from "./extension-api.js";
import { canonicalizeSettings } from "./settings-model.js";

const DEFAULT_ARENA_AUTH = Object.freeze({
    token: "",
    user: null
});

export const DEFAULT_CACHE_STATE = Object.freeze({
    state: CACHE_STATE.idle,
    revision: 0,
    lastUpdated: 0,
    lastAttemptedAt: 0,
    lastError: null,
    pendingEstimate: null
});

export const getSettings = async () => {
    const raw = await storage.get(STORAGE_KEYS.settings);
    return canonicalizeSettings(raw?.[STORAGE_KEYS.settings] || undefined);
};

export const saveSettings = async (settings) => {
    const payload = canonicalizeSettings(settings);
    await storage.set({ [STORAGE_KEYS.settings]: payload });
    return payload;
};

export const getCacheState = async () => {
    const raw = await storage.get(STORAGE_KEYS.cacheState);
    const value = raw?.[STORAGE_KEYS.cacheState];
    return value && typeof value === "object"
        ? { ...DEFAULT_CACHE_STATE, ...value }
        : { ...DEFAULT_CACHE_STATE };
};

export const updateCacheState = async (changes) => {
    const current = await getCacheState();
    const next = { ...current, ...changes };
    await storage.set({ [STORAGE_KEYS.cacheState]: next });
    return next;
};

export const removeCacheState = () => storage.remove(STORAGE_KEYS.cacheState);

export const removeLegacyCache = () => storage.remove(LEGACY_CACHE_KEYS);

export const getArenaAuth = async () => {
    const raw = await storage.get(STORAGE_KEYS.arenaAuth);
    const stored = raw?.[STORAGE_KEYS.arenaAuth];
    if (!stored || typeof stored.token !== "string" || !stored.token.trim()) {
        return { ...DEFAULT_ARENA_AUTH };
    }
    return {
        token: stored.token.trim(),
        user: stored.user && typeof stored.user === "object" ? stored.user : null
    };
};

export const saveArenaAuth = async ({ token, user }) => {
    const payload = {
        token: typeof token === "string" ? token.trim() : "",
        user: user && typeof user === "object" ? user : null
    };
    await storage.set({ [STORAGE_KEYS.arenaAuth]: payload });
    return payload;
};

export const clearArenaAuth = () => storage.remove(STORAGE_KEYS.arenaAuth);

export const clearArenaAccountState = async () => {
    await clearArenaAuth();
    const settings = await getSettings();
    if (!settings.includeFeed && !settings.accountChannelSlugs.length) {
        return settings;
    }
    return saveSettings({
        ...settings,
        includeFeed: false,
        accountChannelSlugs: []
    });
};
