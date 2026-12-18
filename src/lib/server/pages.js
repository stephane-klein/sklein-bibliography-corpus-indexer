import { GetObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import * as yaml from "js-yaml";
import * as v from "valibot";
import { m } from "#lib/paraglide/messages.js";
import { pagesCacheLoads, pagesCacheRefreshes } from "#lib/server/metrics.js";
import { logger } from "#lib/server/logger.js";
import { renderMarkdown } from "#lib/server/markdown.js";
import { recordCall as recordS3Call } from "#lib/server/s3-metrics.js";
import { splitSlides } from "#lib/server/split-slides.js";
import { getS3Client, getStorageConfig } from "#lib/server/storage.js";
import { isInternalPath } from "#lib/shared/return-path.js";
import { baseLocale, locales } from "#lib/paraglide/runtime.js";

// A flat key is `<lang>/<slug>.md`. The frontmatter `type` says whether the
// document is a page or a standalone slideshow. An attached slideshow lives at
// `<lang>/<slug>/slides.md`; the folder names the page it belongs to. The slug
// stays one path segment so that a page URL is always `/<slug>/` and never
// overlaps a nested application route.
const FLAT_KEY_PATTERN = /^([a-z]{2})\/([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/u;
const ATTACHED_SLIDESHOW_KEY_PATTERN = /^([a-z]{2})\/([a-z0-9]+(?:-[a-z0-9]+)*)\/slides\.md$/u;
const PAGE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const IMAGE_FILE_PATTERN = /^[a-z0-9][a-z0-9_-]*\.(?:png|jpe?g|webp|gif|avif)$/u;
const ASSET_KEY_PATTERN =
    /^([a-z]{2})\/([a-z0-9]+(?:-[a-z0-9]+)*)\/([a-z0-9][a-z0-9_-]*\.(?:png|jpe?g|webp|gif|avif))$/u;
const IMAGE_CONTENT_TYPES = new Map([
    ["gif", "image/gif"],
    ["jpg", "image/jpeg"],
    ["jpeg", "image/jpeg"],
    ["avif", "image/avif"],
    ["png", "image/png"],
    ["webp", "image/webp"],
]);
const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u;
const FOOTER_MANIFEST_KEY = "_footer.yaml";
const FOOTER_BUILT_IN_KEYS = ["stats", "mcp", "opds", "api-reference"];
const FOOTER_PAGE_PREFIX = "page:";

// The content changes at deployment time. The cache is refreshed explicitly
// after an upload; this lifetime only bounds the damage when that refresh is
// missed.
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

let cache = null;
let loadPromise = null;

// A day is a calendar day, not a timestamp. The check rejects a well-formed
// value such as 2026-02-31, which Date.parse would silently roll over.
const calendarDay = v.pipe(
    v.string(),
    v.regex(/^\d{4}-\d{2}-\d{2}$/u),
    v.check((value) => {
        const date = new Date(`${value}T00:00:00Z`);

        return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
    }, "Invalid calendar day"),
);

const internalPath = v.pipe(v.string(), v.trim(), v.check(isInternalPath, "Invalid internal path"));

const PageFrontmatterSchema = v.object({
    type: v.optional(v.literal("page"), "page"),
    title: v.pipe(v.string(), v.trim(), v.minLength(1)),
    lang: v.picklist(locales),
    visibility: v.picklist(["public", "authenticated"]),
    slides: v.optional(v.pipe(v.string(), v.regex(PAGE_SLUG_PATTERN))),
    author: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80))),
    published_at: v.optional(calendarDay),
    reading_minutes: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
    toc: v.optional(v.boolean()),
});

const FooterManifestSchema = v.object({
    items: v.array(v.pipe(v.string(), v.trim(), v.minLength(1))),
});

const SlideshowFrontmatterSchema = v.object({
    type: v.literal("slide"),
    slug: v.pipe(v.string(), v.regex(PAGE_SLUG_PATTERN)),
    title: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(120)),
    lang: v.picklist(locales),
    page: v.optional(v.pipe(v.string(), v.regex(PAGE_SLUG_PATTERN))),
    visibility: v.optional(v.picklist(["public", "authenticated"]), "public"),
    return_url: v.optional(internalPath),
});

export function isPageSlug(slug) {
    return typeof slug === "string" && PAGE_SLUG_PATTERN.test(slug);
}

export function pageKey(lang, slug) {
    return `${lang}/${slug}.md`;
}

export function parsePageKey(key) {
    const match = FLAT_KEY_PATTERN.exec(typeof key === "string" ? key : "");

    return match ? { lang: match[1], slug: match[2] } : null;
}

export function parseContentKey(key) {
    const value = typeof key === "string" ? key : "";
    const attached = ATTACHED_SLIDESHOW_KEY_PATTERN.exec(value);

    if (attached) {
        return { kind: "attached-slideshow", lang: attached[1], slug: attached[2] };
    }

    const flat = FLAT_KEY_PATTERN.exec(value);

    if (flat) {
        return { kind: "flat", lang: flat[1], slug: flat[2] };
    }

    return null;
}

export function parseAssetKey(key) {
    const match = ASSET_KEY_PATTERN.exec(typeof key === "string" ? key : "");

    if (!match || !locales.includes(match[1])) {
        return null;
    }

    const fileName = match[3];
    const extension = fileName.slice(fileName.lastIndexOf(".") + 1);

    return {
        key,
        lang: match[1],
        slug: match[2],
        fileName,
        contentType: IMAGE_CONTENT_TYPES.get(extension),
    };
}

// An image path in Markdown is one file name, optionally prefixed by "./". The
// document key names the folder: `fr/about.md` and `fr/about/slides.md` both
// use `fr/about/`. External URLs and data URLs do not match the file pattern.
function assetFileName(source) {
    const value = typeof source === "string" ? source.replace(/^\.\//u, "") : "";

    return IMAGE_FILE_PATTERN.test(value) ? value : null;
}

export function resolveContentImage(documentKey, source) {
    const parsedKey = parseContentKey(documentKey);
    const fileName = assetFileName(source);

    if (!parsedKey || !fileName) {
        return null;
    }

    const key = `${parsedKey.lang}/${parsedKey.slug}/${fileName}`;

    return { key, url: `/media/${key}` };
}

function imageResolver(documentKey, references) {
    return (source) => {
        const image = resolveContentImage(documentKey, source);

        if (!image) {
            return null;
        }

        references.add(image.key);
        return image.url;
    };
}

export function canReadContentAsset(asset, isAuthenticated = false) {
    return asset?.visibility === "public" || Boolean(isAuthenticated);
}

function parseFrontmatter(source) {
    const match = FRONTMATTER_PATTERN.exec(typeof source === "string" ? source : "");

    if (!match) {
        return null;
    }

    try {
        return { frontmatter: yaml.load(match[1]), body: match[2] };
    } catch {
        return null;
    }
}

function parsePageDocument(key, parsedKey, parsed) {
    const result = v.safeParse(PageFrontmatterSchema, parsed.frontmatter);

    if (!result.success || result.output.lang !== parsedKey.lang) {
        return null;
    }

    return {
        key,
        slug: parsedKey.slug,
        lang: result.output.lang,
        title: result.output.title,
        visibility: result.output.visibility,
        slides: result.output.slides ?? null,
        author: result.output.author ?? null,
        publishedAt: result.output.published_at ?? null,
        readingMinutes: result.output.reading_minutes ?? null,
        toc: result.output.toc ?? true,
        body: parsed.body,
    };
}

function parseSlideshowDocument(key, parsedKey, parsed) {
    const result = v.safeParse(SlideshowFrontmatterSchema, parsed.frontmatter);

    if (!result.success || result.output.lang !== parsedKey.lang || parsed.body.trim().length === 0) {
        return null;
    }

    const attachedPage = parsedKey.kind === "attached-slideshow" ? parsedKey.slug : null;

    if (attachedPage && result.output.page && result.output.page !== attachedPage) {
        return null;
    }

    return {
        key,
        slug: result.output.slug,
        lang: result.output.lang,
        title: result.output.title,
        page: attachedPage ?? result.output.page ?? null,
        visibility: result.output.visibility,
        returnUrl: result.output.return_url ?? null,
        body: parsed.body,
    };
}

export function parsePageSource(key, source) {
    const parsedKey = parsePageKey(key);

    if (!parsedKey) {
        return null;
    }

    const parsed = parseFrontmatter(source);

    return parsed ? parsePageDocument(key, parsedKey, parsed) : null;
}

export function parseSlideshowSource(key, source) {
    const parsedKey = parseContentKey(key);

    if (!parsedKey) {
        return null;
    }

    const parsed = parseFrontmatter(source);

    return parsed ? parseSlideshowDocument(key, parsedKey, parsed) : null;
}

// The frontmatter `type` decides whether a flat document is a page or a
// slideshow. An attached `<lang>/<slug>/slides.md` key is always a slideshow and
// must say `type: slide`.
export function parseContentSource(key, source) {
    const parsedKey = parseContentKey(key);

    if (!parsedKey) {
        return null;
    }

    const parsed = parseFrontmatter(source);

    if (!parsed) {
        return null;
    }

    const type = parsed.frontmatter?.type ?? "page";

    if (parsedKey.kind === "attached-slideshow") {
        if (type !== "slide") {
            return null;
        }

        const value = parseSlideshowDocument(key, parsedKey, parsed);
        return value ? { kind: "slideshow", value } : null;
    }

    if (type === "slide") {
        const value = parseSlideshowDocument(key, parsedKey, parsed);
        return value ? { kind: "slideshow", value } : null;
    }

    if (type !== "page") {
        return null;
    }

    const value = parsePageDocument(key, parsedKey, parsed);
    return value ? { kind: "page", value } : null;
}

export function parseFooterManifest(source) {
    let parsed;

    try {
        parsed = yaml.load(source);
    } catch {
        return null;
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return null;
    }

    const result = v.safeParse(FooterManifestSchema, parsed);

    return result.success ? { items: result.output.items } : null;
}

// The footer keeps one entry per slug. When both languages provide the slug,
// the current locale wins; otherwise the other language provides the label.
function selectPagesBySlug(pages, locale) {
    const bySlug = new Map();

    for (const page of pages) {
        const current = bySlug.get(page.slug);

        if (!current || (current.lang !== locale && page.lang === locale)) {
            bySlug.set(page.slug, page);
        }
    }

    return bySlug;
}

const FOOTER_BUILT_INS = new Map([
    ["stats", { href: "/stats", label: (labels) => labels.stats, authenticatedOnly: true }],
    ["mcp", { href: "/mcp", label: (labels) => labels.mcp }],
    ["opds", { href: "/opds", label: (labels) => labels.opds }],
    ["api-reference", { href: "/api/reference", label: (labels) => labels.apiReference }],
]);

function footerPageEntry(page) {
    return { key: `page:${page.slug}`, href: `/${page.slug}/`, label: page.title };
}

export function buildFooterNav({
    pages,
    footerItems = null,
    locale = baseLocale,
    isAuthenticated = false,
    labels,
    warn = (info, message) => logger.warn(info, message),
}) {
    const bySlug = selectPagesBySlug(pages, locale);
    const sortedPages = [...bySlug.values()].sort((left, right) => left.title.localeCompare(right.title, locale));
    const items = footerItems ?? [...sortedPages.map((page) => `page:${page.slug}`), ...FOOTER_BUILT_IN_KEYS];
    const seen = new Set();

    return items.reduce((entries, item) => {
        if (seen.has(item)) {
            warn({ item }, "Duplicate footer manifest entry; skipped");
            return entries;
        }

        seen.add(item);

        if (item.startsWith(FOOTER_PAGE_PREFIX)) {
            const slug = item.slice(FOOTER_PAGE_PREFIX.length);
            const page = isPageSlug(slug) ? bySlug.get(slug) : null;

            if (!page) {
                warn({ item }, "Footer manifest entry does not match a page; skipped");
                return entries;
            }

            return [...entries, footerPageEntry(page)];
        }

        const builtIn = FOOTER_BUILT_INS.get(item);

        if (!builtIn) {
            warn({ item }, "Unknown footer manifest entry; skipped");
            return entries;
        }

        if (builtIn.authenticatedOnly && !isAuthenticated) {
            return entries;
        }

        return [...entries, { key: item, href: builtIn.href, label: builtIn.label(labels) }];
    }, []);
}

function buildAssetIndex(pages, slideshows) {
    const references = [...pages, ...slideshows].flatMap((document) =>
        (document.assetKeys ?? []).map((key) => ({ key, visibility: document.visibility })),
    );

    return references.reduce((assets, reference) => {
        const parsed = parseAssetKey(reference.key);

        if (!parsed) {
            return assets;
        }

        const current = assets.get(reference.key);
        const visibility =
            current?.visibility === "public" || reference.visibility === "public" ? "public" : reference.visibility;

        assets.set(reference.key, { key: reference.key, contentType: parsed.contentType, visibility });
        return assets;
    }, new Map());
}

export function buildPagesCache(pages, slideshows = [], footerItems = null, loadedAt = Date.now()) {
    return {
        pages,
        slideshows,
        footerItems,
        assets: buildAssetIndex(pages, slideshows),
        byKey: new Map(pages.map((page) => [page.key, page])),
        slideshowByKey: new Map(slideshows.map((slideshow) => [`${slideshow.lang}/${slideshow.slug}`, slideshow])),
        loadedAt,
    };
}

export function isPagesCacheFresh(cacheEntry, now = Date.now()) {
    return Boolean(cacheEntry) && now - cacheEntry.loadedAt < CACHE_TTL_MS;
}

export function findPageInCache(cacheEntry, slug, locale = baseLocale) {
    if (!isPageSlug(slug)) {
        return null;
    }

    const currentLocale = locales.includes(locale) ? locale : baseLocale;
    const candidates = [currentLocale, ...locales.filter((item) => item !== currentLocale)];

    for (const lang of candidates) {
        const page = cacheEntry.byKey.get(pageKey(lang, slug));

        if (page) {
            return page;
        }
    }

    return null;
}

export function findSlideshowInCache(cacheEntry, slug, locale = baseLocale) {
    if (!isPageSlug(slug)) {
        return null;
    }

    const currentLocale = locales.includes(locale) ? locale : baseLocale;
    const candidates = [currentLocale, ...locales.filter((item) => item !== currentLocale)];

    for (const lang of candidates) {
        const slideshow = cacheEntry.slideshowByKey.get(`${lang}/${slug}`);

        if (slideshow) {
            return slideshow;
        }
    }

    return null;
}

export function findAssetInCache(cacheEntry, assetKey) {
    if (!parseAssetKey(assetKey)) {
        return null;
    }

    return cacheEntry?.assets?.get(assetKey) ?? null;
}

export function getPagesCacheAgeSeconds() {
    return cache ? (Date.now() - cache.loadedAt) / 1000 : null;
}

export async function listPages() {
    return (await getContent()).pages;
}

export async function listSlideshows() {
    return (await getContent()).slideshows;
}

export async function findPage(slug, locale = baseLocale) {
    return findPageInCache(await getContent(), slug, locale);
}

export async function findSlideshow(slug, locale = baseLocale) {
    return findSlideshowInCache(await getContent(), slug, locale);
}

export async function findContentAsset(assetKey) {
    if (!parseAssetKey(assetKey)) {
        return null;
    }

    return findAssetInCache(await getContent(), assetKey);
}

export async function listFooterNav(locale = baseLocale, { isAuthenticated = false } = {}) {
    const content = await getContent();

    return buildFooterNav({
        pages: content.pages,
        footerItems: content.footerItems,
        locale,
        isAuthenticated,
        labels: {
            stats: m.footer_stats(),
            mcp: m.footer_mcp(),
            opds: m.footer_opds(),
            apiReference: m.footer_api(),
        },
    });
}

export async function refreshPagesCache() {
    try {
        const entry = await loadContentOnce();
        pagesCacheRefreshes.inc({ result: "success" });
        return entry;
    } catch (error) {
        pagesCacheRefreshes.inc({ result: "error" });
        throw error;
    }
}

async function getContent() {
    if (isPagesCacheFresh(cache)) {
        return cache;
    }

    try {
        return await loadContentOnce();
    } catch (error) {
        if (cache) {
            logger.warn({ err: error }, "Could not refresh instance content; serving the cached list");
            return cache;
        }

        throw error;
    }
}

function loadContentOnce() {
    if (!loadPromise) {
        loadPromise = loadContentFromStorage()
            .then(({ pages, slideshows, footerItems }) => {
                cache = buildPagesCache(pages, slideshows, footerItems);
                pagesCacheLoads.inc({ result: "success" });
                return cache;
            })
            .catch((error) => {
                pagesCacheLoads.inc({ result: "error" });
                throw error;
            })
            .finally(() => {
                loadPromise = null;
            });
    }

    return loadPromise;
}

async function loadContentFromStorage() {
    const bucket = getStorageConfig()?.pagesBucket;

    if (!bucket) {
        return { pages: [], slideshows: [], footerItems: null };
    }

    const keys = await listKeys(bucket);
    const [footerItems, items] = await Promise.all([
        loadFooterItems(bucket, keys),
        Promise.all(
            keys.map(async (key) => {
                if (!parseContentKey(key)) {
                    return null;
                }

                let source;

                try {
                    source = await readObject(bucket, key);
                } catch (error) {
                    if (isNotFound(error)) {
                        return null;
                    }

                    throw error;
                }

                const content = parseContentSource(key, source);

                if (!content) {
                    logger.warn({ key }, "Invalid instance content skipped");
                    return null;
                }

                if (content.kind === "page") {
                    const references = new Set();

                    return {
                        kind: "page",
                        value: {
                            ...content.value,
                            html: renderMarkdown(content.value.body, {
                                resolveImage: imageResolver(content.value.key, references),
                            }),
                            assetKeys: [...references],
                        },
                    };
                }

                const references = new Set();
                const resolveImage = imageResolver(content.value.key, references);

                return {
                    kind: "slideshow",
                    value: {
                        ...content.value,
                        slides: splitSlides(content.value.body).map((source) => ({
                            html: renderMarkdown(source, { anchors: false, resolveImage, slideImages: true }),
                        })),
                        assetKeys: [...references],
                    },
                };
            }),
        ).then((loadedItems) => loadedItems.filter(Boolean)),
    ]);

    return {
        pages: items.filter((item) => item.kind === "page").map((item) => item.value),
        slideshows: items.filter((item) => item.kind === "slideshow").map((item) => item.value),
        footerItems,
    };
}

async function loadFooterItems(bucket, keys) {
    if (!keys.includes(FOOTER_MANIFEST_KEY)) {
        return null;
    }

    let source;

    try {
        source = await readObject(bucket, FOOTER_MANIFEST_KEY);
    } catch (error) {
        if (isNotFound(error)) {
            return null;
        }

        throw error;
    }

    const manifest = parseFooterManifest(source);

    if (!manifest) {
        logger.error({ key: FOOTER_MANIFEST_KEY }, "Invalid footer manifest ignored; using the default footer order");
        return null;
    }

    return manifest.items;
}

async function listKeys(bucket, token = undefined) {
    const response = await sendS3(
        new ListObjectsV2Command({
            Bucket: bucket,
            ContinuationToken: token,
        }),
    );
    const keys = (response.Contents ?? []).map((object) => object.Key).filter(Boolean);

    if (!response.IsTruncated || !response.NextContinuationToken) {
        return keys;
    }

    return [...keys, ...(await listKeys(bucket, response.NextContinuationToken))];
}

async function readObject(bucket, key) {
    const object = await sendS3(
        new GetObjectCommand({
            Bucket: bucket,
            Key: key,
        }),
    );

    return object.Body ? object.Body.transformToString("utf-8") : "";
}

async function sendS3(command) {
    const startedAt = performance.now();

    try {
        return await getS3Client().send(command);
    } finally {
        recordS3Call(performance.now() - startedAt);
    }
}

function isNotFound(error) {
    if (error?.name === "NoSuchBucket") {
        return false;
    }

    return error?.name === "NoSuchKey" || error?.name === "NotFound" || error?.$metadata?.httpStatusCode === 404;
}
