import { importTitleSlug } from "../../slug.js";

const ordinal = (index, total) => String(index + 1).padStart(String(total).length, "0");
const slugBase = (title) => importTitleSlug(title) || "section";

function hasUsableTitle(node) {
    return typeof node?.title === "string" && node.title.trim() !== "";
}

// Drops navigation nodes without a title. When an untitled container has
// children, the children move up so their content and hierarchy are kept.
export function filterUsableTocNodes(nodes) {
    if (!Array.isArray(nodes)) return [];

    return nodes.flatMap((node) => {
        if (!hasUsableTitle(node)) return filterUsableTocNodes(node?.children ?? []);

        return [node];
    });
}

export const annotateToc = (nodes, parentPath = "") => {
    const usable = filterUsableTocNodes(nodes);

    return usable.map((node, index) => {
        const slug = `${ordinal(index, usable.length)}-${slugBase(node.title)}`;
        const path = parentPath ? `${parentPath}/${slug}` : slug;
        const children = annotateToc(node.children ?? [], path);

        return children.length > 0
            ? { title: node.title, slug, path, href: node.href, children }
            : { title: node.title, slug, path, href: node.href };
    });
};
