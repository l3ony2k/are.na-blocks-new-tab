import { addListenerSafe, permissions, runtime } from "./extension-api.js";
import { hasArenaAuthenticationPermission, isArenaAuthenticationPermissionChange } from "./arena-permission.js";
import { clear, initialize } from "./cache-store.js";
import { MESSAGES } from "./constants.js";
import { buildCache } from "./arena.js";
import { createBackgroundCacheLifecycle, serializeCacheError } from "./cache-refresh.js";
import { clearArenaAccountState, getArenaAuth } from "./storage.js";

const cacheLifecycle = createBackgroundCacheLifecycle(buildCache);
let accountRevocationPromise = null;

const clearRevokedArenaAccount = () => {
    if (accountRevocationPromise) {
        return accountRevocationPromise;
    }
    accountRevocationPromise = (async () => {
        await clearArenaAccountState();
        await clear();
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
            sendResponse({ ok: false, error: serializeCacheError(error) });
        });
    return true;
});

runtime.onInstalled.addListener(async () => {
    try {
        await initialize();
        await reconcileArenaAuthenticationPermission();
        await cacheLifecycle.ensureReady();
    } catch (error) {
        console.error("Installed cache initialization failed", error);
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
