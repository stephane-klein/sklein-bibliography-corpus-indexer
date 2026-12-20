import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import * as yaml from "js-yaml";
import { createApiClient, resolveApiOptions } from "./api-client.js";
import { unknownCollectionBodyClasses } from "./collection-body-classes.js";
import { logger } from "./logger.js";
import { fetchNanoidMapping } from "./nanoid-mapping.js";
import { parseNanoid } from "./nanoid.js";

const SYNC_ENDPOINT = "/api/v1/admin/collections/sync";
const MAX_BODY_BYTES = 262144;
const MAX_SCRIPT_BYTES = 65536;
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const VISIBILITIES = new Set(["private", "shared", "public"]);
const DOCUMENT_LINK_PATTERN = /\/documents\/([0-9a-z]{10})(?=[/#?]|$)/g;
const STYLE_BLOCK_PATTERN = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const SCOPED_STYLE_PATTERN = /^\s*@scope\s*\(\s*\.page-body\s*\)\s*\{/;

const BODY_CONSTRUCTS = [
    { name: "img", pattern: /<img\b/i },
    { name: "style attribute", pattern: /\sstyle\s*=/i },
    { name: "iframe", pattern: /<iframe\b/i },
    { name: "form", pattern: /<form\b/i },
    { name: "script", pattern: /<script\b/i },
];

// Imports one directory of collections. The path is a collections/ root or a
// single collection directory; it does not need to live inside contents/.
export async function runImportCollections({ path, url, token, dryRun }) {
    const collections = await loadCollections(path);
    const api = createApiClient(resolveApiOptions({ url, token }));
    const mapping = await fetchNanoidMappingOrNull(api);

    collections.forEach((collection) => checkCollection(collection, mapping));

    const result = await api.put(SYNC_ENDPOINT, {
        upsert: collections.map((collection) => ({
            owner_email: collection.ownerEmail,
            slug: collection.slug,
            ...(collection.nanoid === null ? {} : { nanoid: collection.nanoid }),
            title: collection.title,
            draft: collection.draft,
            visibility: collection.visibility,
            shared_with: collection.sharedWith,
            body_html: collection.bodyHtml,
            body_js: collection.bodyJs,
            items: collection.items,
        })),
        dry_run: dryRun,
    });

    result.collections.forEach((collection) => {
        logger.info(
            {
                slug: collection.slug,
                nanoid: collection.nanoid,
                draft: collection.draft,
                visibility: collection.visibility,
                url: collection.url,
                action: collection.action,
            },
            "Collection imported",
        );
    });

    logger.info(
        {
            path,
            collections: collections.length,
            created: result.created,
            updated: result.updated,
            deleted: result.deleted,
            items_added: result.items_added,
            items_removed: result.items_removed,
            dry_run: result.dry_run,
        },
        "Collection import done",
    );
}

export async function loadCollections(path) {
    const root = resolve(process.cwd(), path);
    const directories = await collectionDirectories(root);

    return await Promise.all(directories.map((directory) => readCollection(directory)));
}

export function extractDocumentNanoids(html) {
    return [...html.matchAll(DOCUMENT_LINK_PATTERN)].map((match) => match[1]);
}

export function bodyContractWarnings(html) {
    return BODY_CONSTRUCTS.filter(({ pattern }) => pattern.test(html)).map(({ name }) => name);
}

// A body may carry its own CSS, but every block must stay inside the article.
// The rule is enforced here so an accidental `h2` selector cannot restyle the
// site chrome.
export function styleScopeError(html) {
    for (const match of html.matchAll(STYLE_BLOCK_PATTERN)) {
        if (!SCOPED_STYLE_PATTERN.test(match[1])) {
            return "body.html has a <style> block that is not wrapped in @scope (.page-body) { ... }";
        }
    }

    return null;
}

async function collectionDirectories(root) {
    const rootInfo = await stat(root).catch(() => null);

    if (!rootInfo?.isDirectory()) {
        throw new Error(`Path is not a directory: ${root}`);
    }

    if (await exists(join(root, "config.yaml"))) {
        return [root];
    }

    const entries = await readdir(root, { withFileTypes: true });
    const directories = await Promise.all(
        entries
            .filter((entry) => entry.isDirectory())
            .map(async (entry) => {
                const directory = join(root, entry.name);

                return (await exists(join(directory, "config.yaml"))) ? directory : null;
            }),
    );
    const found = directories.filter(Boolean).sort();

    if (found.length === 0) {
        throw new Error(`No collection directory with a config.yaml found in ${root}`);
    }

    return found;
}

async function readCollection(directory) {
    const label = relative(process.cwd(), directory) || ".";
    const config = await readConfig(join(directory, "config.yaml"), label);
    const title = stringField(config.title, "title", label);
    const ownerEmail = stringField(config.owner_email, "owner_email", label);
    const slug = stringField(config.slug, "slug", label) || basename(directory);
    const nanoid = parseNanoid(config.nanoid, `${label}/config.yaml`);
    const draft = booleanField(config.draft, "draft", label, true);
    const visibility = visibilityField(config.visibility, label);
    const sharedWith = emailList(config.shared_with, label);
    const items = itemList(config.items, label);
    const bodyHtml = await readBody(join(directory, "body.html"), label);
    const bodyJs = await readScript(join(directory, "script.js"), label);
    const styleError = styleScopeError(bodyHtml);

    if (styleError !== null) {
        throw new Error(`${label}: ${styleError}`);
    }

    if (title.length === 0) {
        throw new Error(`${label}: title is required`);
    }

    if (title.length > 200) {
        throw new Error(`${label}: title must not exceed 200 characters`);
    }

    if (ownerEmail.length === 0) {
        throw new Error(`${label}: owner_email is required`);
    }

    if (!ownerEmail.includes("@")) {
        throw new Error(`${label}: owner_email must be an email address`);
    }

    if (!SLUG_PATTERN.test(slug)) {
        throw new Error(`${label}: slug must be lowercase letters, digits and hyphens`);
    }

    return {
        directory,
        label,
        slug,
        title,
        ownerEmail,
        nanoid,
        draft,
        visibility,
        sharedWith,
        bodyHtml,
        bodyJs,
        items,
    };
}

async function readConfig(path, label) {
    let raw;

    try {
        raw = await readFile(path, "utf8");
    } catch (error) {
        if (error.code === "ENOENT") {
            throw new Error(`${label}: config.yaml is required`, { cause: error });
        }

        throw error;
    }

    let config;

    try {
        config = yaml.load(raw) ?? {};
    } catch (error) {
        throw new Error(`${label}: config.yaml is not valid YAML: ${error.message}`, { cause: error });
    }

    if (typeof config !== "object" || Array.isArray(config)) {
        throw new Error(`${label}: config.yaml must be a YAML object`);
    }

    return config;
}

function stringField(value, name, label) {
    if (value === undefined || value === null) {
        return "";
    }

    if (typeof value !== "string") {
        throw new Error(`${label}: ${name} must be a string`);
    }

    const trimmed = value.trim();

    if (trimmed.length === 0 && name !== "slug") {
        throw new Error(`${label}: ${name} is required`);
    }

    return trimmed;
}

function booleanField(value, name, label, fallback) {
    if (value === undefined || value === null) {
        return fallback;
    }

    if (typeof value !== "boolean") {
        throw new Error(`${label}: ${name} must be a boolean`);
    }

    return value;
}

function visibilityField(value, label) {
    if (value === undefined || value === null) {
        return "private";
    }

    if (typeof value !== "string" || !VISIBILITIES.has(value.trim())) {
        throw new Error(`${label}: visibility must be private, shared or public`);
    }

    return value.trim();
}

function emailList(value, label) {
    if (value === undefined || value === null) {
        return [];
    }

    if (!Array.isArray(value) || value.some((email) => typeof email !== "string" || !email.trim().includes("@"))) {
        throw new Error(`${label}: shared_with must be a list of email addresses`);
    }

    const emails = value.map((email) => email.trim());
    const normalized = emails.map((email) => email.toLowerCase());

    if (new Set(normalized).size !== normalized.length) {
        throw new Error(`${label}: shared_with must not contain duplicates`);
    }

    return emails;
}

function itemList(value, label) {
    if (value === undefined || value === null) {
        return [];
    }

    if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.trim().length === 0)) {
        throw new Error(`${label}: items must be a list of non-empty strings`);
    }

    const items = value.map((item) => item.trim());

    if (new Set(items).size !== items.length) {
        throw new Error(`${label}: items must not contain duplicates`);
    }

    return items;
}

async function readBody(path, label) {
    let body;

    try {
        body = await readFile(path, "utf8");
    } catch (error) {
        if (error.code === "ENOENT") {
            throw new Error(`${label}: body.html is required`, { cause: error });
        }

        throw error;
    }

    if (Buffer.byteLength(body, "utf8") > MAX_BODY_BYTES) {
        throw new Error(`${label}: body.html must not exceed ${MAX_BODY_BYTES} bytes`);
    }

    return body;
}

async function readScript(path, label) {
    let script;

    try {
        script = await readFile(path, "utf8");
    } catch (error) {
        if (error.code === "ENOENT") {
            return "";
        }

        throw error;
    }

    if (Buffer.byteLength(script, "utf8") > MAX_SCRIPT_BYTES) {
        throw new Error(`${label}: script.js must not exceed ${MAX_SCRIPT_BYTES} bytes`);
    }

    return script;
}

async function fetchNanoidMappingOrNull(api) {
    try {
        return await fetchNanoidMapping(api);
    } catch (error) {
        logger.warn({ err: error }, "Could not read the corpus nanoid table; the body link check is skipped");
        return null;
    }
}

function checkCollection(collection, mapping) {
    if (mapping !== null) {
        const known = new Set(mapping.values());

        for (const nanoid of extractDocumentNanoids(collection.bodyHtml)) {
            if (!known.has(nanoid)) {
                logger.warn(
                    { slug: collection.slug, nanoid },
                    "body.html links to a document nanoid that is not in the corpus",
                );
            }
        }
    }

    for (const construct of bodyContractWarnings(collection.bodyHtml)) {
        logger.warn(
            { slug: collection.slug, construct },
            "body.html contains a construct the CSP blocks; the body contract is semantic HTML only",
        );
    }

    const unknownClasses = unknownCollectionBodyClasses(collection.bodyHtml);

    if (unknownClasses.length > 0) {
        logger.warn(
            { slug: collection.slug, classes: unknownClasses },
            "body.html uses classes that the utility library does not contain and the style block does not define",
        );
    }
}

async function exists(path) {
    return await stat(path)
        .then(() => true)
        .catch(() => false);
}
