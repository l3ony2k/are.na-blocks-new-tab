const isBrowserStyle = typeof browser !== "undefined" && !!browser.storage;
const api = isBrowserStyle ? browser : typeof chrome !== "undefined" ? chrome : null;

if (!api) {
    throw new Error("No extension API detected. This code must run in a WebExtension context.");
}

function promisify(namespace, methodName) {
    const method = namespace[methodName];
    if (typeof method !== "function") {
        throw new Error(`Missing method ${methodName}`);
    }

    if (isBrowserStyle) {
        return (...args) => method.apply(namespace, args);
    }

    return (...args) => new Promise((resolve, reject) => {
        try {
            method.call(namespace, ...args, (result) => {
                const error = api.runtime?.lastError;
                return error ? reject(new Error(error.message)) : resolve(result);
            });
        } catch (err) {
            reject(err);
        }
    });
}

export const isFirefox = Boolean(api.runtime?.getManifest?.().browser_specific_settings?.gecko);

export const storage = {
    get: promisify(api.storage.local, "get"),
    set: promisify(api.storage.local, "set"),
    remove: promisify(api.storage.local, "remove"),
    onChanged: api.storage.onChanged
};

export const runtime = {
    sendMessage: promisify(api.runtime, "sendMessage"),
    getURL: (...args) => api.runtime.getURL(...args),
    onMessage: api.runtime.onMessage,
    onInstalled: api.runtime.onInstalled,
    onStartup: api.runtime.onStartup
};

export const permissions = api.permissions
    ? {
          request: promisify(api.permissions, "request"),
          contains: promisify(api.permissions, "contains"),
          onRemoved: api.permissions.onRemoved
      }
    : null;

export const bookmarks = api.bookmarks
    ? {
          getTree: promisify(api.bookmarks, "getTree")
      }
    : null;

export function addListenerSafe(event, listener) {
    if (event && typeof event.addListener === "function") {
        event.addListener(listener);
    }
}
