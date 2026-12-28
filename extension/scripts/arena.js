import { BLOCK_TYPES } from "./constants.js";
import { fetchArenaBlock, fetchArenaChannel, fetchArenaChannelContentsPage, fetchArenaFeedPage } from "./arena-client.js";
import { toPlainText } from "./sanitize.js";

const PER_PAGE = 100;
const MAX_PAGES = 10;
const CHANNEL_CONCURRENCY = 3;

const mapWithConcurrency = async (items, limit, task) => {
    const results = new Array(items.length);
    let nextIndex = 0;
    const worker = async () => {
        while (nextIndex < items.length) {
            const index = nextIndex;
            nextIndex += 1;
            results[index] = await task(items[index]);
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return results;
};

const safeUrl = (url) => {
    if (!url) return null;
    try {
        const inspected = new URL(url);
        return inspected.protocol.startsWith("http") ? inspected.toString() : null;
    } catch {
        return null;
    }
};
const getRenderedPlainText = (value) => value?.plain || toPlainText(value?.html || "") || value?.markdown || "";

const deriveTitle = (item, contentText, descriptionText) =>
    item.title || item.source?.title || contentText || descriptionText || `${item.type || "Block"} ${item.id}`;

const buildArenaUrl = (item) => {
    if (!item) return null;
    if (item.type === "Channel" && item.owner?.slug && item.slug) {
        return `https://www.are.na/${encodeURIComponent(item.owner.slug)}/${encodeURIComponent(item.slug)}`;
    }
    if (item.id) {
        return `https://www.are.na/block/${item.id}`;
    }
    return null;
};
const normalizeOwner = (owner) => {
    if (!owner) return null;
    return {
        id: owner.id ? `${owner.id}` : null,
        type: owner.type || null,
        name: owner.name || null,
        slug: owner.slug || null,
        avatarUrl: safeUrl(owner.avatar),
        initials: owner.initials || null
    };
};

const normalizeSource = (source) => {
    if (!source) return null;
    return {
        url: safeUrl(source.url),
        title: source.title || null,
        provider: source.provider
            ? {
                  name: source.provider.name || null,
                  url: safeUrl(source.provider.url)
              }
            : null
    };
};

const normalizeCounts = (counts) => {
    if (!counts) return null;
    return {
        blocks: Number.isFinite(counts.blocks) ? counts.blocks : null,
        channels: Number.isFinite(counts.channels) ? counts.channels : null,
        contents: Number.isFinite(counts.contents) ? counts.contents : null,
        collaborators: Number.isFinite(counts.collaborators) ? counts.collaborators : null
    };
};

const normalizeMetadataValue = (value, depth = 0) => {
    if (value === null || value === undefined || depth > 2) {
        return null;
    }
    if (typeof value === "string") {
        return value.slice(0, 1000);
    }
    if (typeof value === "number" || typeof value === "boolean") {
        return value;
    }
    if (Array.isArray(value)) {
        return value.slice(0, 20).map(item => normalizeMetadataValue(item, depth + 1));
    }
    if (typeof value === "object") {
        return Object.fromEntries(
            Object.entries(value)
                .slice(0, 20)
                .map(([key, item]) => [key.slice(0, 80), normalizeMetadataValue(item, depth + 1)])
        );
    }
    return `${value}`.slice(0, 1000);
};

const normalizeMetadata = (metadata) => {
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
        return null;
    }
    const entries = Object.entries(metadata).slice(0, 30);
    return entries.length
        ? Object.fromEntries(entries.map(([key, value]) => [key.slice(0, 80), normalizeMetadataValue(value)]))
        : null;
};

const normalizeConnection = (connection) => {
    if (!connection) return null;
    return {
        id: connection.id ? `${connection.id}` : null,
        position: Number.isFinite(connection.position) ? connection.position : null,
        pinned: typeof connection.pinned === "boolean" ? connection.pinned : null,
        connectedAt: connection.connected_at || null,
        connectedBy: normalizeOwner(connection.connected_by),
        metadata: normalizeMetadata(connection.metadata)
    };
};

const extractImage = (item) =>
    safeUrl(
        item.image?.small?.src_2x ||
        item.image?.small?.src ||
        item.image?.medium?.src ||
        item.image?.large?.src ||
        item.image?.src
    );

const extractAttachment = (item) => {
    if (!item.attachment) return null;
    const { url, filename, file_name, file_extension, extension, content_type, file_size } = item.attachment;
    return {
        url: safeUrl(url),
        fileName: filename || file_name || null,
        extension: file_extension || extension || null,
        contentType: content_type || null,
        fileSize: Number.isFinite(file_size) ? file_size : null
    };
};

const extractEmbed = (item) => {
    if (!item.embed) return null;
    const { url, type, title, author_name, author_url, thumbnail_url, width, height } = item.embed;
    return {
        url: safeUrl(url),
        type: type || null,
        title: title || null,
        authorName: author_name || null,
        authorUrl: safeUrl(author_url),
        thumbnailUrl: safeUrl(thumbnail_url),
        width: Number.isFinite(width) ? width : null,
        height: Number.isFinite(height) ? height : null
    };
};

const normalizeArenaItem = (item, context = {}) => {
    const kind = item.type || item.base_type || "Unknown";
    const descriptionText = getRenderedPlainText(item.description);
    const contentText = getRenderedPlainText(item.content);
    const owner = normalizeOwner(item.owner || item.user);
    const source = normalizeSource(item.source);
    const sourceChannel = context.sourceChannel || null;
    const channel = kind === "Channel"
        ? {
              title: item.title || null,
              slug: item.slug || null
          }
        : sourceChannel;

    return {
        id: `${item.id}`,
        kind,
        type: kind,
        slug: item.slug || null,
        title: deriveTitle(item, contentText, descriptionText),
        arenaUrl: buildArenaUrl(item),
        descriptionText,
        contentText,
        createdAt: item.created_at || null,
        updatedAt: item.updated_at || null,
        state: item.state || null,
        visibility: item.visibility || null,
        metadata: normalizeMetadata(item.metadata),
        commentCount: Number.isFinite(item.comment_count) ? item.comment_count : null,
        owner,
        author: owner?.name || null,
        source,
        linkUrl: source?.url || null,
        imageUrl: extractImage(item),
        imageAlt: item.image?.alt_text || null,
        attachment: extractAttachment(item),
        embed: extractEmbed(item),
        channel,
        sourceChannel,
        connection: normalizeConnection(item.connection),
        counts: normalizeCounts(item.counts)
    };
};

// Are.na answers 401 for a channel that is private or does not exist, and one
// failing channel fails the whole refresh, so the error names the channel.
const fetchChannelBlocks = (slug, signal, onProgress, token) =>
    fetchChannelBlocksUnlabelled(slug, signal, onProgress, token).catch((error) => {
        if (error?.status && typeof error.message === "string") {
            error.message = `Channel "${slug}": ${error.message}`;
        }
        throw error;
    });

const fetchChannelBlocksUnlabelled = async (slug, signal, onProgress, token) => {
    const [channel, firstPage] = await Promise.all([
        fetchArenaChannel(slug, { signal, token }),
        fetchArenaChannelContentsPage(slug, { page: 1, per: PER_PAGE, sort: "position_asc", signal, token })
    ]);

    const totalPages = Math.min(firstPage?.meta?.total_pages || 1, MAX_PAGES);
    const pageRequests = [];

    for (let page = 2; page <= totalPages; page += 1) {
        pageRequests.push(
            fetchArenaChannelContentsPage(slug, { page, per: PER_PAGE, sort: "position_asc", signal, token })
                .then((payload) => ({ page, payload }))
        );
    }

    const remainingPages = await Promise.all(pageRequests);
    const orderedPages = [
        { page: 1, payload: firstPage },
        ...remainingPages
    ].sort((left, right) => left.page - right.page);

    const normalized = [];
    for (const { page, payload } of orderedPages) {
        const contents = Array.isArray(payload?.data) ? payload.data : [];
        normalized.push(
            ...contents.map((item) => normalizeArenaItem(item, {
                sourceChannel: {
                    title: channel.title,
                    slug: channel.slug
                }
            }))
        );

        if (typeof onProgress === "function") {
            onProgress({
                slug,
                page,
                total: payload?.meta?.total_count || channel.counts?.contents || normalized.length
            });
        }
    }

    return normalized;
};

const fetchBlocksById = async (ids, signal, token) => {
    const responses = await Promise.all(ids.map((id) => fetchArenaBlock(id, { signal, token })));
    return responses.map((item) => normalizeArenaItem(item));
};

const fetchFeedBlocks = async (token, signal) => {
    if (!token) {
        return [];
    }
    const payload = await fetchArenaFeedPage({ limit: 100, token, signal });
    const activities = Array.isArray(payload?.data) ? payload.data : [];
    const itemsById = new Map();

    for (const activity of activities) {
        for (const item of [activity?.item, activity?.target, activity?.parent]) {
            if (!item || !BLOCK_TYPES.includes(item.type) || itemsById.has(`${item.id}`)) {
                continue;
            }
            const sourceChannel = item.type !== "Channel" && activity?.target?.type === "Channel"
                ? {
                      title: activity.target.title || null,
                      slug: activity.target.slug || null
                  }
                : null;
            itemsById.set(`${item.id}`, normalizeArenaItem(item, { sourceChannel }));
        }
    }

    return [...itemsById.values()];
};

export const buildCache = async ({
    channelSlugs = [],
    accountChannelSlugs = [],
    blockIds = [],
    includeFeed = false,
    token = "",
    signal,
    onProgress
}) => {
    const map = new Map();
    const allChannelSlugs = [...new Set([...channelSlugs, ...accountChannelSlugs].filter(Boolean))];

    const addBlocks = (blocks) => {
        for (const block of blocks) {
            if (BLOCK_TYPES.includes(block.kind || block.type)) {
                map.set(block.id, block);
            }
        }
    };

    const channelResults = await mapWithConcurrency(
        allChannelSlugs,
        CHANNEL_CONCURRENCY,
        (slug) => fetchChannelBlocks(slug, signal, onProgress, token)
    );
    channelResults.forEach(addBlocks);

    // What each source contributed, so Settings can show how the pool formed.
    // A block found in two sources counts in both.
    const usable = (blocks) => blocks.filter((block) => BLOCK_TYPES.includes(block.kind || block.type));
    const channelCounts = {};
    const channelTitles = {};
    allChannelSlugs.forEach((slug, index) => {
        const blocks = channelResults[index] || [];
        channelCounts[slug] = usable(blocks).length;
        const title = blocks.find((block) => block.sourceChannel?.title)?.sourceChannel.title;
        if (title) {
            channelTitles[slug] = title;
        }
    });

    let foundBlockIds = [];
    if (blockIds.length) {
        const blocks = await fetchBlocksById(blockIds, signal, token);
        addBlocks(blocks);
        foundBlockIds = usable(blocks).map((block) => `${block.id}`);
    }

    let feedCount = 0;
    if (includeFeed && token) {
        const blocks = await fetchFeedBlocks(token, signal);
        addBlocks(blocks);
        feedCount = usable(blocks).length;
    }

    return {
        blocksById: Object.fromEntries(map),
        blockIds: [...map.keys()],
        fetchedAt: Date.now(),
        sources: {
            channels: allChannelSlugs,
            manualChannels: channelSlugs,
            accountChannels: accountChannelSlugs,
            blockIds,
            feed: Boolean(includeFeed && token),
            channelCounts,
            channelTitles,
            foundBlockIds,
            feedCount
        }
    };
};
