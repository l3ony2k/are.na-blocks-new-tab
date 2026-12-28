// In-memory chrome.* so the extension modules can be imported under Node.
// Import this before any extension module.
const store = new Map();
const listeners = new Set();

const pick = (keys) => {
    if (keys == null) {
        return Object.fromEntries(store);
    }
    const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
    return Object.fromEntries(list.filter((key) => store.has(key)).map((key) => [key, structuredClone(store.get(key))]));
};

const later = (fn) => setImmediate(fn);

globalThis.chrome = {
    runtime: {
        lastError: undefined,
        getURL: (path) => `chrome-extension://test/${path.replace(/^\//, "")}`,
        getManifest: () => ({}),
        sendMessage: (_message, callback) => later(() => callback?.(undefined)),
        onMessage: { addListener() {} },
        onInstalled: { addListener() {} },
        onStartup: { addListener() {} }
    },
    storage: {
        local: {
            get: (keys, callback) => later(() => callback(pick(keys))),
            set: (values, callback) => later(() => {
                const changes = {};
                for (const [key, value] of Object.entries(values)) {
                    changes[key] = { oldValue: store.get(key), newValue: structuredClone(value) };
                    store.set(key, structuredClone(value));
                }
                listeners.forEach((listener) => listener(changes, "local"));
                callback?.();
            }),
            remove: (keys, callback) => later(() => {
                [].concat(keys).forEach((key) => store.delete(key));
                callback?.();
            })
        },
        onChanged: { addListener: (listener) => listeners.add(listener) }
    }
};

export const resetChromeStorage = () => store.clear();
