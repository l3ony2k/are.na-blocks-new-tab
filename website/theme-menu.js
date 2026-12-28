// The theme menu: brightness on top, colours below. Opening, closing and Esc
// come from the browser's own popover.
(() => {
    const root = document.documentElement;
    const menu = document.getElementById("theme-menu");
    const label = document.getElementById("theme-label");
    const ICONS = {
        system: "M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11 M8 2.5v11 M10 4v8 M12 5v6",
        light: "M5.5 5.5h5v5h-5z M8 1.5V2 M8 14v.5 M1.5 8H2 M14 8h.5 M3.4 3.4l.2.2 M12.4 12.4l.2.2 M12.6 3.4l-.2.2 M3.6 12.4l-.2.2",
        dark: "M13 9.5A5.5 5.5 0 1 1 6.5 3 4.5 4.5 0 0 0 13 9.5z"
    };
    const CHOICES = { theme: ["system", "light", "dark"], color: ["default", "soft", "cold", "warm"] };
    const title = (value) => value[0].toUpperCase() + value.slice(1);
    const svg = (path, name = "icon") => `<svg class="${name}" viewBox="0 0 16 16" aria-hidden="true"><path d="${path}"/></svg>`;

    menu.innerHTML = Object.entries(CHOICES).map(([key, values]) => values.map((value) => `
        <button type="button" role="menuitemradio" data-key="${key}" data-value="${value}">
            ${key === "color" ? `<i class="swatch" data-color="${value}"></i>` : svg(ICONS[value])}
            <span>${title(value)}</span>${svg("M3 8.5l3.5 3.5L13 5", "icon check")}
        </button>`).join("")).join("<hr>");
    const items = [...menu.querySelectorAll("button")];

    const show = () => {
        items.forEach((item) => item.setAttribute("aria-checked", String(root.dataset[item.dataset.key] === item.dataset.value)));
        document.querySelectorAll(".swatch-button").forEach((item) => item.setAttribute("aria-pressed", String(root.dataset.color === item.dataset.value)));
        document.querySelectorAll("[data-pick]").forEach((item) => item.setAttribute("aria-pressed", String(item.dataset.pick === `${root.dataset.theme} ${root.dataset.color}`)));
        label.textContent = title(root.dataset.theme);
        document.querySelector("#theme-toggle path").setAttribute("d", ICONS[root.dataset.theme] || ICONS.system);
    };

    const pick = (key, value) => {
        root.dataset[key] = value;
        try {
            if (value === CHOICES[key][0]) localStorage.removeItem(`abnt-${key}`);
            else localStorage.setItem(`abnt-${key}`, value);
        } catch {
            // Storage is blocked: the choice lasts until the page closes.
        }
        show();
    };

    // The menu, the demo's swatches and the eight looks all set the same two values.
    document.addEventListener("click", (event) => {
        const item = event.target.closest("[data-key], [data-pick]");
        if (!item) return;
        if (item.dataset.key) {
            pick(item.dataset.key, item.dataset.value);
            return;
        }
        const [theme, color] = item.dataset.pick.split(" ");
        pick("theme", theme);
        pick("color", color);
    });
    menu.addEventListener("toggle", (event) => {
        if (event.newState === "open") items.find((item) => item.getAttribute("aria-checked") === "true")?.focus();
    });
    menu.addEventListener("keydown", (event) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
    });

    if (!CHOICES.theme.includes(root.dataset.theme)) root.dataset.theme = "system";
    if (!CHOICES.color.includes(root.dataset.color)) root.dataset.color = "default";
    show();
})();
