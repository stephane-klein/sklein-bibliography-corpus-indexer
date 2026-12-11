import { GetObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import * as yaml from "js-yaml";
import * as v from "valibot";
import { pagesCacheLoads, pagesCacheRefreshes } from "#lib/server/metrics.js";
import { logger } from "#lib/server/logger.js";
import { renderMarkdown } from "#lib/server/markdown.js";
import { recordCall as recordS3Call } from "#lib/server/s3-metrics.js";
import { getS3Client, getStorageConfig } from "#lib/server/storage.js";
import { baseLocale, locales } from "#lib/paraglide/runtime.js";

// A page key is `<lang>/<slug>.md`. The slug stays one path segment so that a
// page URL is always `/<slug>/` and never overlaps a nested application route.
const PAGE_KEY_PATTERN = /^([a-z]{2})\/([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/u;
const PAGE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u;

// The pages change at deployment time. The cache is refreshed explicitly after
// an upload; this lifetime only bounds the damage when that refresh is missed.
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

const PageFrontmatterSchema = v.object({
    title: v.pipe(v.string(), v.trim(), v.minLength(1)),
    lang: v.picklist(locales),
    visibility: v.picklist(["public", "authenticated"]),
    footer: v.optional(v.boolean(), false),
    order: v.optional(v.pipe(v.number(), v.integer()), 0),
    author: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80))),
    published_at: v.optional(calendarDay),
    reading_minutes: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
});

export function isPageSlug(slug) {
    return typeof slug === "string" && PAGE_SLUG_PATTERN.test(slug);
}

export function pageKey(lang, slug) {
    return `${lang}/${slug}.md`;
}

export function parsePageKey(key) {
    const match = PAGE_KEY_PATTERN.exec(typeof key === "string" ? key : "");

    return match ? { lang: match[1], slug: match[2] } : null;
}

export function parsePageSource(key, source) {
    const parsedKey = parsePageKey(key);

    if (!parsedKey) {
        return null;
    }

    const match = FRONTMATTER_PATTERN.exec(typeof source === "string" ? source : "");

    if (!match) {
        return null;
    }

    let frontmatter;

    try {
        frontmatter = yaml.load(match[1]);
    } catch {
        return null;
    }

    const result = v.safeParse(PageFrontmatterSchema, frontmatter);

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
        body: match[2],
    };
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

export function buildPagesCache(pages, loadedAt = Date.now()) {
    return {
        pages,
        byKey: new Map(pages.map((page) => [page.key, page])),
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

export function getPagesCacheAgeSeconds() {
    return cache ? (Date.now() - cache.loadedAt) / 1000 : null;
}

export async function listPages() {
    return (await getPages()).pages;
}

export async function findPage(slug, locale = baseLocale) {
    return findPageInCache(await getPages(), slug, locale);
}

export async function listFooterPages(locale = baseLocale) {
    return selectFooterPages((await getPages()).pages, locale).map(({ slug, title, lang, order }) => ({
        slug,
        title,
        lang,
        order,
    }));
}

export async function refreshPagesCache() {
    try {
        const entry = await loadPagesOnce();
        pagesCacheRefreshes.inc({ result: "success" });
        return entry;
    } catch (error) {
        pagesCacheRefreshes.inc({ result: "error" });
        throw error;
    }
}

async function getPages() {
    if (isPagesCacheFresh(cache)) {
        return cache;
    }

    try {
        return await loadPagesOnce();
    } catch (error) {
        if (cache) {
            logger.warn({ err: error }, "Could not refresh instance pages; serving the cached list");
            return cache;
        }

        throw error;
    }
}

function loadPagesOnce() {
    if (!loadPromise) {
        loadPromise = loadPagesFromStorage()
            .then((pages) => {
                cache = buildPagesCache(pages);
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

async function loadPagesFromStorage() {
    const bucket = getStorageConfig()?.pagesBucket;

    if (!bucket) {
        return [];
    }

    const keys = await listKeys(bucket);
    const pages = await Promise.all(
        keys.map(async (key) => {
            if (!parsePageKey(key)) {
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

            const page = parsePageSource(key, source);

            if (!page) {
                logger.warn({ key }, "Invalid instance page skipped");
                return null;
            }

            return { ...page, html: renderMarkdown(page.body) };
        }),
    );

    return pages.filter(Boolean);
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
