import { posix } from "node:path";
import { XMLParser } from "fast-xml-parser";
import { unzipSync } from "fflate";

import { importTitleSlug } from "../slug.js";

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    textNodeName: "#text",
    trimValues: true,
});

const decoder = new TextDecoder("utf-8");
const EXTERNAL_HREF = /^[a-z][a-z0-9+.-]*:/i;

const asArray = (value) => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]);

const normalize = (value) =>
    String(value ?? "")
        .replace(/\s+/g, " ")
        .trim();

const textOf = (node) => {
    if (node === undefined || node === null) return "";
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map((child) => textOf(child)).join(" ");

    if (typeof node === "object") {
        if (node["#text"] !== undefined) return normalize(textOf(node["#text"]));

        return Object.entries(node)
            .filter(([key]) => !key.startsWith("@_"))
            .map(([, value]) => textOf(value))
            .join(" ");
    }

    return "";
};

const metadataValues = (metadata, key) =>
    asArray(metadata?.[key])
        .map((value) => normalize(textOf(value)))
        .filter((value) => value.length > 0);

const metadataFirst = (metadata, key) => metadataValues(metadata, key)[0] ?? "";

const parseOrderedList = (ol) =>
    asArray(ol).flatMap((list) =>
        asArray(list.li).map((li) => {
            const link = asArray(li.a)[0] ?? asArray(li.span)[0] ?? {};
            const entry = { title: normalize(textOf(link)), href: link["@_href"] ?? "" };
            const children = parseOrderedList(li.ol);

            return children.length > 0 ? { ...entry, children } : entry;
        }),
    );

const parseNavPoints = (navPoints) =>
    asArray(navPoints).map((navPoint) => {
        const entry = {
            title: normalize(textOf(navPoint.navLabel?.text)),
            href: navPoint.content?.["@_src"] ?? "",
        };
        const children = parseNavPoints(navPoint.navPoint);

        return children.length > 0 ? { ...entry, children } : entry;
    });

const isTocNav = (nav) => nav["@_epub:type"] === "toc" || nav["@_role"] === "doc-toc";

export const parseNav = (xml) => {
    const { html } = parser.parse(xml);
    const navs = asArray(html?.body?.nav);
    const nav = navs.find((item) => isTocNav(item)) ?? navs[0];

    if (!nav) {
        throw new Error("No nav element found in the EPUB navigation document");
    }

    return parseOrderedList(nav.ol);
};

export const parseNcx = (xml) => {
    const { ncx } = parser.parse(xml);
    const navPoints = ncx?.navMap?.navPoint;

    if (!navPoints) {
        throw new Error("No navPoint element found in the EPUB NCX document");
    }

    return parseNavPoints(navPoints);
};

const findNavItem = (manifest) =>
    asArray(manifest?.item).find((item) => (item["@_properties"] ?? "").split(/\s+/).includes("nav"));

const findNcxItem = (manifest, spine) =>
    asArray(manifest?.item).find((item) => item["@_media-type"] === "application/x-dtbncx+xml") ??
    asArray(manifest?.item).find((item) => item["@_id"] === spine?.["@_toc"]);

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

export const resolveHref = (base, href) => {
    if (!href || EXTERNAL_HREF.test(href) || href.startsWith("//") || href.startsWith("/")) return href;

    return posix.normalize(posix.join(base, href));
};

const resolveTocHrefs = (nodes, base) =>
    nodes.map((node) => ({
        ...node,
        href: resolveHref(base, node.href),
        ...(node.children ? { children: resolveTocHrefs(node.children, base) } : {}),
    }));

export function extractEpubMetadata(opf) {
    const metadata = opf?.package?.metadata ?? {};

    return {
        title: metadataFirst(metadata, "dc:title"),
        authors: [...new Set(metadataValues(metadata, "dc:creator"))],
        contributors: [...new Set(metadataValues(metadata, "dc:contributor"))],
        language: metadataFirst(metadata, "dc:language"),
        edition_date: metadataFirst(metadata, "dc:date"),
        original_published_date: "",
        source_kind: "epub",
    };
}

export function extractEpubToc({ entries, opf, opfPath, metadata }) {
    const { manifest, spine } = opf?.package ?? {};
    const navItem = findNavItem(manifest);
    const item = navItem ?? findNcxItem(manifest, spine);

    if (!item) {
        throw new Error("No EPUB navigation document (nav or NCX) found");
    }

    const href = item["@_href"];

    if (typeof href !== "string" || href === "") {
        throw new Error("EPUB navigation document has no href");
    }

    const entryPath = posix.join(posix.dirname(opfPath), decodeURIComponent(href));
    const xmlEntry = entries[entryPath];

    if (!xmlEntry) {
        throw new Error(`EPUB navigation document not found: ${href}`);
    }

    const xml = decoder.decode(xmlEntry);
    const base = posix.dirname(href);
    const parsed = item === navItem ? parseNav(xml) : parseNcx(xml);

    return {
        title: metadata.title,
        toc: annotateToc(resolveTocHrefs(parsed, base)),
    };
}

export function readEpubBook(bytes) {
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
    const metadata = extractEpubMetadata(opf);
    const toc = extractEpubToc({ entries, opf, opfPath, metadata });

    return { metadata, toc };
}
