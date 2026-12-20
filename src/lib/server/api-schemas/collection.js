import { array, boolean, check, maxLength, minLength, object, optional, picklist, pipe, string } from "valibot";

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
const visibility = picklist(["private", "shared", "public"]);
const sharedEmail = pipe(
    string(),
    minLength(1),
    maxLength(320),
    check((value) => value.includes("@"), "must be an email address"),
);
// An item is a node slug or a node nanoid; the sync endpoint resolves it.
const itemReference = pipe(string(), minLength(1), maxLength(500));

const collectionUpsertObject = object({
    owner_email: email,
    slug,
    nanoid: optional(nanoid),
    title,
    draft: optional(boolean(), true),
    visibility: optional(visibility, "private"),
    shared_with: optional(array(sharedEmail), []),
    body_html: optional(string(), ""),
    body_js: optional(string(), ""),
    items: optional(array(itemReference), []),
});

export const collectionUpsertSchema = pipe(
    collectionUpsertObject,
    check((value) => new Set(value.items).size === value.items.length, "items must not contain duplicates"),
    check((value) => {
        const emails = value.shared_with.map((entry) => entry.trim().toLowerCase());

        return new Set(emails).size === emails.length;
    }, "shared_with must not contain duplicates"),
    check((value) => {
        const owner = value.owner_email.trim().toLowerCase();

        return !value.shared_with.some((entry) => entry.trim().toLowerCase() === owner);
    }, "shared_with must not contain the owner email"),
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
