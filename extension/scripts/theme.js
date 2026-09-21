const THEME_CLASSES = ["theme-light", "theme-dark"];

export const applyTheme = (mode = "system") => {
    const root = document.documentElement;
    root.classList.remove(...THEME_CLASSES);
    root.dataset.theme = mode;
    if (mode === "light") root.classList.add("theme-light");
    else if (mode === "dark") root.classList.add("theme-dark");
};
