// Opens an EPUB file: its documents, its metadata and its table of contents.

import { posix } from "node:path";
import { XMLParser } from "fast-xml-parser";
import { unzipSync } from "fflate";

import { formatAuthorName } from "../../author-name.js";
import { findIsbn } from "../../isbn.js";
import { ConversionError } from "../lib/errors.js";

const EXTERNAL_HREF = /^(?:[a-z][a-z0-9+.-]*:|\/)/iu;

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    textNodeName: "#text",
    trimValues: true,
});
const decoder = new TextDecoder("utf-8");

const asArray = (value) => [value ?? []].flat();
const unique = (values) => [...new Set(values)];
const normalize = (value) =>
    String(value ?? "")
        .replace(/\s+/gu, " ")
        .trim();

function textOf(node) {
    if (node === undefined || node === null) return "";
    if (typeof node !== "object") return String(node);
    if (Array.isArray(node)) return node.map(textOf).join(" ");
    if (node["#text"] !== undefined) return normalize(textOf(node["#text"]));

    return Object.entries(node)
        .filter(([key]) => !key.startsWith("@_"))
        .map(([, value]) => textOf(value))
        .join(" ");
}

export function resolveHref(base, href) {
    if (!href || EXTERNAL_HREF.test(href)) return href;

    return posix.normalize(posix.join(base, href));
}

const withChildren = (entry, children) => (children.length > 0 ? { ...entry, children } : entry);

const parseList = (list) =>
    asArray(list).flatMap(({ li }) =>
        asArray(li).map((item) => {
            const link = asArray(item.a)[0] ?? asArray(item.span)[0] ?? {};

            return withChildren({ title: normalize(textOf(link)), href: link["@_href"] ?? "" }, parseList(item.ol));
        }),
    );

const parseNavPoints = (points) =>
    asArray(points).map((point) =>
        withChildren(
            { title: normalize(textOf(point.navLabel?.text)), href: point.content?.["@_src"] ?? "" },
            parseNavPoints(point.navPoint),
        ),
    );

// EPUB 3 has a "nav" document. EPUB 2 has an NCX document.
function parseToc(xml) {
    const { html, ncx } = parser.parse(xml);

    if (ncx) return parseNavPoints(ncx.navMap?.navPoint);

    const navs = asArray(html?.body?.nav ?? html?.body?.section?.nav);
    const nav = navs.find((item) => item["@_epub:type"] === "toc" || item["@_role"] === "doc-toc") ?? navs[0];

    return parseList(nav?.ol);
}

const resolveHrefs = (nodes, base) =>
    nodes.map((node) =>
        withChildren(
            { title: node.title, href: resolveHref(base, node.href) },
            resolveHrefs(node.children ?? [], base),
        ),
    );

function readMetadata(metadata = {}) {
    const values = (key) =>
        asArray(metadata[key])
            .map((value) => normalize(textOf(value)))
            .filter(Boolean);

    return {
        title: values("dc:title")[0] ?? "",
        authors: unique(values("dc:creator").map(formatAuthorName)),
        contributors: unique(values("dc:contributor")),
        publisher: values("dc:publisher")[0] ?? "",
        language: values("dc:language")[0] ?? "",
        edition_date: values("dc:date")[0] ?? "",
        isbn: findIsbn(values("dc:identifier")),
    };
}

const hasProperty = (item, name) => (item["@_properties"] ?? "").split(/\s+/u).includes(name);

function unzip(bytes) {
    try {
        return unzipSync(new Uint8Array(bytes));
    } catch (error) {
        throw new ConversionError(`This file is not an EPUB file: ${error.message}`, { cause: error });
    }
}

// Every href is relative to the directory of the package document.
export function openEpub(bytes) {
    const entries = unzip(bytes);
    const readEntry = (path) => {
        if (!entries[path]) throw new ConversionError(`The EPUB file has no ${path}`);

        return decoder.decode(entries[path]);
    };
    const { container } = parser.parse(readEntry("META-INF/container.xml"));
    const opfPath = asArray(container?.rootfiles?.rootfile)[0]?.["@_full-path"];

    if (!opfPath) throw new ConversionError("The EPUB file has no package document");

    const book = parser.parse(readEntry(opfPath)).package;
    const directory = posix.dirname(opfPath);
    const pathOf = (href) => posix.join(directory, decodeURIComponent(href));

    const items = asArray(book.manifest?.item);
    const itemById = new Map(items.map((item) => [item["@_id"], item]));
    const documents = asArray(book.spine?.itemref)
        .map((reference) => itemById.get(reference["@_idref"]))
        .filter((item) => item?.["@_media-type"] === "application/xhtml+xml" && !hasProperty(item, "nav"))
        .map((item) => ({ href: item["@_href"], html: readEntry(pathOf(item["@_href"])) }));

    const tocItem =
        items.find((item) => hasProperty(item, "nav")) ??
        items.find((item) => item["@_media-type"] === "application/x-dtbncx+xml") ??
        itemById.get(book.spine?.["@_toc"]);

    if (!tocItem) throw new ConversionError("The EPUB file has no table of contents");

    const tocHref = tocItem["@_href"];

    return {
        metadata: readMetadata(book.metadata),
        toc: resolveHrefs(parseToc(readEntry(pathOf(tocHref))), posix.dirname(tocHref)),
        documents,
        stylesheets: Object.keys(entries)
            .filter((path) => /\.css$/iu.test(path))
            .map(readEntry),
        readBytes: (href) => entries[pathOf(href)],
    };
}
