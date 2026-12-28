// Runs in the head, before the first paint. The settings live in extension
// storage, which is only readable later, so theme.js leaves a copy here and a
// chosen theme does not flash on a new tab. A classic script, not a module:
// modules run after the page is parsed.
(() => {
    const root = document.documentElement;
    try {
        root.dataset.theme = localStorage.getItem("theme") || "system";
        root.dataset.color = localStorage.getItem("color") || "default";
    } catch {
        // Storage is blocked: theme.js sets both once the settings are read.
    }

    // Overlay scrollbars (Mac) are the system's own and stay. Classic ones,
    // which take up room (Windows, many Linux desktops), are hidden and drawn
    // by scroll.js; only those browsers load it.
    if (/^Mac|^iP/.test(navigator.platform) || matchMedia("(forced-colors: active)").matches) return;
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;top:-99px;width:50px;height:50px;overflow:scroll";
    root.append(probe);
    const classic = probe.offsetWidth > probe.clientWidth;
    probe.remove();
    if (!classic) return;
    const script = document.createElement("script");
    script.src = "../scripts/scroll.js";
    script.onerror = () => root.classList.remove("lok-draw");
    root.classList.add("lok-draw");
    document.head.append(script);
})();
