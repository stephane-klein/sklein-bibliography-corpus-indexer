export function formatAuthorName(value) {
    const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
    const comma = text.indexOf(",");

    if (comma === -1) return text;

    const last = text.slice(0, comma).trim();
    const rest = text.slice(comma + 1).trim();

    if (last === "" || rest === "") return text;

    return `${rest} ${last}`;
}
