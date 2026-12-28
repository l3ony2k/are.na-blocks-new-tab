import { CACHE_STATE, STORAGE_KEYS } from "./constants.js";
import { formatRelativeTime } from "./time.js";
import { bookmarks, runtime, storage } from "./extension-api.js";
import { pickRandom } from "./cache-store.js";
import { getSettings } from "./storage.js";
import { applyTheme, whenFontReady } from "./theme.js";
import { runtimeCacheLifecycle } from "./cache-refresh.js";
import { getBlockMetaItems, hostnameFromUrl } from "./customization.js";
import { createBarRenderer } from "./bar-customization.js";
import { createBlockLayout } from "./block-layout.js";
import { classifySettingsChanges } from "./settings-model.js";
import { MENU_INTENT, isHeadingToSubmenu } from "./menu-intent.js";

const RESIZE_DEBOUNCE = 150;
const BOOKMARK_MENU_OFFSET = 4;
const BOOKMARK_SUBMENU_OFFSET = 6;
const BOOKMARK_OVERFLOW_TOLERANCE = 2;
const MENU_BASE_Z_INDEX = 30;
const USER_AGENT = typeof navigator === "object" && typeof navigator.userAgent === "string" ? navigator.userAgent.toLowerCase() : "";
const IS_CHROMIUM = /chrome|chromium|crios|edg|opr|vivaldi/.test(USER_AGENT);
const BOOKMARK_ICON_URL = runtime.getURL("assets/bookmark.svg");
const FAVICON_BASE_URL = IS_CHROMIUM ? runtime.getURL("/_favicon/") : null;

// Maps error messages to short, button-friendly labels.
const sanitizeErrorLabel = (message) => {
    if (!message || typeof message !== "string") {
        return "Error";
    }

    const lower = message.toLowerCase();

    if (lower.includes("networkerror") || lower.includes("network error") ||
        lower.includes("failed to fetch") || lower.includes("dns") ||
        lower.includes("net::") || lower.includes("offline")) {
        return "Offline";
    }
    if (lower.includes("timeout") || lower.includes("aborted") ||
        lower.includes("abort") || lower.includes("timed out")) {
        return "Timeout";
    }
    if (/^Channel "/.test(message) && /\((401|403|404)\)/.test(message)) {
        return "Channel unavailable";
    }
    if (/\(401\)/.test(message) || /\(403\)/.test(message)) {
        return "Auth error";
    }
    if (/\(404\)/.test(message) || lower.includes("not found")) {
        return "Not found";
    }
    if (/\(429\)/.test(message) || lower.includes("rate limit")) {
        return "Rate limited";
    }
    if (/\(5\d{2}\)/.test(message)) {
        return "Server error";
    }
    if (lower.includes("quota") || lower.includes("storage limit")) {
        return "Cache full";
    }
    if (lower.includes("already in progress") || lower.includes("busy")) {
        return "Busy";
    }

    const stripped = message.replace(/<[^>]*>/g, "").trim();
    if (stripped.length > 20) {
        return `${stripped.slice(0, 17)}...`;
    }
    return stripped || "Error";
};

const state = {
    settings: null,
    overview: null,
    cacheMeta: {
        state: CACHE_STATE.idle,
        lastUpdated: 0,
        lastError: null,
        blockCount: 0,
        revision: 0
    },
    currentBlocks: []
};

const elements = {
    contentArea: document.getElementById("content-area"),
    header: document.getElementById("header-bar"),
    footer: document.getElementById("footer-bar"),
    bookmarkStrip: document.getElementById("bookmark-strip"),
    barComponentPool: document.getElementById("bar-component-pool"),
    barDate: document.getElementById("bar-date"),
    barTime: document.getElementById("bar-time"),
    barDateTime: document.getElementById("bar-date-time"),
    topBarLeft: document.getElementById("top-bar-left"),
    topBarRight: document.getElementById("top-bar-right"),
    bottomBarLeft: document.getElementById("bottom-bar-left"),
    bottomBarRight: document.getElementById("bottom-bar-right"),
    blocksContainer: document.getElementById("blocks-container"),
    cacheButton: document.getElementById("cache-status-button"),
    cacheLabel: document.getElementById("cache-label"),
    blockTemplate: document.getElementById("block-card-template"),
    bookmarkEmptyTemplate: document.getElementById("bookmark-empty-template"),
    bookmarkMenuLayer: document.getElementById("bookmark-menu-layer")
};

let resizeTimer = null;
let renderRequestToken = 0;
let bookmarkResizeObserver = null;
const openBookmarkFolders = new Set();
// The last two pointer positions: the older one is the safe-zone apex.
const pointerTrail = [null, null];
const rowIntent = { row: null, timer: null, startedAt: 0 };

const barView = createBarRenderer({
    header: elements.header,
    footer: elements.footer,
    pool: elements.barComponentPool,
    regions: {
        top: { left: elements.topBarLeft, right: elements.topBarRight },
        bottom: { left: elements.bottomBarLeft, right: elements.bottomBarRight }
    },
    components: {
        bookmarks: elements.bookmarkStrip,
        cache: document.querySelector(".bar-component--cache"),
        settings: document.querySelector(".bar-component--settings"),
        date: elements.barDate,
        time: elements.barTime,
        dateTime: elements.barDateTime
    },
    dateElement: elements.barDate,
    timeElement: elements.barTime,
    dateTimeElement: elements.barDateTime,
    beforeRender: closeAllBookmarkFolders
});

const renderBlockLayout = createBlockLayout({
    container: elements.blocksContainer,
    contentArea: elements.contentArea,
    renderCard: renderBlockCard
});

const setMenuLayerActive = (isActive) => {
    const layer = elements.bookmarkMenuLayer;
    if (!layer) return;
    layer.setAttribute("aria-hidden", isActive ? "false" : "true");
    layer.style.pointerEvents = isActive ? "auto" : "none";
};

const setMenuHidden = (menu, hidden) => {
    menu.hidden = hidden;
    menu.setAttribute("aria-hidden", hidden ? "true" : "false");
};

const calculateMenuPosition = (triggerRect, menuSize, viewport, offset = 0, isSubMenu = false) => {
    const { width: menuWidth, height: menuHeight } = menuSize;
    const { width: viewportWidth, height: viewportHeight } = viewport;

    let left;
    let top;

    if (isSubMenu) {
        left = triggerRect.right + offset;
        if (left + menuWidth + 8 > viewportWidth) {
            left = triggerRect.left - menuWidth - offset;
        }
        top = triggerRect.top;
        if (top + menuHeight + 8 > viewportHeight) {
            top = viewportHeight - menuHeight - 8;
        }
    } else {
        left = triggerRect.left;
        top = triggerRect.bottom + offset;
    }

    return {
        left: Math.min(Math.max(8, left), Math.max(8, viewportWidth - menuWidth - 8)),
        top: Math.min(Math.max(8, top), Math.max(8, viewportHeight - menuHeight - 8)),
        maxWidth: Math.max(8, viewportWidth - 16),
        maxHeight: Math.max(8, viewportHeight - 16)
    };
};

const positionMenu = (menu, trigger, offset, isSubMenu) => {
    if (!menu || !trigger) return;

    menu.style.maxHeight = "";
    menu.style.overflowY = "visible";
    menu.style.width = "auto";

    const position = calculateMenuPosition(
        trigger.getBoundingClientRect(),
        { width: menu.offsetWidth || 0, height: menu.offsetHeight || 0 },
        { width: window.innerWidth, height: window.innerHeight },
        offset,
        isSubMenu
    );

    menu.style.left = `${Math.round(position.left)}px`;
    menu.style.top = `${Math.round(position.top)}px`;
    menu.style.maxHeight = `${position.maxHeight}px`;
    menu.style.overflowY = "auto";
    // Rounded up: offsetWidth rounds to nearest, and half a pixel too little
    // cuts every label off with an ellipsis.
    menu.style.width = `${Math.min(Math.ceil(menu.getBoundingClientRect().width) || 200, position.maxWidth)}px`;
};

const positionRootMenu = (menu, trigger) => positionMenu(menu, trigger, BOOKMARK_MENU_OFFSET, false);
const positionSubMenu = (menu, trigger) => positionMenu(menu, trigger, BOOKMARK_SUBMENU_OFFSET, true);

function setPageBootState(status) {
    document.documentElement.dataset.pageState = status;
}

function repositionOpenMenus() {
    for (const controller of openBookmarkFolders) {
        controller.position();
    }
}

async function init() {
    try {
        await hydrateState();
        wireEvents();
        await renderAll();
        setPageBootState("ready");
        await ensureCacheReady();
    } catch (error) {
        console.error("Failed to initialise new tab", error);
        renderError(error);
        setPageBootState("ready");
    }
}

async function hydrateState() {
    const [overview, settings] = await Promise.all([
        runtimeCacheLifecycle.read(),
        getSettings(),
        whenFontReady()
    ]);
    setOverview(overview);
    state.settings = settings;
    applyTheme(settings);
    barView.render(settings);
}

async function ensureCacheReady() {
    try {
        applyCacheSnapshot(await runtimeCacheLifecycle.ensureReady());
    } catch (error) {
        console.warn("Bootstrap cache request failed", error);
        await applyRefreshFailure(error);
    }
}

function wireEvents() {
    storage.onChanged?.addListener(handleStorageChange);
    window.addEventListener("resize", handleResize, { passive: true });
    if (elements.bookmarkStrip && typeof ResizeObserver === "function") {
        bookmarkResizeObserver = new ResizeObserver(() => requestAnimationFrame(applyBookmarkOverflow));
        bookmarkResizeObserver.observe(elements.bookmarkStrip);
    }
    elements.cacheButton?.addEventListener("click", () => triggerCacheRefresh("manual"));
    document.addEventListener("pointerdown", handleDocumentPointerDown, true);
    document.addEventListener("pointermove", trackPointer, { passive: true });
    document.addEventListener("keydown", handleDocumentKeyDown);
    document.addEventListener("visibilitychange", () => barView.render());
}

async function renderAll() {
    await Promise.all([renderBookmarks(), renderBlocks()]);
    updateCacheStatus();
}

async function renderBookmarks() {
    const strip = elements.bookmarkStrip;
    if (!strip) {
        return;
    }
    closeAllBookmarkFolders();
    if (elements.bookmarkMenuLayer) {
        elements.bookmarkMenuLayer.replaceChildren();
        setMenuLayerActive(false);
    }
    strip.replaceChildren();
    strip.classList.remove("has-overflow");
    strip.dataset.hasOverflow = "false";
    if (!barView.isVisible("bookmarks")) {
        return;
    }
    if (!bookmarks) {
        strip.textContent = "Bookmarks unavailable";
        return;
    }
    try {
        strip.dataset.state = "loading";
        const tree = await bookmarks.getTree();
        const rootChildren = tree[0]?.children || [];
        const bar = rootChildren.find((node) => node.id === "1" || (node.title && node.title.toLowerCase().includes("bookmark")));
        const nodes = (bar?.children || rootChildren).filter(Boolean);
        const fragment = document.createDocumentFragment();
        for (const node of nodes) {
            if (node.type === "separator") {
                continue;
            }
            if (node.url) {
                fragment.appendChild(createBookmarkLink(node));
            } else if (node.children?.length) {
                fragment.appendChild(createBookmarkFolder(node));
            }
        }
        if (!fragment.childElementCount) {
            const template = elements.bookmarkEmptyTemplate?.content?.cloneNode(true);
            if (template) {
                strip.appendChild(template);
            } else {
                strip.textContent = "No bookmarks";
            }
            return;
        }
        strip.appendChild(fragment);
        requestAnimationFrame(applyBookmarkOverflow);
    } catch (error) {
        console.error("Failed to load bookmarks", error);
        strip.textContent = "Bookmarks unavailable";
    } finally {
        strip.dataset.state = "ready";
    }
}

function getLocalBookmarkFaviconUrl(pageUrl) {
    if (!pageUrl || !FAVICON_BASE_URL) {
        return null;
    }
    const url = new URL(FAVICON_BASE_URL);
    url.searchParams.set("pageUrl", pageUrl);
    url.searchParams.set("size", "32");
    return url.toString();
}

function setBookmarkFaviconSource(img, pageUrl) {
    const localUrl = getLocalBookmarkFaviconUrl(pageUrl);
    if (!localUrl) {
        img.src = BOOKMARK_ICON_URL;
        return;
    }
    img.src = localUrl;
    img.onerror = () => {
        img.onerror = null;
        img.src = BOOKMARK_ICON_URL;
    };
}

function createBookmarkLink(node, className = "bookmark-link") {
    const link = document.createElement("a");
    link.className = className;
    link.href = node.url;
    link.rel = "noopener";
    link.title = node.title || node.url;
    link.dataset.bookmarkItem = "true";
    link.__bookmarkNode = node;

    const favicon = document.createElement("img");
    favicon.className = "bookmark-favicon";
    favicon.alt = "";
    favicon.referrerPolicy = "no-referrer";
    favicon.decoding = "async";
    favicon.loading = "lazy";
    setBookmarkFaviconSource(favicon, node.url);

    const label = document.createElement("span");
    label.textContent = node.title || node.url;

    link.append(favicon, label);
    return link;
}

// One controller drives both the bar-level folder menus and nested submenus.
const createMenuController = ({ host, trigger, menu, level, openClass, position, openKeys, closeKeys, hoverOpens, focusOnClick }) => {
    let isOpen = false;

    const focusFirstItem = () => menu.querySelector("a, button")?.focus();

    const close = () => {
        if (!isOpen) return;
        closeBookmarkMenusFromLevel(level + 1);
        trigger.setAttribute("aria-expanded", "false");
        host.classList.remove(openClass);
        for (const row of menu.querySelectorAll(".is-hovered")) row.classList.remove("is-hovered");
        setMenuHidden(menu, true);
        isOpen = false;
        openBookmarkFolders.delete(controller);
        if (!openBookmarkFolders.size) setMenuLayerActive(false);
    };

    const open = (focusFirst = false) => {
        if (!isOpen) {
            closeBookmarkMenusFromLevel(level, controller);
            host.classList.add(openClass);
            trigger.setAttribute("aria-expanded", "true");
            setMenuHidden(menu, false);
            menu.scrollTop = 0;
            isOpen = true;
            openBookmarkFolders.add(controller);
            if (elements.bookmarkMenuLayer) {
                setMenuLayerActive(true);
                elements.bookmarkMenuLayer.appendChild(menu);
                menu.style.zIndex = String(MENU_BASE_Z_INDEX + level);
            }
        }
        position();
        if (focusFirst) focusFirstItem();
    };

    const destroy = () => {
        close();
        menu.remove();
    };

    const controller = { level, host, menu, position, open, close, destroy };

    trigger.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        // A submenu row only opens: hover may already have opened it, and a
        // click that closed it again would feel broken.
        if (isOpen && !hoverOpens) {
            close();
        } else {
            open(focusOnClick && event.detail === 0);
        }
    });

    if (hoverOpens) {
        // Pointer hover is handled by the row intent below; this is for keyboard focus.
        trigger.addEventListener("focus", () => {
            if (trigger.matches(":focus-visible")) open();
        });
    }

    trigger.addEventListener("keydown", (event) => {
        if (openKeys.includes(event.key)) {
            event.preventDefault();
            open(true);
        } else if (closeKeys.includes(event.key)) {
            event.preventDefault();
            close();
            trigger.focus();
        }
    });

    return controller;
};

function attachMenu(menu, trigger, node, host) {
    setMenuHidden(menu, true);
    menu.id = `bookmark-menu-${node.id || Math.random().toString(36).slice(2)}`;
    trigger.setAttribute("aria-controls", menu.id);
    (elements.bookmarkMenuLayer || host).appendChild(menu);
}

const createBookmarkFolder = (node) => {
    const container = document.createElement("div");
    container.className = "bookmark-folder";
    container.dataset.bookmarkItem = "true";
    container.__bookmarkNode = node;

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "bookmark-trigger";
    trigger.title = node.title || "Folder";
    trigger.setAttribute("aria-haspopup", "true");
    trigger.setAttribute("aria-expanded", "false");
    trigger.textContent = node.title || "Folder";
    container.appendChild(trigger);

    const menu = buildBookmarkMenu(node.children || [], 0);
    if (!menu.childElementCount) {
        trigger.disabled = true;
        trigger.setAttribute("aria-disabled", "true");
        return container;
    }

    attachMenu(menu, trigger, node, container);
    container.__bookmarkController = createMenuController({
        host: container,
        trigger,
        menu,
        level: 0,
        openClass: "is-open",
        position: () => positionRootMenu(menu, trigger),
        openKeys: ["ArrowDown"],
        closeKeys: ["Escape"],
        hoverOpens: false,
        focusOnClick: false
    });
    return container;
};

function buildBookmarkMenu(nodes, level = 0) {
    const menu = document.createElement("ul");
    menu.className = level === 0 ? "bookmark-menu" : "bookmark-submenu";
    menu.dataset.level = String(level);
    menu.setAttribute("role", "menu");

    for (const child of nodes) {
        if (!child) {
            continue;
        }
        if (child.type === "separator") {
            const divider = document.createElement("li");
            divider.className = "bookmark-menu-divider";
            menu.appendChild(divider);
            continue;
        }
        const row = child.url
            ? createBookmarkMenuLink(child)
            : child.children?.length ? createBookmarkMenuFolder(child, level + 1) : null;
        if (row) {
            row.addEventListener("pointerenter", (event) => handleRowEnter(row, level, event));
            row.addEventListener("pointerleave", () => handleRowLeave(row));
            menu.appendChild(row);
        }
    }

    return menu;
}

function createBookmarkMenuLink(node) {
    const item = document.createElement("li");
    item.className = "bookmark-menu-item";
    const link = createBookmarkLink(node, "bookmark-menu-link");
    link.tabIndex = -1;
    item.appendChild(link);
    return item;
}

const createBookmarkMenuFolder = (node, level) => {
    const item = document.createElement("li");
    item.className = "bookmark-menu-item has-children";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "bookmark-menu-button";
    button.setAttribute("aria-haspopup", "true");
    button.setAttribute("aria-expanded", "false");

    const label = document.createElement("span");
    label.textContent = node.title || "Folder";
    const arrow = document.createElement("span");
    arrow.className = "bookmark-menu-arrow";
    button.append(label, arrow);

    const submenu = buildBookmarkMenu(node.children || [], level);
    if (!submenu.childElementCount) return null;

    attachMenu(submenu, button, node, item);
    item.__bookmarkController = createMenuController({
        host: item,
        trigger: button,
        menu: submenu,
        level,
        openClass: "submenu-open",
        position: () => positionSubMenu(submenu, button),
        openKeys: ["ArrowRight"],
        closeKeys: ["ArrowLeft", "Escape"],
        hoverOpens: true,
        focusOnClick: true
    });
    item.appendChild(button);
    return item;
};

function trackPointer(event) {
    pointerTrail[0] = pointerTrail[1];
    pointerTrail[1] = { x: event.clientX, y: event.clientY };
}

// The open submenu of the menu at `level`, unless it belongs to `row` itself.
function openChildMenu(level, row) {
    for (const controller of openBookmarkFolders) {
        if (controller.level === level + 1 && controller.host !== row) return controller;
    }
    return null;
}

function isRowInSafeZone(row, level, pointer) {
    const child = openChildMenu(level, row);
    if (!child) return false;
    const latest = pointerTrail[1];
    const apex = latest && (latest.x !== pointer.x || latest.y !== pointer.y) ? latest : pointerTrail[0];
    return isHeadingToSubmenu({
        apex,
        pointer,
        parentRect: row.parentElement.getBoundingClientRect(),
        submenuRect: child.menu.getBoundingClientRect()
    });
}

function cancelRowIntent() {
    clearTimeout(rowIntent.timer);
    rowIntent.row = null;
    rowIntent.timer = null;
}

// Highlight the row, then open its submenu, or close a sibling's for a plain row.
function activateRow(row, level) {
    cancelRowIntent();
    row.classList.add("is-hovered");
    if (row.__bookmarkController) {
        row.__bookmarkController.open();
    } else {
        closeBookmarkMenusFromLevel(level + 1);
    }
}

function handleRowEnter(row, level, event) {
    cancelRowIntent();
    if (event.pointerType === "touch") {
        activateRow(row, level);
        return;
    }
    const pointer = { x: event.clientX, y: event.clientY };
    // Rows crossed on the way to an open submenu do not light up.
    if (!isRowInSafeZone(row, level, pointer)) row.classList.add("is-hovered");

    rowIntent.row = row;
    rowIntent.startedAt = performance.now();
    const check = () => {
        if (rowIntent.row !== row) return;
        const waited = performance.now() - rowIntent.startedAt;
        if (pointerTrail[1] && waited < MENU_INTENT.safeWindow && isRowInSafeZone(row, level, pointerTrail[1])) {
            rowIntent.timer = setTimeout(check, MENU_INTENT.recheckInterval);
            return;
        }
        activateRow(row, level);
    };
    rowIntent.timer = setTimeout(check, MENU_INTENT.openDelay);
}

function handleRowLeave(row) {
    row.classList.remove("is-hovered");
    if (rowIntent.row === row) cancelRowIntent();
}

function cleanupBookmarkElement(element) {
    element.__bookmarkController?.destroy();
    element.remove();
}

function closeBookmarkMenusFromLevel(level, except) {
    for (const controller of [...openBookmarkFolders]) {
        if (controller !== except && controller.level >= level) {
            controller.close();
        }
    }
}

function closeAllBookmarkFolders(except) {
    closeBookmarkMenusFromLevel(0, except);
    if (!except) {
        openBookmarkFolders.clear();
    }
}

function handleDocumentPointerDown(event) {
    if (!openBookmarkFolders.size) {
        return;
    }
    if (!event.target.closest(".bookmark-folder, .bookmark-menu, .bookmark-submenu")) {
        closeAllBookmarkFolders();
    }
}

function handleDocumentKeyDown(event) {
    if (event.key === "Escape") {
        closeAllBookmarkFolders();
    }
}

async function triggerCacheRefresh(reason = "manual") {
    state.cacheMeta = { ...state.cacheMeta, state: CACHE_STATE.working, lastError: null };
    updateCacheStatus();
    try {
        await runtimeCacheLifecycle.refresh({ reason });
        applyCacheSnapshot(await runtimeCacheLifecycle.read());
    } catch (error) {
        await applyRefreshFailure(error);
    }
}

// After a failed refresh, prefer the persisted cache state; fall back to the local error.
async function applyRefreshFailure(error) {
    try {
        applyCacheSnapshot(await runtimeCacheLifecycle.read());
        if (state.cacheMeta.state === CACHE_STATE.error) {
            return;
        }
    } catch (_) {
        // The stored overview could not be read; surface the original error below.
    }
    state.cacheMeta = { ...state.cacheMeta, state: CACHE_STATE.error, lastError: error.message };
    updateCacheStatus();
}

function setOverview(overview) {
    state.overview = overview;
    state.cacheMeta = {
        ...state.cacheMeta,
        ...overview.status,
        blockCount: overview.blockCount
    };
}

function applyCacheSnapshot(overview) {
    setOverview(overview);
    // A background refresh updates the source pool, not the selection already on screen.
    // Repaint only when the view has no usable block selection yet.
    if (!overview.blockCount || needsCacheSelection()) {
        void renderBlocks();
    }
    updateCacheStatus();
}

function applyCacheMeta(meta) {
    state.cacheMeta = {
        ...state.cacheMeta,
        ...(meta || {}),
        blockCount: Number.isFinite(meta?.blockCount)
            ? meta.blockCount
            : state.overview?.blockCount ?? state.cacheMeta.blockCount ?? 0
    };
    updateCacheStatus();
}

function getCacheSourceCounts() {
    const overview = state.overview || {};
    const sources = overview.sources || {};
    const settings = state.settings || {};
    const blockCount = overview.blockCount ?? state.cacheMeta.blockCount ?? 0;
    const activeTypes = settings.filters?.length ? settings.filters : Object.keys(overview.typeCounts || {});
    const eligibleBlockCount = activeTypes.reduce((total, type) => total + (overview.typeCounts?.[type] || 0), 0);
    const channelCount = (sources.channels || settings.channelSlugs || []).length;
    const blockIdCount = (sources.blockIds || settings.blockIds || []).length;
    const includesFeed = Boolean(sources.feed ?? settings.includeFeed);
    return {
        blockCount,
        eligibleBlockCount,
        channelCount,
        blockIdCount,
        includesFeed
    };
}

function formatCount(value, singular, plural = `${singular}s`) {
    return `${value} ${value === 1 ? singular : plural}`;
}

function updateCacheSummaryTooltip() {
    const button = elements.cacheButton;
    if (!button) {
        return;
    }
    const { blockCount, eligibleBlockCount, channelCount, blockIdCount, includesFeed } = getCacheSourceCounts();
    const timestamp = state.cacheMeta.lastUpdated || state.overview?.fetchedAt;
    const relativeTime = timestamp ? formatRelativeTime(timestamp) : null;

    let tooltip;
    if (state.cacheMeta.state === CACHE_STATE.error && state.cacheMeta.lastError) {
        tooltip = `Last refresh failed: ${state.cacheMeta.lastError}`;
        if (relativeTime) {
            tooltip += `\nLast refresh: ${relativeTime}`;
        }
        tooltip += "\nClick to try again.";
    } else if (!blockCount) {
        tooltip = "No cached blocks yet.";
        if (relativeTime) {
            tooltip += `\nLast refresh: ${relativeTime}`;
        }
        tooltip += "\nClick to refresh cache.";
    } else if (!eligibleBlockCount) {
        tooltip = `${formatCount(blockCount, "block")} cached, but none match the active content filters.`;
        if (relativeTime) {
            tooltip += `\nLast refresh: ${relativeTime}`;
        }
        tooltip += "\nChange content filters in settings.";
    } else {
        const feedLabel = includesFeed ? " plus your Are.na feed" : "";
        const cachedLabel = eligibleBlockCount === blockCount ? "" : ` (${blockCount} cached total)`;
        tooltip = `Randomly picked from ${formatCount(eligibleBlockCount, "matching block")}${cachedLabel}, sourced from ${formatCount(channelCount, "channel")} and ${formatCount(blockIdCount, "specific block", "specific blocks")}${feedLabel}.`;
        if (relativeTime) {
            tooltip += `\nLast refresh: ${relativeTime}`;
        }
        tooltip += "\nClick to refresh cache.";
    }
    button.title = tooltip;
    button.setAttribute("aria-label", tooltip.replace(/\n/g, " "));
}

function createOverflowButton(nodes) {
    if (!nodes.length) {
        return null;
    }
    const overflowNode = {
        id: "bookmark-overflow",
        title: "⋯",
        children: nodes
    };
    const container = createBookmarkFolder(overflowNode);
    container.dataset.bookmarkOverflow = "true";
    container.dataset.bookmarkItem = "overflow";
    container.classList.add("bookmark-overflow");
    const trigger = container.querySelector(".bookmark-trigger");
    if (trigger) {
        trigger.textContent = "⋯";
        trigger.setAttribute("aria-label", "More bookmarks");
        trigger.title = "More bookmarks";
        trigger.classList.add("bookmark-overflow-trigger");
    }
    return container;
}

function applyBookmarkOverflow() {
    const strip = elements.bookmarkStrip;
    if (!strip || !strip.childElementCount) {
        return;
    }

    strip.querySelectorAll('[data-bookmark-overflow="true"]').forEach(cleanupBookmarkElement);

    const items = Array.from(strip.children).filter((child) => child.dataset.bookmarkItem === "true");
    const availableWidth = strip.clientWidth || 0;
    if (!items.length || !availableWidth) {
        strip.dataset.hasOverflow = "false";
        return;
    }

    const threshold = availableWidth - BOOKMARK_OVERFLOW_TOLERANCE;
    const hiddenNodesFrom = (index) => items.slice(index).map((item) => item.__bookmarkNode).filter(Boolean);
    const hideItem = (item) => {
        item.__bookmarkController?.close();
        item.classList.add("bookmark-overflow-hidden");
        item.setAttribute("aria-hidden", "true");
    };

    for (const item of items) {
        item.classList.remove("bookmark-overflow-hidden");
        item.removeAttribute("aria-hidden");
    }

    let cutoff = items.findIndex((item) => item.offsetLeft + item.offsetWidth > threshold);
    if (cutoff === -1) {
        cutoff = items.length;
    }

    let overflowContainer = null;
    if (cutoff < items.length) {
        items.slice(cutoff).forEach(hideItem);
        // The trigger width does not depend on its menu, so measure once and only
        // rebuild the menu contents if more items had to be tucked away.
        overflowContainer = createOverflowButton(hiddenNodesFrom(cutoff));
        if (overflowContainer) {
            strip.appendChild(overflowContainer);
            const measuredCutoff = cutoff;
            while (cutoff > 0 && overflowContainer.offsetLeft + overflowContainer.offsetWidth > threshold) {
                cutoff -= 1;
                hideItem(items[cutoff]);
            }
            if (cutoff !== measuredCutoff) {
                cleanupBookmarkElement(overflowContainer);
                overflowContainer = createOverflowButton(hiddenNodesFrom(cutoff));
                if (overflowContainer) {
                    strip.appendChild(overflowContainer);
                }
            }
        }
    }

    const hasOverflow = Boolean(overflowContainer);
    strip.dataset.hasOverflow = hasOverflow ? "true" : "false";
    strip.classList.toggle("has-overflow", hasOverflow);
    if (openBookmarkFolders.size) {
        repositionOpenMenus();
    }
}

function needsCacheSelection() {
    return !state.currentBlocks.length ||
        !elements.blocksContainer?.childElementCount ||
        elements.blocksContainer.classList.contains("is-empty");
}

async function renderBlocks() {
    const requestToken = ++renderRequestToken;
    if (!elements.blocksContainer) {
        return;
    }

    if (!state.overview?.blockCount) {
        state.cacheMeta.blockCount = 0;
        showEmptyState();
        return;
    }

    const blockCount = Math.max(1, Number(state.settings?.blockCount) || 1);
    let blocks;
    try {
        blocks = await pickRandom({ count: blockCount, filters: state.settings?.filters });
    } catch (error) {
        if (requestToken === renderRequestToken) {
            renderError(error);
        }
        return;
    }
    if (requestToken !== renderRequestToken) {
        return;
    }
    if (!blocks.length) {
        showEmptyState("No cached blocks match the active content filters.");
        return;
    }

    state.currentBlocks = blocks;
    state.cacheMeta.blockCount = state.overview?.blockCount ?? blocks.length;
    renderLayout(blocks);
}

function renderLayout(blocks) {
    if (!blocks?.length) {
        showEmptyState();
        return;
    }
    renderBlockLayout(blocks, state.settings?.tileSize);
    updateCacheStatus();
}

function showEmptyState(message = "Configure channels or blocks in settings to start seeing content.") {
    state.currentBlocks = [];
    const { blocksContainer: container, contentArea } = elements;
    if (!container || !contentArea) {
        return;
    }
    container.classList.add("is-empty");
    container.replaceChildren(createEmptyNotice(message));
    contentArea.classList.remove("is-scroll-y", "is-scroll-x");
    contentArea.style.overflow = "hidden";
    updateCacheStatus();
}

function createEmptyNotice(message) {
    const notice = document.createElement("div");
    notice.className = "block-empty";
    notice.textContent = message;
    return notice;
}

function renderBlockCard(block) {
    const article = elements.blockTemplate.content.firstElementChild.cloneNode(true);
    populateCard(article, block);
    return article;
}

function populateCard(article, block) {
    article.dataset.blockId = block.id;
    const main = article.querySelector("[data-main]");
    const titleEl = article.querySelector(".block-title");
    const descriptionEl = article.querySelector(".block-description");
    const metaRow = article.querySelector("[data-meta]");
    const enabledFields = new Set(state.settings?.blockMetaFields || []);

    if (main) {
        buildMainContent(main, block);
    }

    if (titleEl) {
        const title = `${block.title || `Block ${block.id}`}`.trim();
        titleEl.textContent = title;
        titleEl.title = title;
        titleEl.hidden = !enabledFields.has("title") || !title;
    }

    if (descriptionEl) {
        const text = block.descriptionText?.trim();
        if (enabledFields.has("description") && text) {
            descriptionEl.textContent = text;
            descriptionEl.title = text;
            descriptionEl.hidden = false;
            descriptionEl.classList.remove("is-empty");
        } else {
            descriptionEl.textContent = "";
            descriptionEl.removeAttribute("title");
            descriptionEl.hidden = true;
            descriptionEl.classList.add("is-empty");
        }
    }

    if (metaRow) {
        renderBlockMeta(metaRow, block);
    }

    const infoVisible = Boolean(
        (titleEl && !titleEl.hidden) ||
        (descriptionEl && !descriptionEl.hidden) ||
        (metaRow && !metaRow.hidden)
    );
    article.querySelector(".block-info")?.toggleAttribute("hidden", !infoVisible);
    article.classList.toggle("block-card--no-info", !infoVisible);
}

const DATE_META_KEYS = new Set(["createdAt", "updatedAt", "connectedAt"]);

function renderBlockMeta(container, block) {
    const items = getBlockMetaItems(block, state.settings?.blockMetaFields);
    // A small card hides these labels: the value alone says what it is.
    // A date keeps its label when another date sits next to it.
    const hasOneDate = items.filter((item) => DATE_META_KEYS.has(item.key)).length === 1;
    const isPlain = (key) => key === "blockId" || key === "type" || (hasOneDate && DATE_META_KEYS.has(key));
    container.replaceChildren(...items.map((item) => {
        const wrapper = document.createElement("span");
        wrapper.className = "block-meta-item";
        const label = document.createElement("span");
        label.className = "block-meta-label";
        label.classList.toggle("is-plain", isPlain(item.key));
        label.textContent = `${item.label}:`;
        const value = document.createElement(item.href ? "a" : "span");
        value.className = "block-meta-value";
        value.textContent = item.value;
        value.title = item.fullValue;
        if (item.href) {
            value.href = item.href;
            value.target = "_blank";
            value.rel = "noopener";
        }
        wrapper.append(label, value);
        return wrapper;
    }));
    container.hidden = !items.length;
}

function buildMainContent(container, block) {
    container.replaceChildren();
    const kind = block.kind;

    if (kind !== "Text" && block.imageUrl) {
        const img = document.createElement("img");
        img.src = block.imageUrl;
        img.alt = block.imageAlt || block.descriptionText || block.title || "Are.na preview";
        img.loading = "lazy";
        container.appendChild(img);
        return;
    }

    if (kind === "Text") {
        const wrapper = document.createElement("div");
        wrapper.className = "text-tile";
        const content = document.createElement("span");
        content.className = "tile-text-content";
        const textContent = block.contentText || block.descriptionText || block.title || "Text";
        content.textContent = textContent.trim() || "Text";
        wrapper.appendChild(content);
        container.appendChild(wrapper);
        return;
    }

    container.appendChild(createChip(getChipLabel(block)));
}

function getChipLabel(block) {
    switch (block.kind) {
        case "Link":
            if (block.linkUrl) return hostnameFromUrl(block.linkUrl);
            break;
        case "Attachment":
            if (block.attachment?.url) return block.attachment.fileName || block.title || "Attachment";
            break;
        case "Embed":
            return block.embed?.type || block.title || "Embed";
        case "Channel":
            if (block.counts?.contents) return formatCount(block.counts.contents, "item");
            if (block.owner?.name) return block.owner.name;
            if (block.channel?.title) return block.channel.title;
            break;
        default:
            break;
    }
    return block.source?.provider?.name || block.descriptionText || block.title || "Untitled";
}

function createChip(label) {
    const chip = document.createElement("div");
    chip.className = "tile-chip";
    chip.textContent = label;
    return chip;
}

function updateCacheStatus() {
    const { cacheLabel: label, cacheButton: button } = elements;
    const status = state.cacheMeta.state || CACHE_STATE.idle;
    if (button) {
        button.disabled = status === CACHE_STATE.working;
    }
    if (!label) {
        return;
    }

    switch (status) {
        case CACHE_STATE.working:
            label.textContent = "Refreshing...";
            break;
        case CACHE_STATE.error:
            label.textContent = sanitizeErrorLabel(state.cacheMeta.lastError);
            break;
        case CACHE_STATE.approvalRequired:
            label.textContent = "Storage approval";
            break;
        default: {
            const blockCount = state.overview?.blockCount ?? state.cacheMeta.blockCount ?? 0;
            label.textContent = blockCount ? formatCount(blockCount, "block") : "Cache idle";
        }
    }
    updateCacheSummaryTooltip();
}

function handleStorageChange(changes, area) {
    if (area !== "local") {
        return;
    }
    if (changes[STORAGE_KEYS.settings]) {
        getSettings().then((settings) => {
            const { displayChanged, selectionChanged } = classifySettingsChanges(settings, state.settings);
            state.settings = settings;
            if (!displayChanged && !selectionChanged) {
                return;
            }
            if (displayChanged) {
                applyTheme(settings);
                barView.render(settings);
            }
            if (!selectionChanged && state.currentBlocks.length) {
                renderLayout(state.currentBlocks);
            } else {
                void renderBlocks();
            }
            if (displayChanged) {
                renderBookmarks();
            }
        });
    }
    const cacheStateChange = changes[STORAGE_KEYS.cacheState];
    if (cacheStateChange?.newValue) {
        const previousRevision = state.cacheMeta.revision;
        applyCacheMeta(cacheStateChange.newValue);
        if (cacheStateChange.newValue.revision !== previousRevision) {
            runtimeCacheLifecycle.read().then(applyCacheSnapshot);
        }
    } else if (cacheStateChange) {
        runtimeCacheLifecycle.read().then(applyCacheSnapshot);
    }
}

function handleResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        if (state.currentBlocks.length) {
            renderLayout(state.currentBlocks);
        }
        repositionOpenMenus();
        if (!bookmarkResizeObserver) {
            applyBookmarkOverflow();
        }
    }, RESIZE_DEBOUNCE);
}

function renderError(error) {
    state.currentBlocks = [];
    const container = elements.blocksContainer;
    if (!container) {
        return;
    }
    container.classList.add("is-empty");
    container.replaceChildren(createEmptyNotice(`Error: ${error.message}`));
}

init();
