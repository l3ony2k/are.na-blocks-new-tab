// Properties for the bookmark submenu safe zone (vibedesign.tips 002).
import assert from "node:assert/strict";
import { test } from "node:test";
import { forAll } from "./support/property.js";
import { isHeadingToSubmenu, pointInTriangle, safeStripWidth } from "../extension/scripts/menu-intent.js";

const point = (random) => ({ x: random.int(-400, 1600), y: random.int(-400, 1200) });

const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

// A parent menu with its submenu opening to the right, overlapping or with a small gap.
const menuPair = (random) => {
    const parent = rect(random.int(0, 600), random.int(0, 400), random.int(120, 320), random.int(60, 500));
    const submenu = rect(parent.right + random.int(-8, 12), random.int(0, 600), random.int(120, 320), random.int(40, 500));
    return { parent, submenu };
};

const mirrorPoint = (p) => ({ x: -p.x, y: p.y });
const mirrorRect = (r) => rect(-r.right, r.top, r.width, r.height);

test("invariant: point-in-triangle ignores vertex order and contains its own vertices and centroid", async () => {
    await forAll((random) => ({ a: point(random), b: point(random), c: point(random), p: point(random) }), ({ a, b, c, p }) => {
        const expected = pointInTriangle(p, a, b, c);
        for (const [u, v, w] of [[a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) {
            assert.equal(pointInTriangle(p, u, v, w), expected);
        }
        for (const vertex of [a, b, c]) assert.ok(pointInTriangle(vertex, a, b, c));
        const centroid = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
        assert.ok(pointInTriangle(centroid, a, b, c));
    });
});

test("invariant: the safe strip stays between 56 and 90 px", async () => {
    await forAll((random) => random.int(0, 2000), (width) => {
        const strip = safeStripWidth(width);
        assert.ok(strip >= 56 && strip <= 90);
    });
});

test("invariant: a pointer heading straight for the submenu's near edge is protected", async () => {
    await forAll((random) => {
        const { parent, submenu } = menuPair(random);
        const apex = { x: random.int(parent.left, parent.right), y: random.int(parent.top, parent.bottom) };
        const target = { x: submenu.left, y: random.int(submenu.top + 2, submenu.bottom - 2) };
        return { parent, submenu, apex, target, t: random.int(0, 100) / 100 };
    }, ({ parent, submenu, apex, target, t }) => {
        const pointer = { x: apex.x + (target.x - apex.x) * t, y: apex.y + (target.y - apex.y) * t };
        const inStrip = pointer.x >= parent.right - safeStripWidth(parent.width);
        const heading = isHeadingToSubmenu({ apex, pointer, parentRect: parent, submenuRect: submenu });
        // Small float error can put a point on the segment just outside; only check clear cases.
        if (inStrip && target.x - apex.x > 1) assert.ok(heading);
        if (!inStrip) assert.ok(!heading);
    });
});

test("invariant: moving away from the submenu, or staying outside the strip, is never protected", async () => {
    await forAll((random) => {
        const { parent, submenu } = menuPair(random);
        // Where the menus overlap the pointer is already over the submenu, so start left of its edge.
        const apex = { x: random.int(parent.left, Math.min(parent.right, submenu.left - 1)), y: random.int(parent.top, parent.bottom) };
        const pointer = { x: apex.x - random.int(1, 200), y: apex.y + random.int(-200, 200) };
        return { parent, submenu, apex, pointer };
    }, ({ parent, submenu, apex, pointer }) => {
        assert.ok(!isHeadingToSubmenu({ apex, pointer, parentRect: parent, submenuRect: submenu }));
    });
});

test("invariant: a submenu flipped to the left gets the mirrored safe zone", async () => {
    await forAll((random) => {
        const { parent, submenu } = menuPair(random);
        return { parent, submenu, apex: point(random), pointer: point(random) };
    }, ({ parent, submenu, apex, pointer }) => {
        assert.equal(
            isHeadingToSubmenu({ apex: mirrorPoint(apex), pointer: mirrorPoint(pointer), parentRect: mirrorRect(parent), submenuRect: mirrorRect(submenu) }),
            isHeadingToSubmenu({ apex, pointer, parentRect: parent, submenuRect: submenu })
        );
    });
});
