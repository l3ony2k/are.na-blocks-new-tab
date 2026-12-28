// Properties for building, storing and sampling the block cache.
import { resetChromeStorage } from "./support/chrome-stub.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { forAll } from "./support/property.js";
import { BLOCK_TYPES, STORAGE_KEYS } from "../extension/scripts/constants.js";
import { buildCache } from "../extension/scripts/arena.js";
import { prepareCandidate, sampleWithoutReplacement } from "../extension/scripts/cache-store.js";
import { createBackgroundCacheLifecycle } from "../extension/scripts/cache-refresh.js";
import { storage } from "../extension/scripts/extension-api.js";

const ITEM_TYPES = [...BLOCK_TYPES, "Unknown", undefined];

// A fake Are.na API: random channels with paged contents, random blocks by id and
// a random feed, answered in a random order.
const apiLike = (random) => {
    const idPool = Array.from({ length: 30 }, (_, index) => 1000 + index);
    const item = () => ({
        id: random.pick(idPool),
        type: random.pick(ITEM_TYPES),
        title: random.bool() ? random.string() : null,
        content: random.bool() ? { html: `<p>${random.string()}</p>` } : null,
        description: random.bool() ? { plain: random.string() } : null
    });
    const channels = {};
    for (const slug of random.array(() => random.pick(["a", "b", "c", "d", "e"]), 0, 5)) {
        channels[slug] = random.array(() => random.array(item, 0, 5), 1, 3);
    }
    const slugs = Object.keys(channels);
    return {
        channels,
        blocks: Object.fromEntries(idPool.map((id) => [id, { id, type: random.pick(ITEM_TYPES), title: `block ${id}` }])),
        feed: random.array(() => ({ item: random.bool(0.8) ? item() : null, target: random.bool() ? { ...item(), type: "Channel", slug: "f" } : null }), 0, 6),
        channelSlugs: random.array(() => random.pick(slugs.length ? slugs : ["a"]), 0, 4),
        accountChannelSlugs: random.array(() => random.pick(slugs.length ? slugs : ["a"]), 0, 3),
        blockIds: [...new Set(random.array(() => `${random.pick(idPool)}`, 0, 4))],
        includeFeed: random.bool(),
        token: random.bool() ? "secret" : "",
        delays: random.array(() => random.int(0, 3), 64, 64)
    };
};

const installFakeApi = (api) => {
    const requests = [];
    let call = 0;
    globalThis.fetch = async (url) => {
        const { pathname, searchParams } = new URL(url);
        requests.push(pathname);
        const wait = api.delays[call++ % api.delays.length];
        for (let tick = 0; tick < wait; tick += 1) {
            await new Promise((resolve) => setImmediate(resolve));
        }
        const json = (body) => ({ ok: true, status: 200, json: async () => body });
        let match;
        if ((match = pathname.match(/^\/v3\/channels\/([^/]+)\/contents$/))) {
            const pages = api.channels[match[1]] || [[]];
            const page = Number(searchParams.get("page"));
            const total = pages.reduce((sum, items) => sum + items.length, 0);
            return json({ data: pages[page - 1] || [], meta: { total_pages: pages.length, total_count: total } });
        }
        if ((match = pathname.match(/^\/v3\/channels\/([^/]+)$/))) {
            return json({ title: match[1].toUpperCase(), slug: match[1], counts: { contents: 0 } });
        }
        if ((match = pathname.match(/^\/v3\/blocks\/(\d+)$/))) {
            return json(api.blocks[match[1]]);
        }
        if (pathname === "/v3/me/feed") {
            return json({ data: api.feed });
        }
        return { ok: false, status: 404, statusText: "Not Found", text: async () => "" };
    };
    return requests;
};

// The order buildCache promises: channels in input order and pages in page
// order, then blocks requested by id, then the feed; first sighting wins.
const expectedOrder = (api) => {
    const order = [];
    const seen = new Set();
    const add = (item) => {
        if (item && BLOCK_TYPES.includes(item.type) && !seen.has(`${item.id}`)) {
            seen.add(`${item.id}`);
            order.push(`${item.id}`);
        }
    };
    for (const slug of new Set([...api.channelSlugs, ...api.accountChannelSlugs])) {
        (api.channels[slug] || [[]]).flat().forEach(add);
    }
    api.blockIds.forEach((id) => add(api.blocks[id]));
    if (api.includeFeed && api.token) {
        api.feed.forEach((activity) => [activity.item, activity.target].forEach(add));
    }
    return order;
};

test("ee162b6/0670c9b/680bc16: buildCache dedupes, keeps source order and fetches each channel once", async () => {
    const realFetch = globalThis.fetch;
    try {
        await forAll(apiLike, async (api) => {
            const requests = installFakeApi(api);
            const cache = await buildCache(api);
            // Ids are numeric strings, so Object.keys lists them in numeric order;
            // blockIds carries the order and must name exactly the same blocks.
            assert.deepEqual([...cache.blockIds].sort(), Object.keys(cache.blocksById).sort());
            assert.deepEqual(cache.blockIds, expectedOrder(api));
            Object.values(cache.blocksById).forEach((block) => assert.ok(BLOCK_TYPES.includes(block.kind)));
            for (const slug of new Set([...api.channelSlugs, ...api.accountChannelSlugs])) {
                assert.equal(requests.filter((path) => path === `/v3/channels/${slug}`).length, 1, `${slug} fetched more than once`);
            }
        }, { runs: 150 });
    } finally {
        globalThis.fetch = realFetch;
    }
});

const candidateLike = (random) => {
    const blocksById = {};
    const blockIds = random.array(() => `${random.int(1, 25)}`, 0, 30);
    for (const id of blockIds) {
        blocksById[id] = random.bool(0.9)
            ? { id: random.bool(0.9) ? id : Number(id), kind: random.pick(ITEM_TYPES), title: random.string() }
            : null;
    }
    return { blockIds, blocksById, fetchedAt: random.pick([Date.now(), 0, undefined]), sources: random.bool() ? { channels: ["x"] } : null };
};

test("403143e: prepared cache metadata is internally consistent", async () => {
    await forAll(candidateLike, (candidate) => {
        const snapshot = structuredClone(candidate);
        const { records, metadata } = prepareCandidate(candidate);
        assert.deepEqual(candidate, snapshot, "prepareCandidate mutated its input");
        assert.equal(metadata.blockCount, records.length);
        assert.equal(BLOCK_TYPES.reduce((sum, type) => sum + metadata.typeCounts[type], 0), records.length);
        records.forEach((record, index) => {
            assert.equal(record.cacheOrder, index);
            assert.ok(BLOCK_TYPES.includes(record.kind));
        });
        for (const type of BLOCK_TYPES) {
            assert.equal(metadata.blockIdsByType[type].length, metadata.typeCounts[type]);
        }
        const recordBytes = records.reduce((sum, record) => sum + Buffer.byteLength(JSON.stringify(record)), 0);
        assert.ok(metadata.estimatedBytes >= recordBytes + Buffer.byteLength(JSON.stringify(metadata)));
    });
});

test("invariant (counterexample found): prepared records have unique ids", async () => {
    // The store keeps one row per id. Before this fix, ["1", "1"] produced two
    // records, blockCount 2 and one stored row, and readOverview then discarded
    // the whole cache as corrupt.
    await forAll(candidateLike, (candidate) => {
        const { records } = prepareCandidate(candidate);
        assert.equal(new Set(records.map((record) => record.id)).size, records.length);
    });
});

test("403143e: random picks are distinct members, as many as asked for or available", async () => {
    await forAll((random) => ({
        values: [...new Set(random.array(() => random.int(0, 40), 0, 30))],
        count: random.pick([0, 1, 3, 6, 50, -1, 2.9, NaN, "4", null, undefined, Infinity])
    }), ({ values, count }) => {
        const sample = sampleWithoutReplacement(values, count);
        const requested = Math.max(0, Math.trunc(Number(count) || 0));
        assert.equal(sample.length, Math.min(values.length, requested));
        assert.equal(new Set(sample).size, sample.length);
        sample.forEach((value) => assert.ok(values.includes(value)));
    });
});

test("invariant (race found): a refresh never settles with a run that began before it was requested", async () => {
    await forAll((random) => ({
        calls: random.array(() => random.int(0, 6), 1, 8),
        durations: random.array(() => random.int(0, 6), 8, 8)
    }), async ({ calls, durations }) => {
        resetChromeStorage();
        let version = 0;
        let runIndex = 0;
        const finishedRunVersions = [];
        // Stands in for the Are.na fetch. It records which settings version the run
        // read, then finishes; storing the result fails in Node (no IndexedDB),
        // which is fine: each call must still settle only after a fresh run.
        const lifecycle = createBackgroundCacheLifecycle(async ({ channelSlugs }) => {
            const duration = durations[runIndex++ % durations.length];
            for (let tick = 0; tick < duration; tick += 1) {
                await new Promise((resolve) => setImmediate(resolve));
            }
            finishedRunVersions.push(Number(channelSlugs[0].slice(1)));
            return { blocksById: {}, blockIds: [], fetchedAt: Date.now(), sources: {} };
        });
        const settled = [];
        for (const gap of calls) {
            version += 1;
            await storage.set({ [STORAGE_KEYS.settings]: { channelSlugs: [`v${version}`] } });
            const requestedAt = version;
            settled.push(lifecycle.refresh().catch(() => {}).then(() => {
                assert.ok(
                    finishedRunVersions.some((seen) => seen >= requestedAt),
                    `call made at settings v${requestedAt} settled after runs that read only ${finishedRunVersions}`
                );
            }));
            for (let tick = 0; tick < gap; tick += 1) {
                await new Promise((resolve) => setImmediate(resolve));
            }
        }
        await Promise.all(settled);
    }, { runs: 150 });
});
