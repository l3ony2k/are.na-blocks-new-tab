// Shows a theme that is not saved yet.
export const previewTheme = ({ theme, color }) => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.color = color;
};

// <html data-theme> pins light or dark, <html data-color> picks a colour set.
// The copy in localStorage is for theme-boot.js, which runs before the settings
// can be read.
export const applyTheme = ({ theme, color }) => {
    previewTheme({ theme, color });
    try {
        localStorage.setItem("theme", theme);
        localStorage.setItem("color", color);
    } catch {
        // Only the first paint of the next tab depends on the copy.
    }
};

// The font ships with the extension, so it is ready within a few milliseconds.
// Waiting for it means text and block sizes never change after they appear.
export const whenFontReady = () => Promise.race([
    Promise.all(["400", "600"].map((weight) => document.fonts.load(`${weight} 14px "Ioskeley Mono"`))).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 200))
]);
