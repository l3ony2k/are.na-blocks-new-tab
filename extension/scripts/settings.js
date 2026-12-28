import {
    BLOCK_TYPES,
    CACHE_STALE_AFTER_MS,
    CACHE_STATE,
    DEFAULT_SETTINGS,
    MEBIBYTE,
    STORAGE_KEYS,
    TILE_SIZE_OPTIONS
} from "./constants.js";
import { storage } from "./extension-api.js";
import {
    DEFAULT_CACHE_STATE,
    clearArenaAccountState,
    getArenaAuth,
    getSettings,
    saveArenaAuth,
    saveSettings
} from "./storage.js";
import { connectArenaAccount, loadArenaAccountCatalog } from "./arena-account.js";
import { requestArenaAuthenticationPermission } from "./arena-permission.js";
import { createBarEditor } from "./bar-customization.js";
import { enhanceSelects } from "./custom-select.js";
import { canonicalizeSettings, classifySettingsChanges, parseSourceInput } from "./settings-model.js";
import { applyTheme, previewTheme } from "./theme.js";
import { formatRelativeTime } from "./time.js";
import { runtimeCacheLifecycle } from "./cache-refresh.js";
import { clear, estimateBrowserStorage, listBlocks } from "./cache-store.js";

const EMPTY_AUTH = { token: "", user: null };

const state = {
    settings: canonicalizeSettings(),
    auth: { ...EMPTY_AUTH },
    overview: null,
    cacheMeta: {
        state: CACHE_STATE.idle,
        lastUpdated: 0,
        lastError: null
    },
    ownedChannels: [],
    followedChannels: [],
    ownedTotal: 0,
    followedTotal: 0,
    catalogLoaded: false,
    catalogFailed: false,
    catalogView: "owned",
    manualChannelSlugs: [],
    manualBlockIds: [],
    accountChannelSelection: new Set(),
    working: false,
    sourcesDirty: false,
    displayDirty: false,
    poolBlocks: [],
    poolBlocksOffset: 0,
    poolBlocksRevision: 0,
    poolBlocksLoading: false
};

let settingsScrollFrame = null;
let cacheClockTimer = null;

const elements = {
    form: document.getElementById("settings-form"),
    contentArea: document.getElementById("content-area"),
    sourceList: document.getElementById("source-list"),
    sourceTotal: document.getElementById("source-total"),
    sourceInput: document.getElementById("source-input"),
    sourceAddButton: document.getElementById("source-add-button"),
    sourceAddNote: document.getElementById("source-add-note"),
    sourceKindRadios: document.querySelectorAll("input[name='sourceKind']"),
    poolSourcesFieldset: document.getElementById("pool-sources-fieldset"),
    blockCount: document.getElementById("block-count"),
    blockCountOutput: document.getElementById("block-count-output"),
    tileSize: document.getElementById("tile-size"),
    tileSizeOutput: document.getElementById("tile-size-output"),
    showHeader: document.getElementById("show-header"),
    showFooter: document.getElementById("show-footer"),
    includeFeed: document.getElementById("include-feed"),
    filters: document.querySelectorAll("input[name='filters']"),
    themeRadios: document.querySelectorAll("input[name='theme']"),
    colorRadios: document.querySelectorAll("input[name='color']"),
    blockMetaFields: document.querySelectorAll("input[name='blockMetaFields']"),
    barComponentSelects: document.querySelectorAll("select[data-bar-slot]"),
    barFormatOptions: document.getElementById("bar-format-options"),
    dateFormatField: document.getElementById("date-format-field"),
    timeFormatField: document.getElementById("time-format-field"),
    dateFormat: document.getElementById("date-format"),
    timeFormat: document.getElementById("time-format"),
    settingsAccessWarning: document.getElementById("settings-access-warning"),
    cacheInfo: document.getElementById("cache-info"),
    clearCacheButton: document.getElementById("clear-cache-button"),
    clearCacheDialog: document.getElementById("clear-cache-dialog"),
    clearCacheCancelButton: document.getElementById("clear-cache-cancel"),
    clearCacheConfirmButton: document.getElementById("clear-cache-confirm"),
    disconnectArenaDialog: document.getElementById("disconnect-arena-dialog"),
    disconnectArenaCancelButton: document.getElementById("disconnect-arena-cancel"),
    disconnectArenaConfirmButton: document.getElementById("disconnect-arena-confirm"),
    saveRefreshButton: document.getElementById("save-refresh"),
    sourceSaveButtons: document.querySelectorAll(".source-save-button"),
    displaySaveButton: document.getElementById("save-display"),
    backButton: document.getElementById("back-button"),
    saveAllButton: document.getElementById("save-all-button"),
    unsavedIndicator: document.getElementById("unsaved-indicator"),
    settingsStatus: document.getElementById("settings-status"),
    navButtons: document.querySelectorAll("[data-settings-nav]"),
    pages: Array.from(document.querySelectorAll("[data-settings-page]")),
    arenaToken: document.getElementById("arena-token"),
    connectArenaButton: document.getElementById("connect-arena"),
    disconnectArenaButton: document.getElementById("disconnect-arena"),
    accountTokenPanel: document.getElementById("account-token-panel"),
    reloadAccountChannelsButton: document.getElementById("reload-account-channels"),
    accountSummary: document.getElementById("account-summary"),
    accountConnectPrompt: document.getElementById("account-connect-prompt"),
    accountConnectLink: document.getElementById("account-connect-link"),
    accountPicker: document.getElementById("account-picker"),
    accountChannelPicker: document.getElementById("account-channel-picker"),
    accountChannelNote: document.getElementById("account-channel-note"),
    catalogViewRadios: document.querySelectorAll("input[name='catalogView']"),
    channelFilter: document.getElementById("channel-filter"),
    ownedChannelCount: document.getElementById("owned-channel-count"),
    followedChannelCount: document.getElementById("followed-channel-count"),
    currentPoolBlocks: document.getElementById("current-pool-blocks"),
    currentPoolChart: document.getElementById("current-pool-chart"),
    currentPoolTypeLegend: document.getElementById("current-pool-type-legend"),
    currentPoolTotal: document.getElementById("current-pool-total"),
    currentPoolSize: document.getElementById("current-pool-size"),
    currentPoolBudget: document.getElementById("current-pool-budget"),
    poolBlocksDetails: document.getElementById("pool-blocks-details"),
    poolShowMoreButton: document.getElementById("pool-show-more"),
    manageCacheButton: document.getElementById("manage-cache-button"),
    manageCacheDialog: document.getElementById("manage-cache-dialog"),
    manageCacheCloseButton: document.getElementById("manage-cache-close"),
    manageCacheCount: document.getElementById("manage-cache-count"),
    manageCacheSize: document.getElementById("manage-cache-size"),
    manageCacheBudgetLabel: document.getElementById("manage-cache-budget-label"),
    manageBrowserStorage: document.getElementById("manage-browser-storage"),
    cacheBudgetInput: document.getElementById("cache-budget-mb"),
    cacheBudgetFeedback: document.getElementById("cache-budget-feedback"),
    cacheOverBudgetNotice: document.getElementById("cache-over-budget-notice"),
    saveCacheBudgetButton: document.getElementById("save-cache-budget"),
    refreshCacheNowButton: document.getElementById("refresh-cache-now"),
    cacheApprovalNotice: document.getElementById("cache-approval-notice"),
    reviewCacheApprovalButton: document.getElementById("review-cache-approval"),
    cacheApprovalDialog: document.getElementById("cache-approval-dialog"),
    cacheApprovalDescription: document.getElementById("cache-approval-dialog-description"),
    cacheApprovalQuota: document.getElementById("cache-approval-quota"),
    cacheApprovalKeepButton: document.getElementById("cache-approval-keep"),
    cacheApprovalReviewSourcesButton: document.getElementById("cache-approval-review-sources"),
    cacheApprovalIncreaseButton: document.getElementById("cache-approval-increase")
};

// Separates small facts on one line: space, not a dot.
const GAP = "\u2003";

const SOURCE_HINT = "Paste a link such as are.na/lok/ephemeral-visions or are.na/block/40240825";

const CLOSE_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

const TILE_SIZE_LABEL_MAP = {
    auto: "Auto",
    xs: "Extra small",
    s: "Small",
    m: "Medium",
    l: "Large",
    xl: "Extra large"
};

const POOL_TYPE_COLORS = {
    Image: "#d97745",
    Text: "#3b82a0",
    Link: "#7b61a8",
    Attachment: "#5b8c5a",
    Embed: "#b58a3b",
    Channel: "#b0526d"
};

const barEditor = createBarEditor({
    selects: elements.barComponentSelects,
    formatOptions: elements.barFormatOptions,
    dateFormatField: elements.dateFormatField,
    timeFormatField: elements.timeFormatField
});
enhanceSelects(document);

const sanitizeErrorLabel = (message) => {
    if (!message || typeof message !== "string") {
        return "Error";
    }
    const lower = message.toLowerCase();
    if (lower.includes("failed to fetch") || lower.includes("network") || lower.includes("offline")) {
        return "Offline";
    }
    if (lower.includes("timeout") || lower.includes("aborted") || /\(504\)/.test(message)) {
        return "Timeout";
    }
    // Are.na answers 401 for a private or misspelled channel even without a
    // token, so name the channel instead of blaming the token.
    const channel = message.match(/Channel "([^"]+)"/)?.[1];
    if (channel && /\((401|403|404)\)/.test(message)) {
        return `Channel "${channel}" is private or missing`;
    }
    if (/\(401\)/.test(message) || /\(403\)/.test(message)) {
        return "Invalid or unauthorized token";
    }
    if (/\(404\)/.test(message) || lower.includes("not found")) {
        return "Not found";
    }
    if (/\(429\)/.test(message) || lower.includes("rate limit")) {
        return "Rate limited";
    }
    if (lower.includes("quota") || lower.includes("storage limit")) {
        return "Local cache is full";
    }
    const stripped = message.replace(/<[^>]*>/g, "").trim();
    return stripped.length > 60 ? `${stripped.slice(0, 57)}...` : stripped || "Error";
};

const checkedValues = (inputs) => Array.from(inputs).filter((input) => input.checked).map((input) => input.value);

const openDialog = (dialog) => {
    if (!dialog) {
        return;
    }
    if (typeof dialog.showModal === "function") {
        dialog.showModal();
    } else {
        dialog.setAttribute("open", "");
    }
};

const closeDialog = (dialog) => {
    if (!dialog?.open) {
        return;
    }
    if (typeof dialog.close === "function") {
        dialog.close();
    } else {
        dialog.removeAttribute("open");
    }
};

const suggestBudgetMb = (estimatedBytes) => Math.max(5, Math.ceil((estimatedBytes / MEBIBYTE) / 5) * 5);

async function init() {
    try {
        await hydrateState();
        populateForm();
        applyTheme(state.settings);
        updateCacheInfo();
        renderAccountState();
        wireEvents();
        if (state.auth.token) {
            await loadAccountCatalog({ quiet: true });
        }
        const initialSection = readSectionFromHash();
        setActiveSettingsSection(initialSection);
        if (window.location.hash) {
            requestAnimationFrame(() => scrollToSettingsSection(initialSection, { behavior: "auto", updateHash: false }));
        }
        updateDirtyState();
        cacheClockTimer = window.setInterval(renderCacheStatusText, 60 * 1000);
    } catch (error) {
        console.error("Failed to init settings", error);
        showStatus(`Error: ${sanitizeErrorLabel(error.message)}`);
    }
}

async function hydrateState() {
    const [settings, auth, overview] = await Promise.all([
        getSettings(),
        getArenaAuth(),
        runtimeCacheLifecycle.read()
    ]);
    state.settings = settings;
    state.auth = auth;
    state.overview = overview;
    state.cacheMeta = {
        ...state.cacheMeta,
        ...overview.status,
        lastUpdated: overview.status.lastUpdated || overview.fetchedAt || 0
    };
    state.poolBlocksRevision = overview.status.revision;
}

function populateForm(settings = state.settings) {
    syncSourceState(settings);
    if (elements.sourceInput) {
        elements.sourceInput.value = "";
    }
    setSourceNote();
    if (elements.blockCount) {
        elements.blockCount.value = String(settings.blockCount);
        updateBlockCountOutput();
    }
    if (elements.tileSize) {
        elements.tileSize.value = String(Math.max(0, TILE_SIZE_OPTIONS.indexOf(settings.tileSize)));
        updateTileSizeOutput();
    }
    if (elements.showHeader) {
        elements.showHeader.checked = settings.showHeader;
    }
    if (elements.showFooter) {
        elements.showFooter.checked = settings.showFooter;
    }
    if (elements.includeFeed) {
        elements.includeFeed.checked = Boolean(settings.includeFeed);
    }

    const selectedFilters = new Set(settings.filters);
    elements.filters.forEach((checkbox) => {
        checkbox.checked = selectedFilters.has(checkbox.value) || (!selectedFilters.size && BLOCK_TYPES.includes(checkbox.value));
    });

    elements.themeRadios.forEach((radio) => {
        radio.checked = radio.value === settings.theme;
    });
    elements.colorRadios.forEach((radio) => {
        radio.checked = radio.value === settings.color;
    });
    barEditor.write(settings.barLayout);
    if (elements.dateFormat) {
        elements.dateFormat.value = settings.dateFormat;
    }
    if (elements.timeFormat) {
        elements.timeFormat.value = settings.timeFormat;
    }
    const selectedMetaFields = new Set(settings.blockMetaFields);
    elements.blockMetaFields.forEach((checkbox) => {
        checkbox.checked = selectedMetaFields.has(checkbox.value);
    });
    updateSettingsAccessWarning();

    renderAccountCatalog();
    renderSourceList();
}

function wireEvents() {
    elements.form?.addEventListener("reset", handleReset);
    elements.blockCount?.addEventListener("input", () => {
        updateBlockCountOutput();
        updateDirtyState();
    });
    elements.tileSize?.addEventListener("input", () => {
        updateTileSizeOutput();
        updateDirtyState();
    });
    // The chart is a canvas, so it keeps its colours until it is drawn again.
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redrawPoolChart);
    [...elements.themeRadios, ...elements.colorRadios].forEach((radio) => {
        radio.addEventListener("change", () => {
            previewTheme(getSelectedTheme());
            redrawPoolChart();
            updateDirtyState();
        });
    });
    elements.barComponentSelects.forEach((select) => {
        select.addEventListener("change", handleBarComponentChange);
    });
    [elements.dateFormat, elements.timeFormat].forEach((select) => {
        select?.addEventListener("change", updateDirtyState);
    });
    elements.blockMetaFields.forEach((checkbox) => {
        checkbox.addEventListener("change", updateDirtyState);
    });
    [elements.showHeader, elements.showFooter].forEach((checkbox) => {
        checkbox?.addEventListener("change", updateSettingsAccessWarning);
    });
    elements.sourceSaveButtons.forEach((button) => button.addEventListener("click", handleSourcesSave));
    elements.manageCacheButton?.addEventListener("click", handleManageCacheOpen);
    elements.manageCacheCloseButton?.addEventListener("click", closeManageCacheDialog);
    elements.saveCacheBudgetButton?.addEventListener("click", handleSaveCacheBudget);
    elements.cacheBudgetInput?.addEventListener("input", handleCacheBudgetInput);
    elements.refreshCacheNowButton?.addEventListener("click", handleRefreshCacheNow);
    elements.reviewCacheApprovalButton?.addEventListener("click", openCacheApprovalDialog);
    elements.cacheApprovalKeepButton?.addEventListener("click", closeCacheApprovalDialog);
    elements.cacheApprovalReviewSourcesButton?.addEventListener("click", handleReviewSources);
    elements.cacheApprovalIncreaseButton?.addEventListener("click", handleApproveCacheIncrease);
    elements.poolBlocksDetails?.addEventListener("toggle", handlePoolBlocksToggle);
    elements.poolShowMoreButton?.addEventListener("click", loadMorePoolBlocks);
    elements.clearCacheButton?.addEventListener("click", handleClearCacheOpen);
    elements.clearCacheCancelButton?.addEventListener("click", handleClearCacheCancel);
    elements.clearCacheConfirmButton?.addEventListener("click", handleClearCacheConfirm);
    elements.disconnectArenaCancelButton?.addEventListener("click", closeDisconnectArenaDialog);
    elements.disconnectArenaConfirmButton?.addEventListener("click", handleDisconnectArenaConfirm);
    elements.displaySaveButton?.addEventListener("click", handleDisplaySave);
    elements.backButton?.addEventListener("click", handleBack);
    elements.saveAllButton?.addEventListener("click", handleSaveAll);
    elements.connectArenaButton?.addEventListener("click", handleConnectArena);
    elements.disconnectArenaButton?.addEventListener("click", handleDisconnectArena);
    elements.reloadAccountChannelsButton?.addEventListener("click", () => loadAccountCatalog());
    elements.navButtons.forEach((button) => {
        button.addEventListener("click", handleSettingsNavClick);
    });
    elements.contentArea?.addEventListener("scroll", handleSettingsScroll, { passive: true });
    window.addEventListener("resize", () => {
        handleSettingsScroll();
        redrawPoolChart();
    }, { passive: true });
    window.addEventListener("hashchange", () => {
        scrollToSettingsSection(readSectionFromHash(), { behavior: getSettingsScrollBehavior(), updateHash: false });
    });

    [elements.showHeader, elements.showFooter].forEach((control) => {
        control?.addEventListener("change", updateDirtyState);
    });
    elements.includeFeed?.addEventListener("change", handleSourcesChanged);
    elements.filters.forEach((checkbox) => checkbox.addEventListener("change", () => {
        updateDirtyState();
        renderPoolTypeOverview();
        renderSourceTotal();
    }));
    elements.sourceAddButton?.addEventListener("click", handleSourceAdd);
    elements.sourceInput?.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            handleSourceAdd();
        }
    });
    elements.sourceKindRadios.forEach((radio) => radio.addEventListener("change", updateSourceInputHint));
    elements.sourceList?.addEventListener("click", handleSourceRemove);
    elements.accountConnectLink?.addEventListener("click", handleConnectPromptClick);
    elements.accountChannelPicker?.addEventListener("change", handleAccountChannelChange);
    elements.catalogViewRadios.forEach((radio) => radio.addEventListener("change", () => {
        state.catalogView = radio.value;
        renderAccountCatalog();
    }));
    elements.channelFilter?.addEventListener("input", () => renderAccountCatalog());

    document.querySelectorAll("[data-dialog-dismiss]").forEach((button) => {
        button.addEventListener("click", () => document.getElementById(button.dataset.dialogDismiss)?.click());
    });

    storage?.onChanged?.addListener(handleStorageChange);
}

function readSectionFromHash() {
    const requested = window.location.hash.replace(/^#/, "");
    return elements.pages.some(page => page.dataset.settingsPage === requested) ? requested : "sources";
}

function getSettingsSection(sectionName) {
    return elements.pages.find(page => page.dataset.settingsPage === sectionName) || elements.pages[0] || null;
}

function setActiveSettingsSection(sectionName) {
    const nextSection = getSettingsSection(sectionName)?.dataset.settingsPage || "sources";
    elements.navButtons.forEach((button) => {
        const active = button.dataset.settingsNav === nextSection;
        button.classList.toggle("is-active", active);
        if (active) {
            button.setAttribute("aria-current", "location");
        } else {
            button.removeAttribute("aria-current");
        }
    });
}

function getSettingsScrollBehavior() {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

function scrollToSettingsSection(sectionName, { behavior = "auto", updateHash = true } = {}) {
    const section = getSettingsSection(sectionName);
    if (!section) {
        return;
    }
    setActiveSettingsSection(section.dataset.settingsPage);
    section.scrollIntoView({ behavior, block: "start" });
    if (updateHash && window.location.hash !== `#${section.dataset.settingsPage}`) {
        window.history.replaceState(null, "", `#${section.dataset.settingsPage}`);
    }
}

function handleSettingsNavClick(event) {
    event.preventDefault();
    scrollToSettingsSection(event.currentTarget.dataset.settingsNav, { behavior: getSettingsScrollBehavior() });
}

function handleSettingsScroll() {
    if (settingsScrollFrame) {
        return;
    }
    settingsScrollFrame = requestAnimationFrame(() => {
        settingsScrollFrame = null;
        updateActiveSettingsSection();
    });
}

function updateActiveSettingsSection() {
    const contentArea = elements.contentArea;
    const sections = elements.pages;
    if (!contentArea || !sections.length) {
        return;
    }
    const contentRect = contentArea.getBoundingClientRect();
    const readingLine = contentRect.top + Math.min(180, Math.max(80, contentRect.height * 0.25));
    let current = sections[0];
    sections.forEach((section) => {
        if (section.getBoundingClientRect().top <= readingLine) {
            current = section;
        }
    });
    if (contentArea.scrollTop + contentArea.clientHeight >= contentArea.scrollHeight - 2) {
        current = sections[sections.length - 1];
    }
    setActiveSettingsSection(current.dataset.settingsPage);
}

function getSelectedTheme() {
    return {
        theme: checkedValues(elements.themeRadios)[0] || DEFAULT_SETTINGS.theme,
        color: checkedValues(elements.colorRadios)[0] || DEFAULT_SETTINGS.color
    };
}

function getSourceKind() {
    return checkedValues(elements.sourceKindRadios)[0] || "channel";
}

function getPoolChannelSlugs() {
    return [...new Set([...state.manualChannelSlugs, ...getSelectedAccountChannelSlugs()])];
}

function syncSourceState(settings) {
    state.manualChannelSlugs = [...settings.channelSlugs];
    state.manualBlockIds = [...settings.blockIds];
    state.accountChannelSelection = new Set(settings.accountChannelSlugs);
}

// Re-renders everything that shows the pool after any source edit.
function handleSourcesChanged() {
    renderSourceList();
    renderAccountCatalog();
    updateDirtyState();
}

function setSourceNote(message = SOURCE_HINT, tone = "") {
    if (!elements.sourceAddNote) {
        return;
    }
    elements.sourceAddNote.textContent = message;
    elements.sourceAddNote.dataset.state = tone;
}

function updateSourceInputHint() {
    if (elements.sourceInput) {
        elements.sourceInput.placeholder = getSourceKind() === "block" ? "Block ID or Are.na link" : "Slug or Are.na link";
    }
}

const listNames = (values) => values.length > 2
    ? `${values.slice(0, 2).join(", ")} and ${values.length - 2} more`
    : values.join(" and ");

function handleSourceAdd() {
    const text = elements.sourceInput?.value || "";
    if (!text.trim()) {
        elements.sourceInput?.focus();
        return;
    }
    const { sources, invalid } = parseSourceInput(text, getSourceKind());
    const channels = new Set(getPoolChannelSlugs());
    const blocks = new Set(state.manualBlockIds);
    const added = [];
    const duplicates = [];
    sources.forEach(({ kind, value }) => {
        const known = kind === "block" ? blocks : channels;
        const label = kind === "block" ? `block ${value}` : value;
        if (known.has(value)) {
            duplicates.push(label);
            return;
        }
        known.add(value);
        (kind === "block" ? state.manualBlockIds : state.manualChannelSlugs).push(value);
        added.push(label);
    });
    // Unreadable text stays in the field so it can be corrected.
    elements.sourceInput.value = invalid.join(" ");
    const notes = [];
    if (added.length) {
        notes.push(`Added ${listNames(added)}, fetched when you save`);
    }
    if (duplicates.length) {
        notes.push(`${listNames(duplicates)} ${duplicates.length === 1 ? "is" : "are"} already in your pool`);
    }
    if (invalid.length) {
        notes.push(`Could not read ${listNames(invalid)}`);
    }
    setSourceNote(notes.join(". "), invalid.length && !added.length ? "error" : "");
    if (added.length) {
        handleSourcesChanged();
    }
}

function handleSourceRemove(event) {
    const button = event.target.closest("button[data-remove-kind]");
    if (!button) {
        return;
    }
    const { removeKind: kind, value } = button.dataset;
    if (kind === "block") {
        state.manualBlockIds = state.manualBlockIds.filter((id) => id !== value);
    } else if (kind === "feed") {
        elements.includeFeed.checked = false;
    } else {
        state.manualChannelSlugs = state.manualChannelSlugs.filter((slug) => slug !== value);
        state.accountChannelSelection.delete(value);
    }
    const buttons = [...elements.sourceList.querySelectorAll("button[data-remove-kind]")];
    const index = buttons.indexOf(button);
    handleSourcesChanged();
    const remaining = elements.sourceList.querySelectorAll("button[data-remove-kind]");
    (remaining[Math.min(index, remaining.length - 1)] || elements.sourceInput)?.focus();
}

function handleConnectPromptClick(event) {
    event.preventDefault();
    scrollToSettingsSection("account", { behavior: getSettingsScrollBehavior() });
    elements.arenaToken?.focus({ preventScroll: true });
}

function getFailedChannelSlug() {
    if (state.cacheMeta.state !== CACHE_STATE.error) {
        return null;
    }
    return String(state.cacheMeta.lastError || "").match(/Channel "([^"]+)"/)?.[1] || null;
}

function getCatalogChannel(slug) {
    const owned = state.ownedChannels.find((channel) => channel.slug === slug);
    if (owned) {
        return { ...owned, origin: "your channel" };
    }
    const followed = state.followedChannels.find((channel) => channel.slug === slug);
    return followed ? { ...followed, origin: "following" } : null;
}

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

function createSourceRow({ kind, kindLabel, title, meta, status, statusTone = "", statusTitle = "", value, removeLabel }) {
    const item = document.createElement("li");
    item.className = "source-row";
    item.dataset.kind = kind;
    const kindNode = document.createElement("span");
    kindNode.className = "source-kind";
    kindNode.textContent = kindLabel;
    const copy = document.createElement("span");
    copy.className = "source-copy";
    const titleNode = document.createElement("strong");
    titleNode.textContent = title;
    const metaNode = document.createElement("small");
    metaNode.textContent = meta;
    copy.append(titleNode, metaNode);
    const statusNode = document.createElement("span");
    statusNode.className = "source-status";
    statusNode.textContent = status;
    if (statusTone) {
        statusNode.dataset.tone = statusTone;
    }
    if (statusTitle) {
        statusNode.title = statusTitle;
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "icon-button source-remove";
    remove.dataset.removeKind = kind;
    remove.dataset.value = value;
    remove.setAttribute("aria-label", removeLabel);
    remove.innerHTML = CLOSE_ICON;
    item.append(kindNode, copy, statusNode, remove);
    return item;
}

function renderSourceList() {
    if (!elements.sourceList) {
        return;
    }
    const sources = state.overview?.sources || {};
    const cached = Boolean(state.overview?.blockCount);
    const cachedChannels = new Set(cached ? sources.channels || [] : []);
    const cachedBlocks = new Set(cached ? sources.blockIds || [] : []);
    const channelCounts = sources.channelCounts || null;
    const channelTitles = sources.channelTitles || {};
    const failedSlug = getFailedChannelSlug();
    const accountSlugs = getSelectedAccountChannelSlugs();
    const rows = [];

    const statusFor = (slug) => {
        if (slug === failedSlug) {
            return { status: "failed", statusTone: "error", statusTitle: state.cacheMeta.lastError || "" };
        }
        if (!cachedChannels.has(slug)) {
            return { status: "new", statusTone: "pending", statusTitle: "Fetched when you save" };
        }
        if (channelCounts && Number.isFinite(channelCounts[slug])) {
            return { status: plural(channelCounts[slug], "block") };
        }
        return { status: "cached" };
    };

    const channelRow = (slug, origin) => {
        const catalog = getCatalogChannel(slug);
        const title = catalog?.title || channelTitles[slug] || "";
        return createSourceRow({
            kind: "channel",
            kindLabel: "Channel",
            title: title || slug,
            meta: title ? `${slug}${GAP}${origin}` : origin,
            value: slug,
            removeLabel: `Remove ${title || slug} from your pool`,
            ...statusFor(slug)
        });
    };

    state.manualChannelSlugs.forEach((slug) => rows.push(channelRow(slug, "added by you")));
    accountSlugs.forEach((slug) => rows.push(channelRow(slug, getCatalogChannel(slug)?.origin || "from your account")));

    state.manualBlockIds.forEach((id) => {
        let status = { status: "new", statusTone: "pending", statusTitle: "Fetched when you save" };
        if (cachedBlocks.has(id)) {
            status = Array.isArray(sources.foundBlockIds) && !sources.foundBlockIds.includes(id)
                ? { status: "missing", statusTone: "error", statusTitle: "Are.na returned no block with this ID" }
                : { status: "1 block" };
        }
        rows.push(createSourceRow({
            kind: "block",
            kindLabel: "Block",
            title: id,
            meta: "added by you",
            value: id,
            removeLabel: `Remove block ${id} from your pool`,
            ...status
        }));
    });

    if (state.auth.token && elements.includeFeed?.checked) {
        const feedStatus = cached && sources.feed
            ? { status: Number.isFinite(sources.feedCount) ? plural(sources.feedCount, "block") : "cached" }
            : { status: "new", statusTone: "pending", statusTitle: "Fetched when you save" };
        rows.push(createSourceRow({
            kind: "feed",
            kindLabel: "Feed",
            title: "Your feed",
            meta: `latest items${GAP}from your account`,
            value: "feed",
            removeLabel: "Remove your feed from your pool",
            ...feedStatus
        }));
    }

    elements.sourceList.replaceChildren(...rows);
    if (!rows.length) {
        const empty = document.createElement("li");
        empty.className = "source-empty";
        empty.textContent = "Nothing here yet. Add a channel below and new tabs will draw from it.";
        elements.sourceList.appendChild(empty);
    }
    renderSourceTotal();
}

function renderSourceTotal() {
    if (!elements.sourceTotal) {
        return;
    }
    const blockCount = state.overview?.blockCount || 0;
    if (!blockCount) {
        elements.sourceTotal.textContent = "Nothing cached yet. Save & refresh to fetch these sources";
        return;
    }
    const counts = getPoolTypeCounts();
    const matching = [...getActivePoolTypes()].reduce((total, type) => total + (counts[type] || 0), 0);
    const parts = [`${plural(blockCount, "block")} cached`, `${matching} match your filters`];
    const sources = state.overview?.sources || {};
    if (sources.channelCounts) {
        const summed = Object.values(sources.channelCounts).reduce((total, count) => total + count, 0) +
            (sources.foundBlockIds?.length || 0) + (sources.feedCount || 0);
        if (summed > blockCount) {
            parts.push("blocks in more than one source count once");
        }
    }
    if (state.sourcesDirty) {
        parts.push("changes apply when you save");
    }
    elements.sourceTotal.textContent = parts.join(GAP);
}

function gatherSourceSettings() {
    const filters = checkedValues(elements.filters);
    return {
        channelSlugs: [...state.manualChannelSlugs],
        blockIds: [...state.manualBlockIds],
        filters: filters.length ? filters : [...BLOCK_TYPES],
        includeFeed: Boolean(state.auth.token && elements.includeFeed?.checked),
        accountChannelSlugs: getSelectedAccountChannelSlugs()
    };
}

function gatherDisplaySettings() {
    const blockCount = Math.min(6, Math.max(1, Number(elements.blockCount?.value || DEFAULT_SETTINGS.blockCount)));
    const tileIndex = Number(elements.tileSize?.value || 0);
    return {
        blockCount,
        showHeader: Boolean(elements.showHeader?.checked),
        showFooter: Boolean(elements.showFooter?.checked),
        tileSize: TILE_SIZE_OPTIONS[tileIndex] || DEFAULT_SETTINGS.tileSize,
        ...getSelectedTheme(),
        barLayout: barEditor.read(),
        dateFormat: elements.dateFormat?.value || DEFAULT_SETTINGS.dateFormat,
        timeFormat: elements.timeFormat?.value || DEFAULT_SETTINGS.timeFormat,
        blockMetaFields: checkedValues(elements.blockMetaFields)
    };
}

const gatherFormSettings = () => ({
    ...gatherSourceSettings(),
    ...gatherDisplaySettings()
});

async function handleDisplaySave(event) {
    event.preventDefault();
    if (state.working) {
        return;
    }
    const nextSettings = { ...state.settings, ...gatherDisplaySettings() };
    if (!classifySettingsChanges(nextSettings, state.settings).changed) {
        showStatus("Display settings are already saved.");
        return;
    }
    updateWorking(true, "Saving display settings...");
    try {
        state.settings = await saveSettings(nextSettings);
        applyTheme(state.settings);
        updateDirtyState();
        showStatus("Display settings saved.");
    } catch (error) {
        console.error("Failed to save display settings", error);
        showStatus(`Save failed: ${sanitizeErrorLabel(error.message)}`);
    } finally {
        updateWorking(false);
    }
}

function handleReset(event) {
    event.preventDefault();
    populateForm(canonicalizeSettings());
    previewTheme(DEFAULT_SETTINGS);
    redrawPoolChart();
    updateDirtyState();
    showStatus("Defaults loaded. Save to apply.");
}

async function handleSourcesSave(event) {
    event?.preventDefault?.();
    if (state.working) {
        return;
    }
    if (elements.sourceInput?.value.trim()) {
        handleSourceAdd();
    }
    const nextSettings = { ...state.settings, ...gatherSourceSettings() };
    const changes = classifySettingsChanges(nextSettings, state.settings);
    const settingsChanged = changes.changed;
    const shouldRefresh = changes.sourcesChanged || !state.overview?.blockCount || !settingsChanged;
    updateWorking(true, shouldRefresh ? "Saving sources and refreshing cache..." : "Saving content filters...");
    try {
        if (settingsChanged) {
            state.settings = await saveSettings(nextSettings);
            syncSourceState(state.settings);
            handleSourcesChanged();
        }
        if (shouldRefresh) {
            const summary = await runtimeCacheLifecycle.refresh();
            await refreshOverview();
            showStatus(`Cache refreshed with ${summary?.blockCount || 0} block${summary?.blockCount === 1 ? "" : "s"}.`);
        } else {
            showStatus("Content filters saved. The existing cache was reused.");
        }
    } catch (error) {
        console.error("Refresh failed", error);
        showStatus(`Refresh failed: ${sanitizeErrorLabel(error.message)}`);
        if (error?.code === "CACHE_BUDGET_EXCEEDED" || error?.code === "CACHE_QUOTA_EXCEEDED") {
            await refreshOverview();
            openCacheApprovalDialog();
        }
    } finally {
        updateWorking(false);
    }
}

async function refreshOverview() {
    const overview = await runtimeCacheLifecycle.read();
    applyOverview(overview);
    return overview;
}

function applyOverview(overview) {
    const previousRevision = state.cacheMeta.revision;
    state.overview = overview;
    state.cacheMeta = {
        ...state.cacheMeta,
        ...overview.status,
        lastUpdated: overview.status.lastUpdated || overview.fetchedAt || 0
    };
    if (overview.status.revision !== previousRevision || !overview.blockCount) {
        state.poolBlocks = [];
        state.poolBlocksOffset = 0;
        state.poolBlocksRevision = overview.status.revision;
    }
    updateCacheInfo();
}

async function handleManageCacheOpen(event) {
    event?.preventDefault?.();
    if (state.working || !elements.manageCacheDialog) {
        return;
    }
    elements.manageCacheCount.textContent = String(state.overview?.blockCount || 0);
    elements.manageCacheSize.textContent = formatBytes(state.overview?.estimatedBytes || 0);
    elements.manageCacheBudgetLabel.textContent = `${state.settings.cacheBudgetMb} MiB`;
    elements.cacheBudgetInput.value = String(state.settings.cacheBudgetMb);
    elements.cacheBudgetInput.setCustomValidity("");
    elements.cacheBudgetInput.removeAttribute("aria-invalid");
    setCacheBudgetFeedback();
    const overBudget = (state.overview?.estimatedBytes || 0) > state.settings.cacheBudgetMb * MEBIBYTE;
    elements.cacheOverBudgetNotice.hidden = !overBudget;
    elements.cacheOverBudgetNotice.textContent = overBudget
        ? "The current cache is over budget. It will remain available, but a comparable refresh needs approval."
        : "";
    elements.manageBrowserStorage.textContent = "Checking...";
    openDialog(elements.manageCacheDialog);
    const estimate = await estimateBrowserStorage();
    if (!elements.manageCacheDialog.open) {
        return;
    }
    elements.manageBrowserStorage.textContent = estimate && estimate.usage !== null && estimate.quota !== null
        ? `${formatBytes(estimate.usage)} used of ${formatBytes(estimate.quota)}`
        : "Unavailable";
}

function closeManageCacheDialog(event) {
    event?.preventDefault?.();
    closeDialog(elements.manageCacheDialog);
}

async function handleSaveCacheBudget(event) {
    event.preventDefault();
    const budgetMb = validateCacheBudgetInput();
    if (budgetMb === null) {
        elements.cacheBudgetInput.focus();
        return;
    }
    try {
        state.settings = await saveSettings({ ...state.settings, cacheBudgetMb: budgetMb });
        elements.cacheBudgetInput.value = String(state.settings.cacheBudgetMb);
        elements.manageCacheBudgetLabel.textContent = `${state.settings.cacheBudgetMb} MiB`;
        setCacheBudgetFeedback(`Budget saved at ${state.settings.cacheBudgetMb} MiB. The current cache was not changed.`, "success");
        updateCacheInfo();
        showStatus("Cache budget saved. The current cache was not changed.");
    } catch (error) {
        setCacheBudgetFeedback(`Budget could not be saved: ${sanitizeErrorLabel(error.message)}`, "error");
    }
}

async function handleRefreshCacheNow(event) {
    event.preventDefault();
    const budgetMb = validateCacheBudgetInput();
    if (budgetMb === null) {
        elements.cacheBudgetInput.focus();
        return;
    }
    if (budgetMb !== state.settings.cacheBudgetMb) {
        setCacheBudgetFeedback("Save this budget before refreshing.", "info");
        elements.saveCacheBudgetButton?.focus();
        return;
    }
    closeManageCacheDialog();
    await runManualRefresh();
}

function handleCacheBudgetInput() {
    const budgetMb = validateCacheBudgetInput({ showValid: false });
    if (budgetMb !== null && budgetMb !== state.settings.cacheBudgetMb) {
        setCacheBudgetFeedback("Save this budget to apply it.", "info");
    } else if (budgetMb !== null) {
        setCacheBudgetFeedback();
    }
}

function validateCacheBudgetInput({ showValid = true } = {}) {
    const rawValue = elements.cacheBudgetInput?.value?.trim() || "";
    const budgetMb = Number(rawValue);
    const valid = rawValue !== "" && Number.isFinite(budgetMb) && budgetMb >= 5;
    const message = valid ? "" : "Enter a cache budget of at least 5 MiB.";
    elements.cacheBudgetInput?.setCustomValidity(message);
    if (valid) {
        elements.cacheBudgetInput?.removeAttribute("aria-invalid");
        if (showValid) {
            setCacheBudgetFeedback();
        }
        return budgetMb;
    }
    elements.cacheBudgetInput?.setAttribute("aria-invalid", "true");
    setCacheBudgetFeedback(message, "error");
    return null;
}

function setCacheBudgetFeedback(message = "", status = "") {
    if (!elements.cacheBudgetFeedback) {
        return;
    }
    elements.cacheBudgetFeedback.textContent = message;
    elements.cacheBudgetFeedback.dataset.state = status;
    elements.cacheBudgetFeedback.hidden = !message;
}

async function runManualRefresh() {
    if (state.working) {
        return;
    }
    updateWorking(true, "Refreshing cache...");
    try {
        const summary = await runtimeCacheLifecycle.refresh({ reason: "manual-settings" });
        await refreshOverview();
        showStatus(`Cache refreshed with ${summary.blockCount} block${summary.blockCount === 1 ? "" : "s"}.`);
    } catch (error) {
        await refreshOverview().catch(() => {});
        showStatus(`Refresh failed: ${sanitizeErrorLabel(error.message)}`);
        if (error?.code === "CACHE_BUDGET_EXCEEDED" || error?.code === "CACHE_QUOTA_EXCEEDED") {
            openCacheApprovalDialog();
        }
    } finally {
        updateWorking(false);
    }
}

function openCacheApprovalDialog(event) {
    event?.preventDefault?.();
    const pending = state.cacheMeta.pendingEstimate;
    if (!pending || !elements.cacheApprovalDialog) {
        return;
    }
    closeManageCacheDialog();
    const estimatedBytes = Number(pending.estimatedBytes) || 0;
    const blockCount = Number(pending.blockCount) || 0;
    const budgetBytes = Number(pending.budgetBytes) || state.settings.cacheBudgetMb * MEBIBYTE;
    elements.cacheApprovalDescription.textContent = `These sources contain ~ ${blockCount} blocks and may use ${formatBytes(estimatedBytes)}. Your current cache budget is ${formatBytes(budgetBytes)}.`;
    elements.cacheApprovalIncreaseButton.textContent = `Increase to ${suggestBudgetMb(estimatedBytes)} MiB and refresh`;
    const quotaInsufficient = pending.code === "CACHE_QUOTA_EXCEEDED";
    elements.cacheApprovalQuota.hidden = !quotaInsufficient;
    elements.cacheApprovalIncreaseButton.hidden = quotaInsufficient;
    openDialog(elements.cacheApprovalDialog);
}

function closeCacheApprovalDialog(event) {
    event?.preventDefault?.();
    closeDialog(elements.cacheApprovalDialog);
    elements.reviewCacheApprovalButton?.focus();
}

function handleReviewSources(event) {
    event.preventDefault();
    closeCacheApprovalDialog();
    elements.poolSourcesFieldset?.scrollIntoView({ behavior: getSettingsScrollBehavior(), block: "start" });
    elements.sourceInput?.focus({ preventScroll: true });
}

async function handleApproveCacheIncrease(event) {
    event.preventDefault();
    const pending = state.cacheMeta.pendingEstimate;
    if (!pending || pending.code === "CACHE_QUOTA_EXCEEDED") {
        return;
    }
    state.settings = await saveSettings({
        ...state.settings,
        cacheBudgetMb: suggestBudgetMb(Number(pending.estimatedBytes) || 0)
    });
    closeCacheApprovalDialog();
    updateCacheInfo();
    await runManualRefresh();
}

function handleClearCacheOpen(event) {
    event.preventDefault();
    if (state.working || !elements.clearCacheDialog || elements.clearCacheDialog.open) {
        return;
    }
    closeManageCacheDialog();
    openDialog(elements.clearCacheDialog);
}

function handleClearCacheCancel(event) {
    event.preventDefault();
    closeClearCacheDialog();
    elements.manageCacheButton?.focus();
}

async function handleClearCacheConfirm(event) {
    event.preventDefault();
    if (state.working) {
        return;
    }
    let cacheCleared = false;
    if (elements.clearCacheConfirmButton) {
        elements.clearCacheConfirmButton.disabled = true;
    }
    updateWorking(true, "Clearing cache...");
    try {
        await clear();
        await refreshOverview();
        updateDirtyState();
        cacheCleared = true;
        closeClearCacheDialog();
        showStatus("Cache cleared. Save & refresh to rebuild it.");
    } catch (error) {
        console.error("Failed to clear cache", error);
        showStatus(`Clear failed: ${sanitizeErrorLabel(error.message)}`);
    } finally {
        if (elements.clearCacheConfirmButton) {
            elements.clearCacheConfirmButton.disabled = false;
        }
        updateWorking(false);
        if (cacheCleared) {
            elements.manageCacheButton?.focus();
        }
    }
}

function closeClearCacheDialog() {
    closeDialog(elements.clearCacheDialog);
}

async function handleConnectArena(event) {
    event.preventDefault();
    if (state.working) {
        return;
    }
    const token = elements.arenaToken?.value?.trim() || "";
    if (!token) {
        showStatus("Connection failed: Enter an Are.na personal access token.");
        return;
    }
    updateWorking(true, "Connecting to Are.na...");
    try {
        const permissionGranted = await requestArenaAuthenticationPermission();
        if (!permissionGranted) {
            showStatus("Connection cancelled. Authentication data permission was not granted.");
            return;
        }
        const auth = await connectArenaAccount(token);
        state.auth = await saveArenaAuth(auth);
        if (elements.arenaToken) {
            elements.arenaToken.value = "";
        }
        state.catalogLoaded = false;
        renderAccountState();
        await loadAccountCatalog({ quiet: true });
        showStatus(`Connected as ${state.auth.user?.name || "Are.na user"}.`);
    } catch (error) {
        console.error("Are.na connection failed", error);
        showStatus(`Connection failed: ${sanitizeErrorLabel(error.message)}`);
    } finally {
        updateWorking(false);
    }
}

function handleDisconnectArena(event) {
    event.preventDefault();
    if (state.working) {
        return;
    }
    openDialog(elements.disconnectArenaDialog);
}

function closeDisconnectArenaDialog(event) {
    event?.preventDefault?.();
    closeDialog(elements.disconnectArenaDialog);
}

async function handleDisconnectArenaConfirm(event) {
    event.preventDefault();
    closeDisconnectArenaDialog();
    if (state.working) {
        return;
    }
    updateWorking(true, "Disconnecting Are.na account...");
    try {
        state.settings = await clearArenaAccountState();
        state.auth = { ...EMPTY_AUTH };
        state.ownedChannels = [];
        state.followedChannels = [];
        state.catalogLoaded = false;
        syncSourceState(state.settings);
        renderAccountState();
        handleSourcesChanged();
        await clear();
        await refreshOverview();
        await runtimeCacheLifecycle.refresh();
        await refreshOverview();
        showStatus("Are.na account disconnected and account sources removed.");
    } catch (error) {
        console.error("Are.na disconnect failed", error);
        showStatus(`Disconnect failed: ${sanitizeErrorLabel(error.message)}`);
    } finally {
        updateWorking(false);
    }
}

async function loadAccountCatalog({ quiet = false } = {}) {
    if (!state.auth.token || !state.auth.user) {
        renderAccountState();
        return;
    }
    if (!quiet) {
        showStatus("Loading account channels...");
    }
    if (elements.reloadAccountChannelsButton) {
        elements.reloadAccountChannelsButton.disabled = true;
    }
    try {
        const catalog = await loadArenaAccountCatalog(state.auth);
        state.ownedChannels = catalog.ownedChannels;
        state.followedChannels = catalog.followedChannels;
        state.ownedTotal = catalog.ownedTotal;
        state.followedTotal = catalog.followedTotal;
        state.catalogLoaded = true;
        state.catalogFailed = false;
        renderAccountCatalog();
        renderSourceList();
        if (!quiet) {
            showStatus("Account channels loaded.");
        }
    } catch (error) {
        state.catalogLoaded = false;
        state.catalogFailed = true;
        console.error("Failed to load account channels", error);
        showStatus(`Could not load channels: ${sanitizeErrorLabel(error.message)}`);
        renderAccountCatalog();
    } finally {
        if (elements.reloadAccountChannelsButton) {
            elements.reloadAccountChannelsButton.disabled = false;
        }
        renderAccountState();
    }
}

function renderAccountState() {
    const connected = Boolean(state.auth.token && state.auth.user);
    if (elements.accountSummary) {
        elements.accountSummary.innerHTML = "";
        if (connected && elements.disconnectArenaButton) {
            elements.disconnectArenaButton.hidden = false;
            elements.accountSummary.appendChild(elements.disconnectArenaButton);
        }
        const stateLabel = document.createElement("span");
        stateLabel.className = "account-state";
        stateLabel.textContent = connected
            ? `Connected as ${state.auth.user.name}${state.auth.user.slug ? `${GAP}@${state.auth.user.slug}` : ""}`
            : "Not connected";
        elements.accountSummary.appendChild(stateLabel);
    }
    if (elements.accountConnectPrompt) {
        elements.accountConnectPrompt.hidden = connected;
    }
    if (elements.accountPicker) {
        elements.accountPicker.hidden = !connected;
    }
    if (elements.connectArenaButton) {
        elements.connectArenaButton.hidden = connected;
    }
    if (elements.disconnectArenaButton) {
        elements.disconnectArenaButton.hidden = !connected;
    }
    if (elements.accountTokenPanel) {
        elements.accountTokenPanel.hidden = connected;
    }
    if (elements.arenaToken) {
        elements.arenaToken.disabled = connected;
        elements.arenaToken.placeholder = connected ? "Account connected" : "Paste token";
    }
}

function renderAccountCatalog() {
    const followed = state.catalogView === "followed";
    if (elements.ownedChannelCount) {
        elements.ownedChannelCount.textContent = state.catalogLoaded ? String(state.ownedTotal || state.ownedChannels.length) : "";
    }
    if (elements.followedChannelCount) {
        elements.followedChannelCount.textContent = state.catalogLoaded ? String(state.followedTotal || state.followedChannels.length) : "";
    }
    renderChannelPicker(
        elements.accountChannelPicker,
        followed ? state.followedChannels : state.ownedChannels,
        followed ? "You don't follow any channels yet." : "You have no channels yet.",
        elements.channelFilter?.value
    );
    if (elements.accountChannelNote) {
        const shown = followed ? state.followedChannels.length : state.ownedChannels.length;
        const total = followed ? state.followedTotal : state.ownedTotal;
        elements.accountChannelNote.textContent = total > shown ? `Showing the first ${shown} of ${total}` : "";
    }
}

function renderChannelPicker(container, channels, emptyLabel, query = "") {
    if (!container) {
        return;
    }
    container.replaceChildren();
    const normalizedQuery = String(query || "").trim().toLowerCase();
    const visibleChannels = normalizedQuery
        ? channels.filter(channel => `${channel.title} ${channel.slug}`.toLowerCase().includes(normalizedQuery))
        : channels;
    if (!visibleChannels.length) {
        const empty = document.createElement("p");
        empty.className = "channel-picker-empty";
        if (state.catalogLoaded) {
            empty.textContent = channels.length ? "No channels match this filter." : emptyLabel;
        } else if (state.catalogFailed) {
            // Ticked channels stay in the pool; only the list failed to load.
            empty.textContent = "Could not load your channels. Channels already in your pool stay there. Try Reload.";
        } else {
            empty.textContent = "Loading channels...";
        }
        container.appendChild(empty);
        return;
    }
    const pool = new Set(getPoolChannelSlugs());
    const typed = new Set(state.manualChannelSlugs);
    visibleChannels.forEach((channel) => {
        const label = document.createElement("label");
        label.className = "channel-option";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.name = "accountChannelSlugs";
        input.value = channel.slug;
        input.checked = pool.has(channel.slug);
        const copy = document.createElement("span");
        const title = document.createElement("strong");
        title.textContent = channel.title;
        const meta = document.createElement("small");
        const details = [channel.slug, plural(channel.contentCount, "item")];
        if (channel.visibility) {
            details.push(channel.visibility);
        }
        if (typed.has(channel.slug)) {
            details.push("added by you");
        }
        meta.textContent = details.join(GAP);
        copy.append(title, meta);
        label.append(input, copy);
        container.appendChild(label);
    });
}

// A tick means "in the pool", wherever the channel was added from, so
// unticking also removes a channel that was typed in by hand.
function handleAccountChannelChange(event) {
    const input = event.target.closest("input[name='accountChannelSlugs']");
    if (!input) {
        return;
    }
    const slug = input.value;
    if (input.checked) {
        if (!state.manualChannelSlugs.includes(slug)) {
            state.accountChannelSelection.add(slug);
        }
    } else {
        state.accountChannelSelection.delete(slug);
        state.manualChannelSlugs = state.manualChannelSlugs.filter((value) => value !== slug);
    }
    renderSourceList();
    updateDirtyState();
}

function getSelectedAccountChannelSlugs() {
    if (!state.auth.token) {
        return [];
    }
    const typed = new Set(state.manualChannelSlugs);
    return [...state.accountChannelSelection].filter((slug) => !typed.has(slug));
}

function handleBarComponentChange(event) {
    barEditor.select(event.target.dataset.barSlot, event.target.value);
    updateSettingsAccessWarning();
    updateDirtyState();
}

function updateSettingsAccessWarning() {
    if (!elements.settingsAccessWarning) {
        return;
    }
    const visible = barEditor.hasVisibleSettings({
        showHeader: Boolean(elements.showHeader?.checked),
        showFooter: Boolean(elements.showFooter?.checked)
    });
    elements.settingsAccessWarning.hidden = visible;
}

function updateWorking(isWorking, message) {
    state.working = isWorking;
    elements.form?.querySelectorAll("button, input, select").forEach((node) => {
        if (isWorking) {
            node.setAttribute("data-prev-disabled", node.disabled ? "1" : "0");
            node.disabled = true;
        } else if (node.hasAttribute("data-prev-disabled")) {
            node.disabled = node.getAttribute("data-prev-disabled") === "1";
            node.removeAttribute("data-prev-disabled");
        }
    });
    if (elements.saveAllButton) {
        elements.saveAllButton.disabled = isWorking;
    }
    if (!isWorking) {
        renderAccountState();
    }
    if (message) {
        showStatus(message);
    }
}

function updateCacheInfo() {
    renderCacheStatusText();
    elements.currentPoolTotal.textContent = String(state.overview?.blockCount || 0);
    elements.currentPoolSize.textContent = `~ ${formatBytes(state.overview?.estimatedBytes || 0)}`;
    elements.currentPoolBudget.textContent = `${state.settings.cacheBudgetMb} MiB`;
    elements.cacheApprovalNotice.hidden = state.cacheMeta.state !== CACHE_STATE.approvalRequired;
    renderCurrentPool();
}

// Only the relative timestamps change over time, so the clock tick refreshes just this line.
function renderCacheStatusText() {
    const blockTotal = state.overview?.blockCount || 0;
    const timestamp = state.cacheMeta.lastUpdated || state.overview?.fetchedAt || 0;
    if (state.cacheMeta.state === CACHE_STATE.working) {
        elements.cacheInfo.textContent = "Refreshing cache...";
    } else if (state.cacheMeta.state === CACHE_STATE.approvalRequired) {
        elements.cacheInfo.textContent = "Refresh waiting for storage approval";
    } else if (state.cacheMeta.state === CACHE_STATE.error) {
        elements.cacheInfo.textContent = sanitizeErrorLabel(state.cacheMeta.lastError);
    } else if (blockTotal) {
        const dueAt = timestamp + CACHE_STALE_AFTER_MS;
        const dueText = Date.now() >= dueAt
            ? "refresh due now"
            : `refresh due in ${formatDuration(dueAt - Date.now())}`;
        elements.cacheInfo.textContent = `Updated ${formatRelativeTime(timestamp)}${GAP}${dueText}`;
    } else {
        elements.cacheInfo.textContent = "No cache yet";
    }
}

function renderCurrentPool() {
    renderPoolTypeOverview();
    renderPoolList(elements.currentPoolBlocks, state.poolBlocks, "No blocks cached yet.", true);
    elements.poolShowMoreButton.hidden = !elements.poolBlocksDetails?.open ||
        state.poolBlocks.length >= (state.overview?.blockCount || 0);
    renderSourceList();
}

function getActivePoolTypes() {
    const checked = checkedValues(elements.filters);
    return new Set(checked.length ? checked : BLOCK_TYPES);
}

function getPoolTypeCounts() {
    return Object.fromEntries(BLOCK_TYPES.map((type) => [type, state.overview?.typeCounts?.[type] || 0]));
}

function redrawPoolChart() {
    renderPoolTypeChart(elements.currentPoolChart, getPoolTypeCounts(), getActivePoolTypes());
}

function renderPoolTypeOverview() {
    const counts = getPoolTypeCounts();
    const activeTypes = getActivePoolTypes();
    renderPoolTypeChart(elements.currentPoolChart, counts, activeTypes);
    if (!elements.currentPoolTypeLegend) {
        return;
    }
    elements.currentPoolTypeLegend.replaceChildren();
    BLOCK_TYPES.forEach((type) => {
        const item = document.createElement("li");
        item.className = activeTypes.has(type) ? "is-active" : "is-inactive";
        const swatch = document.createElement("span");
        swatch.className = "pool-type-swatch";
        swatch.style.backgroundColor = POOL_TYPE_COLORS[type];
        const label = document.createElement("span");
        label.textContent = `${type} (${counts[type]})`;
        item.append(swatch, label);
        elements.currentPoolTypeLegend.appendChild(item);
    });
}

function renderPoolTypeChart(canvas, counts, activeTypes) {
    if (!canvas) {
        return;
    }
    const context = canvas.getContext("2d");
    if (!context) {
        return;
    }
    const bounds = canvas.getBoundingClientRect();
    const size = Math.max(160, Math.min(bounds.width || 240, 280));
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(size * ratio);
    canvas.height = Math.round(size * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size, size);
    const inactiveColor = getComputedStyle(canvas).color;
    const total = BLOCK_TYPES.reduce((sum, type) => sum + counts[type], 0);
    const summary = BLOCK_TYPES.map(type => `${type} ${counts[type]}`).join(", ");
    canvas.setAttribute("aria-label", total ? `Current random pool: ${summary}` : "Current random pool is empty");
    const center = size / 2;
    const radius = Math.max(40, size / 2 - 12);
    if (!total) {
        context.beginPath();
        context.arc(center, center, radius, 0, Math.PI * 2);
        context.fillStyle = inactiveColor;
        context.fill();
        return;
    }
    let angle = -Math.PI / 2;
    BLOCK_TYPES.forEach((type) => {
        if (!counts[type]) {
            return;
        }
        const slice = counts[type] / total * Math.PI * 2;
        context.beginPath();
        context.moveTo(center, center);
        context.arc(center, center, radius, angle, angle + slice);
        context.closePath();
        context.fillStyle = activeTypes.has(type) ? POOL_TYPE_COLORS[type] : inactiveColor;
        context.fill();
        angle += slice;
    });
}

function renderPoolList(container, values, emptyLabel, showBlockDetails = false) {
    if (!container) {
        return;
    }
    container.replaceChildren();
    if (!values.length) {
        const empty = document.createElement("li");
        empty.className = "pool-list-empty";
        empty.textContent = emptyLabel;
        container.appendChild(empty);
        return;
    }
    values.forEach((value) => {
        const item = document.createElement("li");
        if (showBlockDetails) {
            const type = value?.kind || value?.type || "Unknown";
            item.textContent = [value.id, type, value.title].filter(Boolean).join(GAP);
        } else {
            item.textContent = value;
        }
        container.appendChild(item);
    });
}

function formatBytes(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    if (value < 1024) {
        return `${Math.round(value)} B`;
    }
    if (value < MEBIBYTE) {
        return `${(value / 1024).toFixed(1)} KiB`;
    }
    return `${(value / MEBIBYTE).toFixed(1)} MiB`;
}

function formatDuration(milliseconds) {
    const minutes = Math.max(1, Math.ceil(milliseconds / 60000));
    if (minutes < 60) {
        return `${minutes} min`;
    }
    const hours = Math.ceil(minutes / 60);
    return `${hours} hr`;
}

async function handlePoolBlocksToggle() {
    if (elements.poolBlocksDetails?.open && !state.poolBlocks.length) {
        await loadMorePoolBlocks();
    }
}

async function loadMorePoolBlocks(event) {
    event?.preventDefault?.();
    if (state.poolBlocksLoading || state.poolBlocks.length >= (state.overview?.blockCount || 0)) {
        return;
    }
    state.poolBlocksLoading = true;
    if (elements.poolShowMoreButton) {
        elements.poolShowMoreButton.disabled = true;
    }
    try {
        const page = await listBlocks({ offset: state.poolBlocksOffset, limit: 100 });
        state.poolBlocks.push(...page);
        state.poolBlocksOffset += page.length;
        renderCurrentPool();
    } catch (error) {
        showStatus(`Cache inspection failed: ${sanitizeErrorLabel(error.message)}`);
    } finally {
        state.poolBlocksLoading = false;
        if (elements.poolShowMoreButton) {
            elements.poolShowMoreButton.disabled = false;
        }
    }
}

function showStatus(message) {
    if (elements.settingsStatus) {
        elements.settingsStatus.textContent = message;
    }
}

function handleStorageChange(changes, area) {
    if (area !== "local") {
        return;
    }
    if (changes[STORAGE_KEYS.cacheState]) {
        const nextState = changes[STORAGE_KEYS.cacheState].newValue;
        const revisionChanged = nextState?.revision !== state.cacheMeta.revision;
        state.cacheMeta = nextState
            ? { ...state.cacheMeta, ...nextState }
            : { ...DEFAULT_CACHE_STATE };
        if (revisionChanged || !nextState) {
            refreshOverview().catch((error) => showStatus(`Cache read failed: ${sanitizeErrorLabel(error.message)}`));
        } else {
            updateCacheInfo();
        }
    }
    if (changes[STORAGE_KEYS.settings] && !state.working && !state.sourcesDirty && !state.displayDirty) {
        getSettings().then((settings) => {
            state.settings = settings;
            populateForm();
            applyTheme(settings);
            updateDirtyState();
        });
    }
    if (changes[STORAGE_KEYS.arenaAuth]) {
        getArenaAuth().then((auth) => {
            state.auth = auth;
            if (!auth.token) {
                state.ownedChannels = [];
                state.followedChannels = [];
                state.catalogLoaded = false;
                state.accountChannelSelection = new Set();
                if (elements.includeFeed) {
                    elements.includeFeed.checked = false;
                }
            }
            renderAccountState();
            handleSourcesChanged();
        });
    }
}

// The drawn slider fills its track up to the thumb from this variable.
function updateRangeFill(input) {
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 100;
    const fill = max > min ? (Number(input.value) - min) / (max - min) : 0;
    input.style.setProperty("--fill", `${Math.round(fill * 1000) / 10}%`);
}

function updateBlockCountOutput() {
    if (elements.blockCountOutput && elements.blockCount) {
        elements.blockCountOutput.textContent = elements.blockCount.value;
        updateRangeFill(elements.blockCount);
    }
}

function updateTileSizeOutput() {
    if (!elements.tileSizeOutput || !elements.tileSize) {
        return;
    }
    const label = TILE_SIZE_OPTIONS[Number(elements.tileSize.value || 0)] || TILE_SIZE_OPTIONS[0];
    elements.tileSizeOutput.textContent = label === "auto" ? "Auto" : label.toUpperCase();
    updateRangeFill(elements.tileSize);
    elements.tileSize.setAttribute("aria-valuetext", TILE_SIZE_LABEL_MAP[label] || label.toUpperCase());
}

function updateDirtyState() {
    const changes = classifySettingsChanges({ ...state.settings, ...gatherFormSettings() }, state.settings);
    state.sourcesDirty = changes.sourcesChanged || changes.selectionChanged;
    state.displayDirty = changes.displayChanged;
    const anyDirty = changes.changed;
    if (elements.saveRefreshButton) {
        elements.saveRefreshButton.textContent = changes.selectionChanged && !changes.sourcesChanged && state.overview?.blockCount
            ? "Save filters"
            : "Save & refresh";
    }
    elements.sourceSaveButtons.forEach((button) => button.classList.toggle("is-dirty", state.sourcesDirty));
    elements.displaySaveButton?.classList.toggle("is-dirty", state.displayDirty);
    elements.saveAllButton?.classList.toggle("is-dirty", anyDirty);
    elements.unsavedIndicator?.classList.toggle("hidden", !anyDirty);
    renderSourceTotal();
    if (anyDirty) {
        window.addEventListener("beforeunload", handleBeforeUnload);
    } else {
        window.removeEventListener("beforeunload", handleBeforeUnload);
    }
}

function handleBeforeUnload(event) {
    event.preventDefault();
    event.returnValue = "";
    return "";
}

function handleBack() {
    window.close();
}

async function handleSaveAll(event) {
    event?.preventDefault?.();
    if (state.working) {
        return;
    }
    if (elements.sourceInput?.value.trim()) {
        handleSourceAdd();
    }
    const formValues = gatherFormSettings();
    const nextSettings = { ...state.settings, ...formValues };
    const changes = classifySettingsChanges(nextSettings, state.settings);
    if (!changes.changed) {
        showStatus("No changes to save.");
        return;
    }
    updateWorking(true, "Saving all settings...");
    try {
        state.settings = await saveSettings(nextSettings);
        syncSourceState(state.settings);
        applyTheme(state.settings);
        handleSourcesChanged();
        if (changes.sourcesChanged || !state.overview?.blockCount) {
            showStatus("Settings saved. Refreshing cache...");
            const summary = await runtimeCacheLifecycle.refresh();
            await refreshOverview();
            showStatus(`Saved. Cache refreshed with ${summary?.blockCount || 0} block${summary?.blockCount === 1 ? "" : "s"}.`);
        } else if (changes.selectionChanged) {
            showStatus("All settings saved. Content filters now use the existing cache.");
        } else {
            showStatus("All settings saved.");
        }
    } catch (error) {
        console.error("Save all failed", error);
        showStatus(`Save failed: ${sanitizeErrorLabel(error.message)}`);
    } finally {
        updateWorking(false);
        updateDirtyState();
    }
}

init();
