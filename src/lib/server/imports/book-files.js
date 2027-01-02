import { readImportObjectText, listImportObjectKeys } from "./cache.js";
import { buildBookTree } from "./book-tree.js";
import { parseMarkdown } from "./markdown-files.js";
import { publicationFolder } from "./publication-folder.js";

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

// A video is one document: its transcript is the content of the root node.
function buildVideoNodes({ config, files }) {
    if (files.length !== 1) throw new Error(`A video must have one Markdown file, got ${files.length}`);

    const [file] = files;

    return [
        {
            slug: config.slug,
            nanoid: config.nanoid,
            parent_slug: null,
            depth: 0,
            position: 0,
            title: config.title,
            content: file.body,
            file,
            metadata: { ...file.frontmatter, breadcrumb: [config.title] },
        },
    ];
}

// Returns the nodes that have a Markdown file, with what the next stages need to index them.
export function buildImportDocuments({ config, files }) {
    const slug = config?.slug;

    if (typeof slug !== "string" || slug.length === 0) {
        throw new Error("config.yaml has no slug");
    }

    const sourceKind = config.bibliography?.source_kind;
    const nodes = sourceKind === "video" ? buildVideoNodes({ config, files }) : buildBookTree({ config, files });

    return nodes
        .filter((node) => node.file !== null)
        .map((node) => ({
            node,
            relativePath: node.file.relativePath,
            sourceFile: `${publicationFolder({ sourceKind, slug })}/markdown/${node.file.relativePath}`,
            rootTitle: node.metadata.breadcrumb.join(" > "),
            body: node.file.body,
        }));
}
