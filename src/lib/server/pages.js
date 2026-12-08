import { GetObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import * as yaml from "js-yaml";
import * as v from "valibot";
import { logger } from "#lib/server/logger.js";
import { getS3Client, getStorageConfig } from "#lib/server/storage.js";
import { baseLocale, locales } from "#lib/paraglide/runtime.js";

// A page key is `<lang>/<slug>.md`. The slug stays one path segment so that a
// page URL is always `/<slug>` and never overlaps a nested application route.
const PAGE_KEY_PATTERN = /^([a-z]{2})\/([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/u;
const PAGE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u;

const PageFrontmatterSchema = v.object({
    title: v.pipe(v.string(), v.trim(), v.minLength(1)),
    lang: v.picklist(locales),
    visibility: v.picklist(["public", "authenticated"]),
    footer: v.optional(v.boolean(), false),
    order: v.optional(v.pipe(v.number(), v.integer()), 0),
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

export async function listPages() {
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
                if (error?.name === "NoSuchKey") {
                    return null;
                }

                throw error;
            }

            const page = parsePageSource(key, source);

            if (!page) {
                logger.warn({ key }, "Invalid instance page skipped");
            }

            return page;
        }),
    );

    return pages.filter(Boolean);
}

export async function findPage(slug, locale = baseLocale) {
    if (!isPageSlug(slug)) {
        return null;
    }

    const bucket = getStorageConfig()?.pagesBucket;

    if (!bucket) {
        return null;
    }

    const currentLocale = locales.includes(locale) ? locale : baseLocale;
    const candidates = [currentLocale, ...locales.filter((item) => item !== currentLocale)];

    for (const lang of candidates) {
        const key = pageKey(lang, slug);
        let source;

        try {
            source = await readObject(bucket, key);
        } catch (error) {
            if (isNotFound(error)) {
                continue;
            }

            throw error;
        }

        const page = parsePageSource(key, source);

        if (page) {
            return page;
        }

        logger.warn({ key }, "Invalid instance page skipped");

        return null;
    }

    return null;
}

export async function listFooterPages(locale = baseLocale) {
    return selectFooterPages(await listPages(), locale).map(({ slug, title, lang, order }) => ({
        slug,
        title,
        lang,
        order,
    }));
}

async function listKeys(bucket, token = undefined) {
    const response = await getS3Client().send(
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
    const object = await getS3Client().send(
        new GetObjectCommand({
            Bucket: bucket,
            Key: key,
        }),
    );

    return object.Body ? object.Body.transformToString("utf-8") : "";
}

function isNotFound(error) {
    if (error?.name === "NoSuchBucket") {
        return false;
    }

    return error?.name === "NoSuchKey" || error?.name === "NotFound" || error?.$metadata?.httpStatusCode === 404;
}
