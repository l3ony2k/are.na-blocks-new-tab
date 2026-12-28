// Properties for the text the new tab shows: relative times, block metadata,
// plain-text extraction and the Are.na client's retry policy.
import "./support/chrome-stub.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { forAll } from "./support/property.js";
import { BLOCK_META_FIELDS } from "../extension/scripts/constants.js";
import { formatRelativeTime } from "../extension/scripts/time.js";
import { getBlockMetaItems } from "../extension/scripts/customization.js";
import { toPlainText } from "../extension/scripts/sanitize.js";
import { fetchArenaBlock } from "../extension/scripts/arena-client.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const UNIT_MS = { min: MINUTE, hr: 60 * MINUTE, day: DAY, wk: 7 * DAY, mo: 30 * DAY, yr: 365 * DAY };

const withFixedNow = (now, run) => {
    const realNow = Date.now;
    Date.now = () => now;
    try {
        return run();
    } finally {
        Date.now = realNow;
    }
};

const labelToMs = (label) => {
    if (label === "just now") {
        return 0;
    }
    const [, count, unit] = label.match(/^(\d+) (min|hr|day|wk|mo|yr)s? ago$/);
    return Number(count) * UNIT_MS[unit];
};

test("invariant (counterexample found): relative times are well formed and never count zero units", async () => {
    // Before the fix, 360 to 364 days rendered as "0 yrs ago".
    await forAll((random) => random.pick([
        random.int(-DAY, 3 * 365 * DAY),
        random.int(355 * DAY, 370 * DAY),
        random.pick([0, -1, NaN, Infinity, null, undefined, "x"])
    ]), (delta) => {
        const now = 1_800_000_000_000;
        const label = withFixedNow(now, () => formatRelativeTime(typeof delta === "number" && Number.isFinite(delta) ? now - delta : delta));
        assert.match(label, /^(just now|[1-9]\d* (min|hr|day|wk|mo|yr)s? ago)$/);
        const plural = label.match(/^(\d+) \w+?(s?) ago$/);
        if (plural) {
            assert.equal(plural[2] === "s", plural[1] !== "1", `bad plural in "${label}"`);
        }
    });
});

test("invariant: an older timestamp never reads as more recent", async () => {
    await forAll((random) => [random.int(0, 4 * 365 * DAY), random.int(0, 4 * 365 * DAY)].sort((a, b) => a - b), ([newer, older]) => {
        const now = 1_800_000_000_000;
        const [newerLabel, olderLabel] = withFixedNow(now, () => [formatRelativeTime(now - newer), formatRelativeTime(now - older)]);
        assert.ok(labelToMs(newerLabel) <= labelToMs(olderLabel), `"${newerLabel}" should not be older than "${olderLabel}"`);
    });
});

const blockLike = (random) => ({
    id: random.bool(0.9) ? `${random.int(1, 1e6)}` : null,
    kind: random.pick(["Image", "Text", "Link", null]),
    createdAt: random.pick([null, undefined, "", 0, "not a date", "2024-02-03T04:05:06Z"]),
    updatedAt: random.pick([null, "2024-02-03T04:05:06Z"]),
    commentCount: random.pick([null, undefined, 0, 4, NaN]),
    counts: random.pick([null, { contents: null, blocks: null }, { contents: 3 }]),
    connection: random.pick([null, { pinned: null, position: null }, { pinned: false, position: 2, metadata: { note: random.string("ab ", 0, 3000) } }]),
    metadata: random.bool() ? Object.fromEntries(random.array(() => [random.string("ab_-", 1, 6), random.junk()], 0, 4)) : null,
    owner: random.bool() ? { name: random.string("ab ", 0, 400) } : null,
    attachment: random.bool() ? { fileName: random.string(), fileSize: random.pick([null, 10, 5000, 9e6]) } : null
});

test("0670c9b: block metadata shows only enabled, present fields within length limits", async () => {
    await forAll((random) => ({ block: blockLike(random), fields: random.array(() => random.pick([...BLOCK_META_FIELDS, "bogus"]), 0, 10) }), ({ block, fields }) => {
        const items = getBlockMetaItems(block, fields);
        for (const item of items) {
            const field = item.key.split(":")[0];
            assert.ok(fields.includes(field) || (fields.includes("customMetadata") && field === "connectionMetadata"), `${item.key} was not enabled`);
            assert.ok(item.value.length > 0 && item.value.length <= 320);
            assert.ok(item.fullValue.length <= 2000);
        }
        const keys = items.map((item) => item.key);
        if (!block.createdAt || Number.isNaN(new Date(block.createdAt).getTime())) {
            assert.ok(!keys.includes("createdAt"), "a missing date was shown");
        }
        if (!Number.isFinite(block.commentCount)) {
            assert.ok(!keys.includes("comments"), "missing comments shown as a count");
        }
        if (typeof block.connection?.pinned !== "boolean") {
            assert.ok(!keys.includes("pinned"), "missing pinned flag shown");
        }
    });
});

test("invariant: plain text extracted without a DOM contains no tags", async () => {
    // Proof sketch for the last step: any "<" left over is followed by ">" or by
    // no ">" at all, and removing matches cannot join a "<" to a later ">",
    // because a match starts at "<" and ends at the first ">" after it.
    await forAll((random) => random.string("<>/abcs criptyle=\"' ", 0, 40), (html) => {
        assert.doesNotMatch(toPlainText(html), /<[^>]+>/);
    }, { runs: 2000 });
});

test("e32e695/dda31a7/8ef58f2: the Are.na client retries only what can recover, and bounds error text", async () => {
    const realFetch = globalThis.fetch;
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (callback) => realSetTimeout(callback, 0);
    try {
        await forAll((random) => ({
            statuses: random.array(() => random.pick([200, 400, 401, 404, 429, 500, 503, "network"]), 1, 6),
            token: random.pick(["", "  ", "abc", " abc "]),
            body: random.string("x<>", 0, 400)
        }), async ({ statuses, token, body }) => {
            const seen = [];
            globalThis.fetch = async (_url, { headers }) => {
                const status = statuses[Math.min(seen.length, statuses.length - 1)];
                seen.push(headers.Authorization);
                if (status === "network") {
                    throw new TypeError("Failed to fetch");
                }
                return status === 200
                    ? { ok: true, status, json: async () => ({ id: 1 }) }
                    : { ok: false, status, statusText: "err", text: async () => body };
            };
            let error = null;
            try {
                await fetchArenaBlock("1", { token });
            } catch (caught) {
                error = caught;
            }
            assert.ok(seen.length >= 1 && seen.length <= 4, `${seen.length} attempts`);
            seen.forEach((header) => assert.equal(header, token.trim() ? `Bearer ${token.trim()}` : undefined));
            // The fake answers attempt n with statuses[n], repeating the last one.
            const retryable = (status) => status === "network" || status === 429 || status >= 500;
            let expectedAttempts = 1;
            while (expectedAttempts < 4 && retryable(statuses[Math.min(expectedAttempts - 1, statuses.length - 1)])) {
                expectedAttempts += 1;
            }
            assert.equal(seen.length, expectedAttempts);
            if (error?.status) {
                const detail = error.message.replace(/^Are\.na request failed \(\d+\): /, "");
                assert.ok(detail.length <= 120, `error detail is ${detail.length} characters`);
            }
        }, { runs: 200 });
    } finally {
        globalThis.fetch = realFetch;
        globalThis.setTimeout = realSetTimeout;
    }
});
