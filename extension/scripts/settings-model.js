import { BLOCK_TYPES, COLORS, DEFAULT_SETTINGS, MIN_CACHE_BUDGET_MB, THEMES, TILE_SIZE_OPTIONS } from "./constants.js";
import { normalizeBarLayout, normalizeDateFormat, normalizeTimeFormat } from "./bar-customization.js";
import { normalizeBlockMetaFields } from "./customization.js";

const SOURCE_FIELDS = ["channelSlugs", "blockIds", "accountChannelSlugs", "includeFeed"];
const SELECTION_FIELDS = ["filters"];
const DISPLAY_FIELDS = [
    "blockCount",
    "showHeader",
    "showFooter",
    "theme",
    "color",
    "tileSize",
    "barLayout",
    "dateFormat",
    "timeFormat",
    "blockMetaFields"
];
const ARRAY_FIELDS = new Set(["channelSlugs", "blockIds", "filters", "accountChannelSlugs", "blockMetaFields"]);
const SET_FIELDS = new Set(["filters", "accountChannelSlugs", "blockMetaFields"]);

const unique = (values) => [...new Set(values)];

const normalizeCommaList = (value) => `${value || ""}`.split(",").map(item => item.trim()).filter(Boolean);

const normalizeStringArray = (value) => Array.isArray(value)
    ? unique(value.map(item => `${item}`.trim()).filter(Boolean))
    : [];

const normalizeChannelSlugs = (value) => unique(
    (Array.isArray(value) ? value : normalizeCommaList(value))
        .map(item => `${item}`.trim().toLowerCase())
        .filter(Boolean)
);

const normalizeBlockIds = (value) => unique(
    (Array.isArray(value) ? value : normalizeCommaList(value))
        .map(id => `${id}`.replace(/[^0-9]/g, ""))
        .filter(Boolean)
);

const normalizeBlockCount = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed)
        ? Math.min(6, Math.max(1, Math.trunc(parsed)))
        : DEFAULT_SETTINGS.blockCount;
};

const normalizeBoolean = (value, fallback) => value === undefined ? fallback : Boolean(value);

const normalizeCacheBudgetMb = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed)
        ? Math.max(MIN_CACHE_BUDGET_MB, Math.round(parsed))
        : DEFAULT_SETTINGS.cacheBudgetMb;
};

// Reads what someone typed into the add field: slugs, block IDs or Are.na
// links, separated by spaces or commas. A link decides its own kind; a bare
// value takes the kind chosen next to the field.
export const parseSourceInput = (text, kind = "channel") => {
    const sources = [];
    const invalid = [];
    String(text ?? "").split(/[\s,]+/).filter(Boolean).forEach((token) => {
        const link = token.match(/^(?:https?:\/\/)?(?:www\.)?are\.na\/([^?#]*)/i);
        if (link) {
            const segments = link[1].split("/").filter(Boolean).map((segment) => {
                try {
                    return decodeURIComponent(segment);
                } catch {
                    return segment;
                }
            });
            if (segments[0]?.toLowerCase() === "block" && /^\d+$/.test(segments[1] || "")) {
                sources.push({ kind: "block", value: segments[1] });
            } else if (segments.length >= 2 && segments[0].toLowerCase() !== "block") {
                sources.push({ kind: "channel", value: segments[1].toLowerCase() });
            } else {
                invalid.push(token);
            }
        } else if (kind === "block") {
            const id = token.replace(/^#/, "");
            if (/^\d+$/.test(id)) {
                sources.push({ kind: "block", value: id });
            } else {
                invalid.push(token);
            }
        } else if (/^[\w-]+$/.test(token)) {
            sources.push({ kind: "channel", value: token.toLowerCase() });
        } else {
            invalid.push(token);
        }
    });
    return { sources, invalid };
};

export const canonicalizeSettings = (value = DEFAULT_SETTINGS) => {
    const source = value && typeof value === "object" ? value : DEFAULT_SETTINGS;
    const filters = normalizeStringArray(source.filters).filter((filter) => BLOCK_TYPES.includes(filter));
    const channelSlugs = normalizeChannelSlugs(source.channelSlugs);
    const typedChannels = new Set(channelSlugs);

    return {
        ...DEFAULT_SETTINGS,
        ...source,
        channelSlugs,
        blockIds: normalizeBlockIds(source.blockIds),
        filters: filters.length ? filters : [...DEFAULT_SETTINGS.filters],
        blockCount: normalizeBlockCount(source.blockCount),
        showHeader: normalizeBoolean(source.showHeader, DEFAULT_SETTINGS.showHeader),
        showFooter: normalizeBoolean(source.showFooter, DEFAULT_SETTINGS.showFooter),
        theme: THEMES.includes(source.theme) ? source.theme : DEFAULT_SETTINGS.theme,
        color: COLORS.includes(source.color) ? source.color : DEFAULT_SETTINGS.color,
        tileSize: TILE_SIZE_OPTIONS.includes(source.tileSize) ? source.tileSize : DEFAULT_SETTINGS.tileSize,
        includeFeed: Boolean(source.includeFeed),
        // A channel lives in one list only. A typed slug wins, because it
        // survives disconnecting the account and account picks do not.
        accountChannelSlugs: normalizeChannelSlugs(source.accountChannelSlugs)
            .filter((slug) => !typedChannels.has(slug)),
        cacheBudgetMb: normalizeCacheBudgetMb(source.cacheBudgetMb),
        barLayout: normalizeBarLayout(source.barLayout),
        dateFormat: normalizeDateFormat(source.dateFormat),
        timeFormat: normalizeTimeFormat(source.timeFormat),
        blockMetaFields: normalizeBlockMetaFields(source.blockMetaFields)
    };
};

export const classifySettingsChanges = (next, current) => {
    if (!current) {
        return {
            changed: true,
            sourcesChanged: true,
            selectionChanged: true,
            displayChanged: true
        };
    }

    const candidate = canonicalizeSettings(next);
    const saved = canonicalizeSettings(current);
    const sourcesChanged = SOURCE_FIELDS.some((field) => !fieldEquals(field, candidate[field], saved[field]));
    const selectionChanged = SELECTION_FIELDS.some((field) => !fieldEquals(field, candidate[field], saved[field]));
    const displayChanged = DISPLAY_FIELDS.some((field) => !fieldEquals(field, candidate[field], saved[field]));
    return {
        changed: sourcesChanged || selectionChanged || displayChanged,
        sourcesChanged,
        selectionChanged,
        displayChanged
    };
};

const fieldEquals = (field, left, right) => {
    if (SET_FIELDS.has(field)) {
        return left.length === right.length && left.every((value) => right.includes(value));
    }
    if (ARRAY_FIELDS.has(field)) {
        return arraysEqual(left, right);
    }
    if (field === "barLayout") {
        return left.top.left === right.top.left &&
            left.top.right === right.top.right &&
            left.bottom.left === right.bottom.left &&
            left.bottom.right === right.bottom.right;
    }
    return left === right;
};

const arraysEqual = (left, right) => left.length === right.length && left.every((value, index) => value === right[index]);
