import { GetObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import * as yaml from "js-yaml";
import * as v from "valibot";
import { pagesCacheLoads, pagesCacheRefreshes } from "#lib/server/metrics.js";
import { logger } from "#lib/server/logger.js";
import { renderMarkdown } from "#lib/server/markdown.js";
import { recordCall as recordS3Call } from "#lib/server/s3-metrics.js";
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
const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u;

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
    footer: v.optional(v.boolean(), false),
    order: v.optional(v.pipe(v.number(), v.integer()), 0),
    author: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80))),
    published_at: v.optional(calendarDay),
    reading_minutes: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
});

const SlideshowFrontmatterSchema = v.object({
    type: v.literal("slide"),
    slug: v.pipe(v.string(), v.regex(PAGE_SLUG_PATTERN)),
    title: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(120)),
    lang: v.picklist(locales),
    page: v.optional(v.pipe(v.string(), v.regex(PAGE_SLUG_PATTERN))),
    order: v.optional(v.pipe(v.number(), v.integer()), 0),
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
        footer: result.output.footer,
        order: result.output.order,
        author: result.output.author ?? null,
        publishedAt: result.output.published_at ?? null,
        readingMinutes: result.output.reading_minutes ?? null,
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
        order: result.output.order,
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

// The footer keeps one entry per slug. When both languages provide the slug,
// the current locale wins; otherwise the other language provides the label.
export function selectFooterPages(pages, locale = baseLocale) {
    const bySlug = new Map();

    for (const page of pages.filter((candidate) => candidate.footer)) {
        const current = bySlug.get(page.slug);

        if (!current || (current.lang !== locale && page.lang === locale)) {
            bySlug.set(page.slug, page);
        }
    }

    return [...bySlug.values()].sort(
        (left, right) => left.order - right.order || left.title.localeCompare(right.title, locale),
    );
}

// A slideshow appears in the footer only when it names a page. When several
// slideshows target the same page, the current language wins, then the lowest
// order.
export function selectFooterSlideshows(slideshows, locale = baseLocale, { authenticated = false } = {}) {
    const visible = slideshows.filter(
        (candidate) => candidate.page !== null && (candidate.visibility === "public" || authenticated),
    );
    const sorted = [...visible].sort((left, right) => {
        const leftLocale = left.lang === locale ? 0 : 1;
        const rightLocale = right.lang === locale ? 0 : 1;

        return leftLocale - rightLocale || left.order - right.order || left.title.localeCompare(right.title, locale);
    });
    const byPage = sorted.reduce((entries, slideshow) => {
        if (!entries.has(slideshow.page)) {
            entries.set(slideshow.page, slideshow);
        }

        return entries;
    }, new Map());

    return [...byPage.values()].sort(
        (left, right) => left.order - right.order || left.title.localeCompare(right.title, locale),
    );
}

export function buildPagesCache(pages, slideshows = [], loadedAt = Date.now()) {
    return {
        pages,
        slideshows,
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

export async function listFooterPages(locale = baseLocale) {
    return selectFooterPages((await getContent()).pages, locale).map(({ slug, title, lang, order }) => ({
        slug,
        title,
        lang,
        order,
    }));
}

export async function listFooterSlideshows(locale = baseLocale, { authenticated = false } = {}) {
    return selectFooterSlideshows((await getContent()).slideshows, locale, { authenticated }).map(
        ({ slug, title, page, lang, order }) => ({ slug, title, page, lang, order }),
    );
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
            .then(({ pages, slideshows }) => {
                cache = buildPagesCache(pages, slideshows);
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
        return { pages: [], slideshows: [] };
    }

    const keys = await listKeys(bucket);
    const items = (
        await Promise.all(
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
                    return {
                        kind: "page",
                        value: { ...content.value, html: renderMarkdown(content.value.body) },
                    };
                }

                return content;
            }),
        )
    ).filter(Boolean);

    return {
        pages: items.filter((item) => item.kind === "page").map((item) => item.value),
        slideshows: items.filter((item) => item.kind === "slideshow").map((item) => item.value),
    };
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
