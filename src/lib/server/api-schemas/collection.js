import { array, boolean, check, maxLength, minLength, object, optional, pipe, string } from "valibot";

const nanoid = pipe(
    string(),
    check((value) => /^[0-9a-z]{10}$/.test(value), "must be a 10-character nanoid"),
);

const slug = pipe(
    string(),
    minLength(1),
    maxLength(80),
    check((value) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value), "must be lowercase letters, digits and hyphens"),
);

const email = pipe(
    string(),
    minLength(1),
    check((value) => value.includes("@"), "must be an email address"),
);

const title = pipe(string(), minLength(1), maxLength(200));
// An item is a node slug or a node nanoid; the sync endpoint resolves it.
const itemReference = pipe(string(), minLength(1), maxLength(500));

const collectionUpsertObject = object({
    owner_email: email,
    slug,
    nanoid: optional(nanoid),
    title,
    draft: optional(boolean(), true),
    public: optional(boolean(), false),
    body_html: optional(string(), ""),
    body_js: optional(string(), ""),
    items: optional(array(itemReference), []),
});

export const collectionUpsertSchema = pipe(
    collectionUpsertObject,
    check((value) => new Set(value.items).size === value.items.length, "items must not contain duplicates"),
);

// A nanoid is global, so it identifies the collection alone. A slug is unique
// per owner, so it needs the owner email to stay unambiguous.
const collectionDeleteObject = object({
    owner_email: optional(email),
    slug: optional(slug),
    nanoid: optional(nanoid),
});

export const collectionDeleteSchema = pipe(
    collectionDeleteObject,
    check(
        (value) => (typeof value.slug === "string") !== (typeof value.nanoid === "string"),
        "must have exactly one of slug or nanoid",
    ),
    check(
        (value) => typeof value.slug !== "string" || typeof value.owner_email === "string",
        "owner_email is required with slug",
    ),
);

export const collectionSyncSchema = object({
    upsert: optional(array(collectionUpsertSchema), []),
    delete: optional(array(collectionDeleteSchema), []),
    dry_run: optional(boolean(), false),
});
