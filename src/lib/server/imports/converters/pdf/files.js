// Gives a converted PDF book to bookFiles().

import { bookFiles } from "../book/files.js";
import { normalizeIsbn } from "../../isbn.js";
import { annotateToc } from "../book/toc.js";

// A section with a parent goes under it. The indexer needs unique paths, and
// annotateToc() numbers them.
function sectionTree(sections) {
    const nodes = [];

    for (const section of sections) {
        const node = { title: section.title, href: section.page ? `#page=${section.page}` : "", section };

        if (section.parent) (nodes.at(-1).children ??= []).push(node);
        else nodes.push(node);
    }

    return nodes;
}

// Gives the metadata of the model the names that the indexer uses.
export const pdfBibliography = (metadata) => ({
    authors: metadata.authors,
    contributors: metadata.translators,
    edition_date: metadata.publication_year ? String(metadata.publication_year) : null,
    language: metadata.language,
    publisher: metadata.publisher,
    isbn: normalizeIsbn(metadata.book_identifier),
    source_kind: "pdf",
});

const flatten = (nodes) => nodes.flatMap((node) => [node, ...flatten(node.children ?? [])]);

export function pdfFiles({ metadata, markdown, sections, images, report }, fileName) {
    const tree = sectionTree(sections);
    const toc = annotateToc(tree);
    const paths = flatten(toc).map((node) => node.path);
    const contents = new Map(flatten(tree).map((node, index) => [paths[index], node.section.markdown]));
    const files = bookFiles({
        toc,
        contents,
        images,
        title: metadata.title,
        source: fileName,
        report,
        bibliography: pdfBibliography(metadata),
    });

    // The whole book in one file is easier to read again.
    return files.set("book.md", markdown.replaceAll("](images/", "](markdown/images/"));
}
