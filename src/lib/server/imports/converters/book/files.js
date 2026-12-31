// Writes a converted book in the format of sklein-bibliography-corpus-indexer:
// config.yaml, toc.yaml and markdown/. The PDF and the EPUB converters share it.

import { dumpYaml, frontmatter } from "../lib/yaml.js";
import { importTitleSlug } from "../../slug.js";

const SCHEMA_VERSION = 1;

// Lists the entries of a table of contents, in reading order.
export const flattenToc = (nodes) => nodes.flatMap((node) => [node, ...flattenToc(node.children ?? [])]);

// The indexer finds the author of a quotation only after this long dash.
const withLongDash = (markdown) => markdown.replace(/^> -- /gmu, "> — ");

const withoutEmpty = (data) =>
    Object.fromEntries(
        Object.entries(data).filter(([, value]) => value !== null && value !== undefined && value !== ""),
    );

// A node with files under it is a directory, and its own text is in 00-index.md. A node
// without Markdown is a heading in the file of its parent.
function markdownFiles(toc, contents, source) {
    const paths = [...contents.keys()];

    return flattenToc(toc).flatMap((node) => {
        const isDirectory = paths.some((path) => path.startsWith(`${node.path}/`));
        const markdown = contents.get(node.path) ?? (isDirectory ? `# ${node.title}` : null);

        if (markdown === null) return [];

        const data = {
            epub_to_markdown_schema: SCHEMA_VERSION,
            title: node.title,
            path: node.path,
            href: node.href,
            source,
        };

        return {
            path: `markdown/${node.path}${isDirectory ? "/00-index" : ""}.md`,
            content: `${frontmatter(data)}\n\n${withLongDash(markdown)}\n`,
        };
    });
}

// Returns a Map: file path -> content. contents is a Map: path of a toc node -> Markdown.
// images is a Map: file name -> bytes.
export function bookFiles({ toc, contents, images, bibliography, title, source, report }) {
    const config = {
        title,
        max_split_depth: 2,
        max_line_length: 0,
        slug: importTitleSlug(title),
        bibliography: withoutEmpty(bibliography),
        exclude: [],
    };

    return new Map([
        ["config.yaml", dumpYaml(config)],
        ["toc.yaml", dumpYaml({ title, toc })],
        ...markdownFiles(toc, contents, source).map((file) => [file.path, file.content]),
        ...[...images].map(([name, bytes]) => [`markdown/images/${name}`, bytes]),
        ["report.json", `${JSON.stringify(report, null, 2)}\n`],
    ]);
}
