import { posix } from "node:path";
import { XMLParser } from "fast-xml-parser";
import { unzipSync } from "fflate";

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    trimValues: true,
});

const decoder = new TextDecoder("utf-8");

const asArray = (value) => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]);

// Reads the content entries of an EPUB from memory. Hrefs stay relative to the
// package directory, which is the base used by the raw TOC written by metadata.
export function readEpubContent(bytes) {
    const entries = unzipSync(new Uint8Array(bytes));
    const containerXml = entries["META-INF/container.xml"];

    if (!containerXml) {
        throw new Error("Not a valid EPUB archive: META-INF/container.xml is missing");
    }

    const container = parser.parse(decoder.decode(containerXml));
    const rootfile = asArray(container?.container?.rootfiles?.rootfile)[0];
    const opfPath = rootfile?.["@_full-path"];

    if (!opfPath) {
        throw new Error("EPUB container.xml has no rootfile");
    }

    const opfEntry = entries[opfPath];

    if (!opfEntry) {
        throw new Error(`EPUB package document not found: ${opfPath}`);
    }

    const opf = parser.parse(decoder.decode(opfEntry));
    const opfDir = posix.dirname(opfPath);
    const manifestItems = asArray(opf?.package?.manifest?.item);
    const itemById = new Map(manifestItems.map((item) => [item["@_id"], item]));
    const spineHrefs = asArray(opf?.package?.spine?.itemref)
        .map((itemref) => itemById.get(itemref["@_idref"]))
        .filter((item) => item && item["@_media-type"] === "application/xhtml+xml")
        .filter((item) => !(item["@_properties"] ?? "").split(/\s+/).includes("nav"))
        .map((item) => item["@_href"]);

    const entryPath = (href) => posix.join(opfDir, decodeURIComponent(href));
    const manifestStylesheets = manifestItems
        .filter((item) => item["@_media-type"] === "text/css")
        .map((item) => entryPath(item["@_href"]));
    const archiveStylesheets = Object.keys(entries).filter((path) => path.toLowerCase().endsWith(".css"));
    const stylesheetPaths = [...new Set([...manifestStylesheets, ...archiveStylesheets])].filter(
        (path) => entries[path] !== undefined,
    );

    return {
        kind: "epub",
        opf,
        opfDir,
        entries,
        spineHrefs,
        stylesheets: stylesheetPaths.map((path) => decoder.decode(entries[path])),
        endAnchor: null,
        readText: (href) => decoder.decode(entries[entryPath(href)]),
        readBytes: (href) => entries[entryPath(href)],
    };
}
