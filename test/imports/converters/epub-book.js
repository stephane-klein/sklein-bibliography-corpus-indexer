// Builds small EPUB files for the tests, and converts them.

import { strToU8, zipSync } from "fflate";

import { convertEpub } from "../../../src/lib/server/imports/converters/epub/convert.js";
import { epubFiles } from "../../../src/lib/server/imports/converters/epub/files.js";

const tocList = (nodes) =>
    `<ol>${nodes
        .map(([title, href, children]) => `<li><a href="${href}">${title}</a>${children ? tocList(children) : ""}</li>`)
        .join("")}</ol>`;

const METADATA = "<dc:title>Un livre</dc:title><dc:creator>A. Nonyme</dc:creator><dc:language>fr</dc:language>";

// chapters is an object: file name -> HTML of the body. toc is a list of [title, href, children].
export function createEpub(chapters, toc, { css = "", files = {}, metadata = METADATA } = {}) {
    const names = Object.keys(chapters);
    const xhtml = (body) => `<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body>${body}</body></html>`;
    const entries = {
        "META-INF/container.xml": '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
        "OPS/book.opf": `<package><metadata>${metadata}</metadata>
            <manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>
            ${names.map((name) => `<item id="${name}" href="${name}" media-type="application/xhtml+xml"/>`).join("")}</manifest>
            <spine>${names.map((name) => `<itemref idref="${name}"/>`).join("")}</spine></package>`,
        "OPS/nav.xhtml": `<html><body><nav epub:type="toc">${tocList(toc)}</nav></body></html>`,
        "OPS/style.css": css,
    };

    for (const name of names) entries[`OPS/${name}`] = xhtml(chapters[name]);

    return zipSync({
        ...Object.fromEntries(Object.entries(entries).map(([path, text]) => [path, strToU8(text)])),
        ...files,
    });
}

export async function convert(chapters, toc, options = {}) {
    const book = await convertEpub(createEpub(chapters, toc, options), { fileName: "livre.epub", ...options });
    const files = epubFiles(book, "livre.epub");
    const markdown = [...files].filter(([path]) => path.endsWith(".md"));

    return {
        report: book.report,
        files,
        paths: markdown.map(([path]) => path),
        texts: markdown.map(([, text]) => text),
    };
}
