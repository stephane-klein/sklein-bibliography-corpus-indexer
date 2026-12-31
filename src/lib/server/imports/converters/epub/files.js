// Gives a converted EPUB book to bookFiles().

import { bookFiles, flattenToc } from "../book/files.js";
import { annotateToc } from "../book/toc.js";

export function epubFiles({ metadata, toc, sections, images, report }, fileName) {
    const { title, ...bibliography } = metadata;
    const annotated = annotateToc(toc);
    const paths = flattenToc(annotated).map((node) => node.path);
    const markdown = new Map(sections.map((section) => [section.node, section.markdown]));
    const contents = new Map(
        flattenToc(toc).flatMap((node, index) =>
            markdown.has(node.source) ? [[paths[index], markdown.get(node.source)]] : [],
        ),
    );

    return bookFiles({
        toc: annotated,
        contents,
        images,
        title,
        source: fileName,
        report,
        bibliography: { ...bibliography, source_kind: "epub" },
    });
}
