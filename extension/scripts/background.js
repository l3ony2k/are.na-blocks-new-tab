import { addListenerSafe, permissions, runtime } from "./extension-api.js";
import { hasArenaAuthenticationPermission, isArenaAuthenticationPermissionChange } from "./arena-permission.js";
import { CACHE_STATE, MESSAGES } from "./constants.js";
import { clearArenaAccountState, clearCache, getArenaAuth, saveCacheMeta } from "./storage.js";
import { cacheLifecycle } from "./cache-refresh.js";

let accountRevocationPromise = null;

const clearRevokedArenaAccount = () => {
    if (accountRevocationPromise) {
        return accountRevocationPromise;
    }
    accountRevocationPromise = (async () => {
        await clearArenaAccountState();
        await clearCache();
        await cacheLifecycle.refresh({ reason: "authentication-permission-revoked" });
    })().finally(() => {
        accountRevocationPromise = null;
    });
    return accountRevocationPromise;
};

const reconcileArenaAuthenticationPermission = async () => {
    const auth = await getArenaAuth();
    if (!auth.token || await hasArenaAuthenticationPermission()) {
        return;
    }
    await clearRevokedArenaAccount();
};

addListenerSafe(permissions?.onRemoved, (removed) => {
    if (!isArenaAuthenticationPermissionChange(removed)) {
        return;
    }
    return clearRevokedArenaAccount().catch((error) => {
        console.error("Failed to remove revoked Are.na account data", error);
    });
});

runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== MESSAGES.refreshCache) {
        return false;
    }
    cacheLifecycle.refresh(message.payload || {})
        .then((result) => sendResponse({ ok: true, summary: result }))
        .catch((error) => {
            console.error("Cache refresh failed", error);
            sendResponse({ ok: false, error: error.message });
        });
    return true;
});

runtime.onInstalled.addListener(async () => {
    await reconcileArenaAuthenticationPermission();
    const { cache } = await cacheLifecycle.read();
    if (!cache.blockIds.length) {
        await saveCacheMeta({ state: CACHE_STATE.idle, lastUpdated: 0, lastError: null });
    }
});

runtime.onStartup?.addListener(async () => {
    try {
        await reconcileArenaAuthenticationPermission();
        await cacheLifecycle.ensureReady();
    } catch (error) {
        console.error("Startup cache recovery failed", error);
    }
});
