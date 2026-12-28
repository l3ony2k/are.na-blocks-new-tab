import {
    BLOCK_TYPES,
    CACHE_DB_VERSION,
    CACHE_STATE,
    LEGACY_CACHE_KEYS,
    STORAGE_KEYS
} from "./constants.js";
import { storage } from "./extension-api.js";
import { DEFAULT_CACHE_STATE, getCacheState, removeCacheState, updateCacheState } from "./storage.js";

const DATABASE_NAME = "abnt-cache";
const BLOCKS_STORE = "blocks";
const METADATA_STORE = "metadata";
const CURRENT_METADATA_KEY = "current";
const UTF8_ENCODER = new TextEncoder();

let databasePromise = null;
let cleanupPromise = null;

export class CacheStoreError extends Error {
    constructor(code, message, details = null) {
        super(message);
        this.name = "CacheStoreError";
        this.code = code;
        this.details = details;
    }
}

const emptyTypeCounts = () => Object.fromEntries(BLOCK_TYPES.map((type) => [type, 0]));
const emptyBlockIdsByType = () => Object.fromEntries(BLOCK_TYPES.map((type) => [type, []]));
const emptySources = () => ({
    channels: [],
    manualChannels: [],
    accountChannels: [],
    blockIds: [],
    feed: false
});

const emptyOverview = (status = DEFAULT_CACHE_STATE) => ({
    schemaVersion: CACHE_DB_VERSION,
    fetchedAt: 0,
    blockCount: 0,
    estimatedBytes: 0,
    typeCounts: emptyTypeCounts(),
    blockIdsByType: emptyBlockIdsByType(),
    sources: emptySources(),
    status: { ...DEFAULT_CACHE_STATE, ...(status || {}) }
});

const requestAsPromise = (request) => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
});

const transactionAsPromise = (transaction) => new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction was aborted"));
    transaction.onerror = () => reject(transaction.error || new Error("IndexedDB transaction failed"));
});

const isQuotaError = (error) => error?.name === "QuotaExceededError" || error?.code === 22;

const toStoreError = (error) => {
    if (error instanceof CacheStoreError) {
        return error;
    }
    if (isQuotaError(error)) {
        return new CacheStoreError(
            "CACHE_QUOTA_EXCEEDED",
            "The browser does not have enough available storage for this cache."
        );
    }
    return new CacheStoreError(
        "CACHE_REFRESH_FAILED",
        error?.message || "Cache storage failed."
    );
};

const openDatabase = () => new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
        reject(new CacheStoreError(
            "CACHE_REFRESH_FAILED",
            "IndexedDB cache storage is unavailable in this browser context."
        ));
        return;
    }

    const request = indexedDB.open(DATABASE_NAME, CACHE_DB_VERSION);
    request.onupgradeneeded = () => {
        const database = request.result;
        for (const storeName of Array.from(database.objectStoreNames)) {
            database.deleteObjectStore(storeName);
        }
        const blocks = database.createObjectStore(BLOCKS_STORE, { keyPath: "id" });
        blocks.createIndex("cacheOrder", "cacheOrder", { unique: true });
        blocks.createIndex("kind", "kind", { unique: false });
        database.createObjectStore(METADATA_STORE, { keyPath: "key" });
    };
    request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => database.close();
        resolve(database);
    };
    request.onerror = () => reject(toStoreError(request.error));
});

const ensureLegacyCleanup = () => {
    if (!cleanupPromise) {
        cleanupPromise = storage.remove(LEGACY_CACHE_KEYS).catch((error) => {
            cleanupPromise = null;
            throw error;
        });
    }
    return cleanupPromise;
};

export const initialize = () => {
    // Legacy key removal is idempotent and must not delay opening the database.
    ensureLegacyCleanup().catch(() => {});
    if (!databasePromise) {
        databasePromise = openDatabase().catch((error) => {
            databasePromise = null;
            throw error;
        });
    }
    return databasePromise;
};

const hasCompleteTypeShape = (value, arrayValues = false) => value && BLOCK_TYPES.every((type) =>
    arrayValues ? Array.isArray(value[type]) : Number.isFinite(value[type])
);

const metadataIsValid = (metadata) => Boolean(
    metadata &&
    metadata.key === CURRENT_METADATA_KEY &&
    metadata.schemaVersion === CACHE_DB_VERSION &&
    Number.isFinite(metadata.fetchedAt) &&
    Number.isFinite(metadata.blockCount) &&
    Number.isFinite(metadata.estimatedBytes) &&
    hasCompleteTypeShape(metadata.typeCounts) &&
    hasCompleteTypeShape(metadata.blockIdsByType, true) &&
    metadata.sources && typeof metadata.sources === "object"
);

const clearStores = async (database) => {
    const transaction = database.transaction([BLOCKS_STORE, METADATA_STORE], "readwrite");
    transaction.objectStore(BLOCKS_STORE).clear();
    transaction.objectStore(METADATA_STORE).clear();
    await transactionAsPromise(transaction);
};

export const readOverview = async () => {
    const [database, status] = await Promise.all([initialize(), getCacheState()]);
    let metadata;
    let storedBlockCount;
    try {
        const transaction = database.transaction([BLOCKS_STORE, METADATA_STORE], "readonly");
        [metadata, storedBlockCount] = await Promise.all([
            requestAsPromise(transaction.objectStore(METADATA_STORE).get(CURRENT_METADATA_KEY)),
            requestAsPromise(transaction.objectStore(BLOCKS_STORE).count())
        ]);
        await transactionAsPromise(transaction);
    } catch (error) {
        throw toStoreError(error);
    }

    if (!metadata && !storedBlockCount) {
        return emptyOverview(status);
    }
    const metadataCountMatches = metadataIsValid(metadata) &&
        storedBlockCount === metadata.blockCount &&
        BLOCK_TYPES.every((type) => metadata.blockIdsByType[type].length === metadata.typeCounts[type]) &&
        BLOCK_TYPES.reduce((total, type) => total + metadata.typeCounts[type], 0) === metadata.blockCount;
    if (!metadataCountMatches) {
        await clearStores(database);
        await removeCacheState();
        return emptyOverview();
    }
    const { key, ...overview } = metadata;
    return { ...overview, status };
};

const serializeBytes = (value) => UTF8_ENCODER.encode(JSON.stringify(value)).byteLength;

export const prepareCandidate = (candidate) => {
    const sourceIds = Array.isArray(candidate?.blockIds) ? candidate.blockIds : [];
    const records = [];
    const seenIds = new Set();
    const typeCounts = emptyTypeCounts();
    const blockIdsByType = emptyBlockIdsByType();

    sourceIds.forEach((id) => {
        const block = candidate?.blocksById?.[id];
        const kind = block?.kind || block?.type;
        // The store keys records by id, so a repeated id would leave fewer rows
        // than blockCount and readOverview would discard the whole cache.
        if (!block || !BLOCK_TYPES.includes(kind) || seenIds.has(`${block.id}`)) {
            return;
        }
        seenIds.add(`${block.id}`);
        const record = { ...block, id: `${block.id}`, kind, type: kind, cacheOrder: records.length };
        records.push(record);
        typeCounts[kind] += 1;
        blockIdsByType[kind].push(record.id);
    });

    const metadata = {
        key: CURRENT_METADATA_KEY,
        schemaVersion: CACHE_DB_VERSION,
        fetchedAt: Number(candidate?.fetchedAt) || Date.now(),
        blockCount: records.length,
        estimatedBytes: 0,
        typeCounts,
        blockIdsByType,
        sources: candidate?.sources && typeof candidate.sources === "object"
            ? candidate.sources
            : emptySources()
    };

    const recordBytes = records.reduce((total, record) => total + serializeBytes(record), 0);
    let estimatedBytes = Math.ceil((recordBytes + serializeBytes(metadata)) * 1.1);
    for (let attempt = 0; attempt < 3; attempt += 1) {
        metadata.estimatedBytes = estimatedBytes;
        const nextEstimate = Math.ceil((recordBytes + serializeBytes(metadata)) * 1.1);
        if (nextEstimate === estimatedBytes) {
            break;
        }
        estimatedBytes = nextEstimate;
    }
    metadata.estimatedBytes = estimatedBytes;
    return { records, metadata };
};

export const estimateBrowserStorage = async () => {
    try {
        if (typeof navigator === "undefined" || typeof navigator.storage?.estimate !== "function") {
            return null;
        }
        const estimate = await navigator.storage.estimate();
        const usage = Number.isFinite(estimate?.usage) ? estimate.usage : null;
        const quota = Number.isFinite(estimate?.quota) ? estimate.quota : null;
        return {
            usage,
            quota,
            available: usage !== null && quota !== null ? Math.max(0, quota - usage) : null
        };
    } catch (_) {
        return null;
    }
};

export const replace = async (candidate, { budgetBytes } = {}) => {
    const { metadata, records } = prepareCandidate(candidate);
    if (!Number.isFinite(budgetBytes) || budgetBytes < 0) {
        throw new TypeError("replace() requires a budgetBytes value");
    }
    if (metadata.estimatedBytes > budgetBytes) {
        throw new CacheStoreError(
            "CACHE_BUDGET_EXCEEDED",
            "The refreshed cache exceeds the approved storage budget.",
            {
                estimatedBytes: metadata.estimatedBytes,
                blockCount: metadata.blockCount,
                budgetBytes
            }
        );
    }

    const [database, storageEstimate, currentOverview] = await Promise.all([
        initialize(),
        estimateBrowserStorage(),
        readOverview()
    ]);
    if (storageEstimate && storageEstimate.available !== null &&
        metadata.estimatedBytes > storageEstimate.available + currentOverview.estimatedBytes) {
        throw new CacheStoreError(
            "CACHE_QUOTA_EXCEEDED",
            "The browser reports insufficient available storage for this cache.",
            {
                estimatedBytes: metadata.estimatedBytes,
                blockCount: metadata.blockCount,
                budgetBytes,
                storageEstimate
            }
        );
    }

    try {
        const transaction = database.transaction([BLOCKS_STORE, METADATA_STORE], "readwrite");
        const blocksStore = transaction.objectStore(BLOCKS_STORE);
        const metadataStore = transaction.objectStore(METADATA_STORE);
        blocksStore.clear();
        metadataStore.clear();
        records.forEach((record) => blocksStore.put(record));
        metadataStore.put(metadata);
        await transactionAsPromise(transaction);
    } catch (error) {
        if (isQuotaError(error)) {
            throw new CacheStoreError(
                "CACHE_QUOTA_EXCEEDED",
                "The browser does not have enough available storage for this cache.",
                {
                    estimatedBytes: metadata.estimatedBytes,
                    blockCount: metadata.blockCount,
                    budgetBytes,
                    storageEstimate
                }
            );
        }
        throw toStoreError(error);
    }

    await updateCacheState((current) => ({
        state: CACHE_STATE.idle,
        revision: current.revision + 1,
        lastUpdated: metadata.fetchedAt,
        lastAttemptedAt: metadata.fetchedAt,
        lastError: null,
        pendingEstimate: null
    }));

    const { key, ...overview } = metadata;
    return overview;
};

export const sampleWithoutReplacement = (values, count) => {
    const sample = [...values];
    const take = Math.min(sample.length, Math.max(0, Math.trunc(Number(count) || 0)));
    for (let index = 0; index < take; index += 1) {
        const swapIndex = index + Math.floor(Math.random() * (sample.length - index));
        [sample[index], sample[swapIndex]] = [sample[swapIndex], sample[index]];
    }
    return sample.slice(0, take);
};

export const pickRandom = async ({ count = 1, filters = BLOCK_TYPES, exclude = [] } = {}) => {
    const database = await initialize();
    const transaction = database.transaction([BLOCKS_STORE, METADATA_STORE], "readonly");
    const metadataStore = transaction.objectStore(METADATA_STORE);
    const blocksStore = transaction.objectStore(BLOCKS_STORE);
    const metadata = await requestAsPromise(metadataStore.get(CURRENT_METADATA_KEY));
    if (!metadataIsValid(metadata)) {
        await transactionAsPromise(transaction);
        return [];
    }

    const allowedTypes = Array.isArray(filters) && filters.length
        ? [...new Set(filters.filter((type) => BLOCK_TYPES.includes(type)))]
        : BLOCK_TYPES;
    const excluded = new Set((exclude || []).map(String));
    const eligible = allowedTypes
        .flatMap((type) => metadata.blockIdsByType[type] || [])
        .filter((id) => !excluded.has(String(id)));
    const selectedIds = sampleWithoutReplacement(eligible, count);
    const requests = selectedIds.map((id) => requestAsPromise(blocksStore.get(id)));
    const blocks = (await Promise.all(requests)).filter(Boolean).map(({ cacheOrder, ...block }) => block);
    await transactionAsPromise(transaction);
    return blocks;
};

export const listBlocks = async ({ offset = 0, limit = 100 } = {}) => {
    const database = await initialize();
    const normalizedOffset = Math.max(0, Math.trunc(Number(offset) || 0));
    const normalizedLimit = Math.max(0, Math.trunc(Number(limit) || 0));
    if (!normalizedLimit) {
        return [];
    }
    const transaction = database.transaction(BLOCKS_STORE, "readonly");
    const index = transaction.objectStore(BLOCKS_STORE).index("cacheOrder");
    const range = typeof IDBKeyRange === "undefined" ? null : IDBKeyRange.lowerBound(normalizedOffset);
    const blocks = [];
    await new Promise((resolve, reject) => {
        const request = index.openCursor(range);
        request.onerror = () => reject(request.error || new Error("Could not inspect cached blocks"));
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor || blocks.length >= normalizedLimit) {
                resolve();
                return;
            }
            const { cacheOrder, ...block } = cursor.value;
            blocks.push(block);
            cursor.continue();
        };
    });
    await transactionAsPromise(transaction);
    return blocks;
};

const deleteDatabase = () => new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DATABASE_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error || new Error("Could not delete cache database"));
});

export const clear = async () => {
    await ensureLegacyCleanup();
    if (databasePromise) {
        try {
            const database = await databasePromise;
            database.close();
        } catch (_) {
            // A failed open has already reset the shared promise.
        }
        databasePromise = null;
    }
    if (typeof indexedDB === "undefined") {
        throw new CacheStoreError("CACHE_REFRESH_FAILED", "IndexedDB cache storage is unavailable.");
    }
    try {
        await deleteDatabase();
        await storage.remove([STORAGE_KEYS.cacheState, ...LEGACY_CACHE_KEYS]);
    } catch (error) {
        throw toStoreError(error);
    }
};
