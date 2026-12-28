const HAS_DOM = typeof DOMParser !== "undefined" && typeof document !== "undefined";

// Service workers have no DOMParser. Script and style bodies are not text, so
// drop them before stripping the remaining tags.
const stripTags = (html) => html
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, "");

export const toPlainText = (html) => {
    if (!html) return "";
    if (!HAS_DOM) return stripTags(html);

    return new DOMParser().parseFromString(html, "text/html").body.textContent || "";
};
