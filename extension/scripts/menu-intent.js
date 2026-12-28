// Hover intent for nested bookmark menus (vibedesign.tips 002): rows act after a
// short delay, and a pointer travelling diagonally toward an open submenu does
// not open the sibling rows it crosses on the way.

export const MENU_INTENT = Object.freeze({
    openDelay: 220,
    recheckInterval: 80,
    safeWindow: 1200,
    stripMin: 56,
    stripMax: 90,
    stripRatio: 0.43
});

const cross = (origin, u, v) => (u.x - origin.x) * (v.y - origin.y) - (u.y - origin.y) * (v.x - origin.x);

// Inside or on the edge of triangle abc, by the signs of the three edge cross products.
export function pointInTriangle(point, a, b, c) {
    const d1 = cross(a, b, point);
    const d2 = cross(b, c, point);
    const d3 = cross(c, a, point);
    const hasNegative = d1 < 0 || d2 < 0 || d3 < 0;
    const hasPositive = d1 > 0 || d2 > 0 || d3 > 0;
    return !(hasNegative && hasPositive);
}

// How far from the submenu side of the parent the safe zone reaches.
export function safeStripWidth(parentWidth) {
    return Math.min(MENU_INTENT.stripMax, Math.max(MENU_INTENT.stripMin, parentWidth * MENU_INTENT.stripRatio));
}

// True when the pointer, coming from `apex`, is on its way into the open submenu:
// inside the triangle from apex to the submenu's near edge, and within the strip
// of the parent menu next to that edge.
export function isHeadingToSubmenu({ apex, pointer, parentRect, submenuRect }) {
    if (!apex || !pointer || !parentRect || !submenuRect) return false;
    const parentCenter = parentRect.left + parentRect.width / 2;
    const submenuCenter = submenuRect.left + submenuRect.width / 2;
    const opensRight = submenuCenter >= parentCenter;
    const strip = safeStripWidth(parentRect.width);
    const inStrip = opensRight
        ? pointer.x >= parentRect.right - strip
        : pointer.x <= parentRect.left + strip;
    if (!inStrip) return false;
    const edgeX = opensRight ? submenuRect.left : submenuRect.right;
    return pointInTriangle(
        pointer,
        apex,
        { x: edgeX, y: submenuRect.top },
        { x: edgeX, y: submenuRect.bottom }
    );
}
