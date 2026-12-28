// Properties for settings normalization and change detection. Each test names
// the commit whose fix it guards.
import "./support/chrome-stub.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { forAll } from "./support/property.js";
import {
    BAR_COMPONENTS,
    BLOCK_META_FIELDS,
    BLOCK_TYPES,
    DATE_FORMATS,
    DEFAULT_BAR_LAYOUT,
    DEFAULT_SETTINGS,
    MIN_CACHE_BUDGET_MB,
    TILE_SIZE_OPTIONS,
    TIME_FORMATS
} from "../extension/scripts/constants.js";
import { canonicalizeSettings, classifySettingsChanges, parseSourceInput } from "../extension/scripts/settings-model.js";
import { normalizeBarLayout } from "../extension/scripts/bar-customization.js";

const SLOTS = [["top", "left"], ["top", "right"], ["bottom", "left"], ["bottom", "right"]];

const settingsLike = (random) => {
    const plausible = {
        channelSlugs: () => random.bool() ? random.array(() => random.pick([" Foo", "foo", "BAR ", "", "a-b", 12, null])) : random.string(),
        accountChannelSlugs: () => random.array(() => random.pick(["mine", "Mine ", "x", 3, "foo", " BAR", "a-b"])),
        blockIds: () => random.bool() ? random.array(() => random.pick(["#123", "123", " 9", "abc", 456, "1-2"])) : random.string("0123456789, #x"),
        filters: () => random.array(() => random.pick([...BLOCK_TYPES, "Bogus", "", "image"])),
        blockCount: () => random.pick([0, 1, 3, 6, 7, "4", "100", -2, 2.7, NaN, Infinity, null, undefined, true]),
        showHeader: () => random.pick([true, false, undefined, 0, 1, "", "no"]),
        showFooter: () => random.pick([true, false, undefined, 0, 1, "", "no"]),
        theme: () => random.pick(["system", "light", "dark", "x", undefined]),
        color: () => random.pick(["default", "soft", "cold", "warm", "x", undefined]),
        tileSize: () => random.pick([...TILE_SIZE_OPTIONS, "xxl", undefined]),
        includeFeed: () => random.junk(),
        cacheBudgetMb: () => random.pick([0, 1, 4.6, 5, 25, 100.4, "30", -1, NaN, Infinity, null, undefined]),
        barLayout: () => random.bool(0.2) ? random.junk() : {
            top: { left: random.pick(BAR_COMPONENTS.concat(["bogus", undefined])), right: random.pick(BAR_COMPONENTS.concat(["bogus", undefined])) },
            bottom: { left: random.pick(BAR_COMPONENTS.concat(["bogus", undefined])), right: random.pick(BAR_COMPONENTS.concat(["bogus", undefined])) }
        },
        dateFormat: () => random.pick([...DATE_FORMATS, "bogus", undefined]),
        timeFormat: () => random.pick([...TIME_FORMATS, "bogus", undefined]),
        blockMetaFields: () => random.bool(0.2) ? random.junk() : random.array(() => random.pick([...BLOCK_META_FIELDS, "bogus"]))
    };
    if (random.bool(0.05)) {
        return random.junk();
    }
    const value = {};
    for (const [key, generate] of Object.entries(plausible)) {
        if (random.bool(0.7)) {
            value[key] = random.bool(0.1) ? random.junk() : generate();
        }
    }
    return value;
};

const isUnique = (values) => new Set(values).size === values.length;

test("211a6b4/a99f92c: slugs and block ids are normalized, unique and never throw", async () => {
    await forAll(settingsLike, (input) => {
        const settings = canonicalizeSettings(input);
        for (const field of ["channelSlugs", "accountChannelSlugs"]) {
            assert.ok(Array.isArray(settings[field]));
            assert.ok(isUnique(settings[field]), `${field} has duplicates`);
            for (const slug of settings[field]) {
                assert.equal(typeof slug, "string");
                assert.ok(slug.length > 0);
                assert.equal(slug, slug.trim().toLowerCase());
            }
        }
        assert.ok(isUnique(settings.blockIds));
        settings.blockIds.forEach((id) => assert.match(id, /^\d+$/));
    });
});

test("a99f92c: every field lands in its allowed domain", async () => {
    await forAll(settingsLike, (input) => {
        const settings = canonicalizeSettings(input);
        assert.ok(settings.filters.length > 0);
        assert.ok(isUnique(settings.filters));
        settings.filters.forEach((filter) => assert.ok(BLOCK_TYPES.includes(filter)));
        assert.ok(Number.isInteger(settings.blockCount) && settings.blockCount >= 1 && settings.blockCount <= 6);
        assert.ok(["system", "light", "dark"].includes(settings.theme));
        assert.ok(["default", "soft", "cold", "warm"].includes(settings.color));
        assert.ok(TILE_SIZE_OPTIONS.includes(settings.tileSize));
        assert.ok(DATE_FORMATS.includes(settings.dateFormat));
        assert.ok(TIME_FORMATS.includes(settings.timeFormat));
        assert.equal(typeof settings.includeFeed, "boolean");
        assert.equal(typeof settings.showHeader, "boolean");
        assert.equal(typeof settings.showFooter, "boolean");
        settings.blockMetaFields.forEach((field) => assert.ok(BLOCK_META_FIELDS.includes(field)));
        assert.ok(isUnique(settings.blockMetaFields));
    });
});

test("6d3171c: a missing header or footer flag means visible", async () => {
    await forAll(settingsLike, (input) => {
        const source = input && typeof input === "object" ? { ...input, showHeader: undefined, showFooter: undefined } : input;
        const settings = canonicalizeSettings(source);
        assert.equal(settings.showHeader, true);
        assert.equal(settings.showFooter, true);
    });
});

test("0670c9b: results never share arrays with DEFAULT_SETTINGS", async () => {
    const before = structuredClone(DEFAULT_SETTINGS);
    await forAll(settingsLike, (input) => {
        const settings = canonicalizeSettings(input);
        for (const [key, value] of Object.entries(settings)) {
            if (Array.isArray(value)) {
                assert.notEqual(value, DEFAULT_SETTINGS[key], `${key} aliases the default`);
                value.push("mutated");
            }
        }
        settings.barLayout.top.left = "mutated";
    });
    assert.deepEqual(DEFAULT_SETTINGS, before);
});

test("403143e: the cache budget is a whole number of MiB, at least the minimum", async () => {
    await forAll(settingsLike, (input) => {
        const { cacheBudgetMb } = canonicalizeSettings(input);
        assert.ok(Number.isInteger(cacheBudgetMb));
        assert.ok(cacheBudgetMb >= MIN_CACHE_BUDGET_MB);
        const raw = input && typeof input === "object" ? Number(input.cacheBudgetMb) : NaN;
        if (!Number.isFinite(raw)) {
            assert.equal(cacheBudgetMb, DEFAULT_SETTINGS.cacheBudgetMb);
        }
    });
});

test("invariant: canonicalization is idempotent", async () => {
    await forAll(settingsLike, (input) => {
        const once = canonicalizeSettings(input);
        assert.deepEqual(canonicalizeSettings(once), once);
    });
});

test("a99f92c/403143e: change detection ignores order and representation", async () => {
    await forAll((random) => ({ base: settingsLike(random), seed: random.int(0, 1e9) }), ({ base, seed }) => {
        const settings = canonicalizeSettings(base);
        assert.equal(classifySettingsChanges(settings, settings).changed, false);
        assert.equal(classifySettingsChanges(base, settings).changed, false, "raw vs canonical differs");

        const reordered = {
            ...settings,
            filters: [...settings.filters].reverse(),
            accountChannelSlugs: [...settings.accountChannelSlugs].reverse(),
            blockMetaFields: [...settings.blockMetaFields].reverse()
        };
        assert.equal(classifySettingsChanges(reordered, settings).changed, false, `reordering counted as a change (${seed})`);
    });
});

test("a99f92c: a filters-only change is a selection change, not a source change", async () => {
    await forAll((random) => ({ base: settingsLike(random), filters: random.array(() => random.pick(BLOCK_TYPES), 1, 4) }), ({ base, filters }) => {
        const current = canonicalizeSettings(base);
        const next = { ...current, filters };
        const changes = classifySettingsChanges(next, current);
        assert.equal(changes.sourcesChanged, false);
        assert.equal(changes.displayChanged, false);
        assert.equal(changes.selectionChanged, changes.changed);
    });
});

test("invariant: change detection is symmetric", async () => {
    await forAll((random) => [settingsLike(random), settingsLike(random)], ([left, right]) => {
        const forward = classifySettingsChanges(canonicalizeSettings(left), canonicalizeSettings(right));
        const backward = classifySettingsChanges(canonicalizeSettings(right), canonicalizeSettings(left));
        assert.deepEqual(forward, backward);
    });
});

test("0670c9b: a bar layout never shows a component twice and every slot is valid", async () => {
    await forAll((random) => settingsLike(random)?.barLayout ?? random.junk(), (input) => {
        const layout = normalizeBarLayout(input);
        const used = SLOTS.map(([bar, slot]) => layout[bar][slot]);
        used.forEach((component) => assert.ok(BAR_COMPONENTS.includes(component)));
        const shown = used.filter((component) => component !== "none");
        assert.ok(isUnique(shown), `duplicate component in ${used}`);
        assert.deepEqual(normalizeBarLayout(layout), layout);
        // A slot keeps its valid request unless an earlier slot already took it.
        const taken = new Set();
        for (const [bar, slot] of SLOTS) {
            const requested = BAR_COMPONENTS.includes(input?.[bar]?.[slot]) ? input[bar][slot] : DEFAULT_BAR_LAYOUT[bar][slot];
            const expected = requested !== "none" && !taken.has(requested) ? requested : "none";
            assert.equal(layout[bar][slot], expected);
            if (expected !== "none") {
                taken.add(expected);
            }
        }
    });
});

test("settings UX: a channel is in one list only, and the pool keeps every channel", async () => {
    await forAll(settingsLike, (input) => {
        const settings = canonicalizeSettings(input);
        const typed = new Set(settings.channelSlugs);
        assert.ok(settings.accountChannelSlugs.every((slug) => !typed.has(slug)), "account list repeats a typed slug");
        const raw = input && typeof input === "object" ? input : {};
        const before = canonicalizeSettings({ channelSlugs: raw.channelSlugs });
        const picks = canonicalizeSettings({ channelSlugs: [], accountChannelSlugs: raw.accountChannelSlugs });
        const pool = new Set([...settings.channelSlugs, ...settings.accountChannelSlugs]);
        const expected = new Set([...before.channelSlugs, ...picks.accountChannelSlugs]);
        assert.deepEqual([...pool].sort(), [...expected].sort(), "dropping duplicates changed the pool");
    });
});

const sourceText = (random) => {
    const slug = () => random.pick(["ephemeral-visions", "Device-Gadget", "a_b", "x"]);
    const id = () => `${random.int(1, 99999999)}`;
    const token = () => random.pick([
        slug,
        id,
        () => `#${id()}`,
        () => `https://www.are.na/lok/${slug()}`,
        () => `are.na/lok/${slug()}?tab=1`,
        () => `https://www.are.na/block/${id()}`,
        () => `www.are.na/block/${id()}#top`,
        () => "https://www.are.na/lok",
        () => "are.na/block/abc",
        () => "are.na/lok/%zz",
        () => random.string("abc/:.?#%$ ", 1, 6)
    ])();
    return { text: random.array(token, 0, 5).join(random.pick([" ", ",", ", ", "\n"])), kind: random.pick(["channel", "block"]) };
};

test("settings UX: added text becomes valid sources or is reported, never lost", async () => {
    await forAll(sourceText, ({ text, kind }) => {
        const { sources, invalid } = parseSourceInput(text, kind);
        const tokens = text.split(/[\s,]+/).filter(Boolean);
        assert.equal(sources.length + invalid.length, tokens.length, "a token was dropped silently");
        sources.forEach((source) => {
            if (source.kind === "block") {
                assert.match(source.value, /^\d+$/);
            } else {
                assert.equal(source.kind, "channel");
                assert.equal(source.value, source.value.toLowerCase());
                assert.doesNotMatch(source.value, /[/?#]/);
            }
        });
        // A link decides its own kind, whatever the switch says.
        tokens.forEach((token) => {
            const block = token.match(/are\.na\/block\/(\d+)(?:[?#]|$)/);
            if (block) {
                assert.deepEqual(parseSourceInput(token, "channel").sources, [{ kind: "block", value: block[1] }]);
            }
        });
    });
    assert.deepEqual(parseSourceInput("https://www.are.na/lok/ephemeral-visions").sources, [{ kind: "channel", value: "ephemeral-visions" }]);
    assert.deepEqual(parseSourceInput("#40240825", "block").sources, [{ kind: "block", value: "40240825" }]);
});
