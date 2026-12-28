import { hasArenaAuthenticationPermission } from "./arena-permission.js";
import {
    CACHE_STALE_AFTER_MS,
    CACHE_STATE,
    MEBIBYTE,
    MESSAGES
} from "./constants.js";
import { readOverview, replace } from "./cache-store.js";
import { runtime } from "./extension-api.js";
import { getArenaAuth, getSettings, updateCacheState } from "./storage.js";

const RUNTIME_ROUTE_UNAVAILABLE = /receiving end|message port closed|did not return a result/i;
const ERROR_CODES = new Set([
    "CACHE_BUDGET_EXCEEDED",
    "CACHE_QUOTA_EXCEEDED",
    "CACHE_REFRESH_FAILED"
]);

export class CacheRefreshError extends Error {
    constructor(code, message, details = null) {
        super(message);
        this.name = "CacheRefreshError";
        this.code = ERROR_CODES.has(code) ? code : "CACHE_REFRESH_FAILED";
        this.details = details;
    }
}

const normalizeError = (error) => error instanceof CacheRefreshError
    ? error
    : new CacheRefreshError(
        ERROR_CODES.has(error?.code) ? error.code : "CACHE_REFRESH_FAILED",
        error?.message || "Cache refresh failed.",
        error?.details || null
    );

export const serializeCacheError = (error) => {
    const normalized = normalizeError(error);
    return {
        code: normalized.code,
        message: normalized.message,
        details: normalized.details
    };
};

// Pages load the fetch and normalize code only when they refresh themselves,
// which happens only if the background is unreachable. The background passes
// a static import instead, because service workers cannot call import().
const loadBuildCacheDynamically = async () => (await import("./arena.js")).buildCache;

const fetchCandidate = async (loadBuildCache) => {
    const [settings, auth] = await Promise.all([
        getSettings(),
        getArenaAuth()
    ]);
    const authenticationAllowed = !auth.token || await hasArenaAuthenticationPermission();
    const buildCache = await loadBuildCache();
    const candidate = await buildCache({
        channelSlugs: settings.channelSlugs,
        accountChannelSlugs: authenticationAllowed ? settings.accountChannelSlugs : [],
        blockIds: settings.blockIds,
        includeFeed: authenticationAllowed && settings.includeFeed,
        token: authenticationAllowed ? auth.token : ""
    });
    return { candidate, settings };
};

const refreshLocal = async (loadBuildCache) => {
    const attemptedAt = Date.now();
    await updateCacheState({
        state: CACHE_STATE.working,
        lastAttemptedAt: attemptedAt,
        lastError: null,
        pendingEstimate: null
    });

    try {
        const { candidate, settings } = await fetchCandidate(loadBuildCache);
        return await replace(candidate, { budgetBytes: settings.cacheBudgetMb * MEBIBYTE });
    } catch (error) {
        const normalized = normalizeError(error);
        const requiresApproval = normalized.code === "CACHE_BUDGET_EXCEEDED" ||
            normalized.code === "CACHE_QUOTA_EXCEEDED";
        await updateCacheState({
            state: requiresApproval ? CACHE_STATE.approvalRequired : CACHE_STATE.error,
            lastAttemptedAt: attemptedAt,
            lastError: normalized.message,
            pendingEstimate: requiresApproval
                ? {
                    ...(normalized.details || {}),
                    code: normalized.code
                }
                : null
        });
        throw normalized;
    }
};

const refreshThroughRuntime = async (options) => {
    let response;
    try {
        response = await runtime.sendMessage({
            type: MESSAGES.refreshCache,
            payload: options
        });
    } catch (error) {
        if (RUNTIME_ROUTE_UNAVAILABLE.test(error?.message || "")) {
            return null;
        }
        throw normalizeError(error);
    }

    if (response?.ok) {
        return response.summary || null;
    }
    if (!response || (typeof response.error === "string" && RUNTIME_ROUTE_UNAVAILABLE.test(response.error))) {
        return null;
    }
    const error = response.error || {};
    throw new CacheRefreshError(error.code, error.message || "Cache refresh did not return a result.", error.details);
};

const createLifecycle = ({ remote = false, loadBuildCache = loadBuildCacheDynamically } = {}) => {
    let refreshPromise = null;
    let queuedPromise = null;

    const read = () => readOverview();

    const run = async (options) => {
        if (remote) {
            const summary = await refreshThroughRuntime(options);
            if (summary) {
                return summary;
            }
        }
        return refreshLocal(loadBuildCache);
    };

    // A running refresh read its settings and token when it started. A request
    // made meanwhile (new sources saved, account disconnected) must not settle
    // with that result, so it waits for one trailing refresh shared by every
    // request that arrives before the current one finishes.
    const refresh = (options = {}) => {
        if (!refreshPromise) {
            refreshPromise = run(options).finally(() => {
                refreshPromise = null;
            });
            return refreshPromise;
        }
        if (!queuedPromise) {
            queuedPromise = refreshPromise.catch(() => {}).then(() => {
                queuedPromise = null;
                return refresh(options);
            });
        }
        return queuedPromise;
    };

    const ensureReady = async () => {
        let overview = await read();
        if (overview.status.state === CACHE_STATE.approvalRequired) {
            return overview;
        }
        const stale = overview.fetchedAt > 0 && Date.now() - overview.fetchedAt >= CACHE_STALE_AFTER_MS;
        if (!overview.fetchedAt || stale || overview.status.state === CACHE_STATE.working) {
            await refresh({ reason: overview.fetchedAt ? "stale" : "startup" });
            overview = await read();
        }
        return overview;
    };

    return Object.freeze({ read, refresh, ensureReady });
};

export const createBackgroundCacheLifecycle = (buildCache) => createLifecycle({
    loadBuildCache: async () => buildCache
});
export const runtimeCacheLifecycle = createLifecycle({ remote: true });
