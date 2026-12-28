export const STORAGE_KEYS = {
    settings: "settings",
    cacheState: "cacheState",
    arenaAuth: "arenaAuth"
};

export const LEGACY_CACHE_KEYS = ["blockCache", "blockCacheMeta", "bootstrapState"];

export const BAR_COMPONENTS = ["none", "bookmarks", "cache", "settings", "date", "time", "dateTime"];

export const BLOCK_META_FIELDS = [
    "title",
    "description",
    "createdAt",
    "updatedAt",
    "blockId",
    "type",
    "author",
    "sourceChannel",
    "source",
    "comments",
    "visibility",
    "state",
    "connectedBy",
    "connectedAt",
    "position",
    "pinned",
    "itemCount",
    "attachment",
    "customMetadata"
];

export const DATE_FORMATS = ["system", "short", "long", "iso"];
export const TIME_FORMATS = ["system", "12-hour", "24-hour", "12-hour-seconds", "24-hour-seconds"];

export const DEFAULT_BAR_LAYOUT = {
    top: {
        left: "bookmarks",
        right: "none"
    },
    bottom: {
        left: "cache",
        right: "settings"
    }
};

export const DEFAULT_SETTINGS = {
    channelSlugs: ["ephemeral-visions", "device-gadget"],
    blockIds: [],
    blockCount: 1,
    showHeader: true,
    showFooter: true,
    filters: ["Image", "Text"],
    theme: "system",
    color: "default",
    tileSize: "auto",
    includeFeed: false,
    accountChannelSlugs: [],
    cacheBudgetMb: 25,
    barLayout: DEFAULT_BAR_LAYOUT,
    dateFormat: "system",
    timeFormat: "system",
    blockMetaFields: ["title", "description", "createdAt", "blockId", "type"]
};

export const CACHE_DB_VERSION = 1;
export const CACHE_STALE_AFTER_MS = 60 * 60 * 1000;
export const MIN_CACHE_BUDGET_MB = 5;
export const MEBIBYTE = 1024 * 1024;

export const ARENA_API_ROOT = "https://api.are.na/v3";

export const BLOCK_TYPES = ["Image", "Text", "Link", "Attachment", "Embed", "Channel"];

export const CACHE_STATE = {
    idle: "idle",
    working: "working",
    error: "error",
    approvalRequired: "approval-required"
};

export const MESSAGES = {
    refreshCache: "arena-cache-refresh"
};

export const THEMES = ["system", "light", "dark"];
export const COLORS = ["default", "soft", "cold", "warm"];

export const TILE_SIZE_OPTIONS = ["auto", "xs", "s", "m", "l", "xl"];

