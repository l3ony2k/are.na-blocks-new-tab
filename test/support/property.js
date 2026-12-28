// A small, dependency-free property runner. Each run draws its input from a
// seeded generator; a failure reports the seed so it can be replayed with
// PROPERTY_SEED=<seed>.
import assert from "node:assert/strict";

const DEFAULT_RUNS = Number(process.env.PROPERTY_RUNS) || 300;

export const createRandom = (seed) => {
    let state = seed >>> 0 || 1;
    const next = () => {
        // xorshift32
        state ^= state << 13;
        state >>>= 0;
        state ^= state >>> 17;
        state ^= state << 5;
        state >>>= 0;
        return state / 4294967296;
    };
    const int = (min, max) => min + Math.floor(next() * (max - min + 1));
    const pick = (values) => values[int(0, values.length - 1)];
    const bool = (probability = 0.5) => next() < probability;
    const array = (generate, min = 0, max = 8) => Array.from({ length: int(min, max) }, () => generate());
    const shuffle = (values) => {
        const copy = [...values];
        for (let index = copy.length - 1; index > 0; index -= 1) {
            const swap = int(0, index);
            [copy[index], copy[swap]] = [copy[swap], copy[index]];
        }
        return copy;
    };
    const string = (alphabet = "abcXYZ 09-_,#", min = 0, max = 12) =>
        Array.from({ length: int(min, max) }, () => pick(alphabet)).join("");
    // Values a corrupted storage entry or a hand-edited setting could hold.
    const junk = (depth = 0) => {
        const choice = int(0, depth > 1 ? 5 : 7);
        switch (choice) {
            case 0: return undefined;
            case 1: return null;
            case 2: return bool();
            case 3: return pick([0, -0, 1, -1, 2.5, 6, 7, 1e9, -1e9, NaN, Infinity, -Infinity, int(-50, 50)]);
            case 4: return string();
            case 5: return pick(["", " ", "Image", "Text", "Link", "auto", "dark", "system", "bookmarks", "none"]);
            case 6: return array(() => junk(depth + 1), 0, 5);
            default: return Object.fromEntries(array(() => [string("abxy", 1, 3), junk(depth + 1)], 0, 4));
        }
    };
    return { next, int, pick, bool, array, shuffle, string, junk };
};

const baseSeed = () => Number(process.env.PROPERTY_SEED) || Math.floor(Math.random() * 2 ** 31);

const describeInput = (input) => {
    try {
        return JSON.stringify(input, (_, value) => (typeof value === "number" && !Number.isFinite(value) ? `${value}` : value === undefined ? "<undefined>" : value));
    } catch {
        return String(input);
    }
};

export const forAll = async (generate, property, { runs = DEFAULT_RUNS } = {}) => {
    const seed = baseSeed();
    for (let run = 0; run < runs; run += 1) {
        const runSeed = seed + run;
        const input = generate(createRandom(runSeed));
        try {
            await property(input);
        } catch (error) {
            assert.fail(`Property failed (PROPERTY_SEED=${runSeed} PROPERTY_RUNS=1)\ninput: ${describeInput(input)}\n${error.stack || error}`);
        }
    }
};
