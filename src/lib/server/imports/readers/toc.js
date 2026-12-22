import { importTitleSlug } from "../slug.js";

const ordinal = (index, total) => String(index + 1).padStart(String(total).length, "0");
const slugBase = (title) => importTitleSlug(title) || "section";

export const annotateToc = (nodes, parentPath = "") =>
    nodes.map((node, index) => {
        const slug = `${ordinal(index, nodes.length)}-${slugBase(node.title)}`;
        const path = parentPath ? `${parentPath}/${slug}` : slug;
        const children = annotateToc(node.children ?? [], path);

        return children.length > 0
            ? { title: node.title, slug, path, href: node.href, children }
            : { title: node.title, slug, path, href: node.href };
    });
