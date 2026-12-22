import { readImportObjectText, listImportObjectKeys } from "./cache.js";
import { buildBookTree } from "./book-tree.js";
import { parseMarkdown } from "./markdown-files.js";

export async function loadMarkdownFiles(markdownPrefix) {
    const keys = await listImportObjectKeys({ prefix: `${markdownPrefix}markdown/` });
    const markdownKeys = keys.filter((key) => key.endsWith(".md"));
    const files = await Promise.all(
        markdownKeys.map(async (key) => {
            const raw = await readImportObjectText(key);
            const { frontmatter, body } = parseMarkdown(raw);
            const relativePath = key.slice(`${markdownPrefix}markdown/`.length);

            return { relativePath, raw, frontmatter, body };
        }),
    );

    return files.sort((left, right) =>
        left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
    );
}

export function buildBookDocuments({ config, files }) {
    const slug = config?.slug;

    if (typeof slug !== "string" || slug.length === 0) {
        throw new Error("config.yaml has no slug");
    }

    return buildBookTree({ config, files })
        .filter((node) => node.file !== null)
        .map((node) => ({
            node,
            relativePath: node.file.relativePath,
            sourceFile: `books/${slug}/markdown/${node.file.relativePath}`,
            rootTitle: node.metadata.breadcrumb.join(" > "),
            body: node.file.body,
        }));
}
