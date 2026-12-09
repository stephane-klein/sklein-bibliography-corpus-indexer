// The class contract for a collection body. A body is HTML stored in the
// database and rendered with `{@html}`; nothing scopes its class names, so a
// typo or an invented utility would fail silently. The import checks every
// class against this list and refuses an unknown one.
//
// This file is a copy of `src/lib/shared/collection-body-classes.js` in the
// application repository. The package is published alone, so it cannot import
// the application copy. Keep the two identical: `test/collection-body-classes
// -parity.test.js` compares them and fails when they drift.
//
// Two layers:
// - the structure classes carry the look; their CSS lives in PageBody.svelte;
// - the utility classes are generated into collections-body.css, loaded by the
//   `/collections` layout only.

export const COLLECTION_STRUCTURE_CLASSES = [
    "timeline-lead",
    "year-group",
    "year-marker",
    "year-list",
    "entry",
    "entry-head",
    "e-date",
    "e-channel",
    "dot",
    "e-title",
    "e-theme",
    "e-body",
    "table-wrap",
];

// The named channel classes belong to the first collection. The numbered ones
// are the generic slots: a new collection picks a number and gets the colour
// from the stylesheet, without adding a class per author.
export const COLLECTION_CHANNEL_CLASSES = [
    "entry-le",
    "entry-mr-phi",
    "entry-politikon",
    "entry-le-precepteur",
    "entry-channel-1",
    "entry-channel-2",
    "entry-channel-3",
    "entry-channel-4",
    "entry-channel-5",
    "entry-channel-6",
];

export const COLLECTION_THEME_CLASSES = [
    "entry-theme-appliquee",
    "entry-theme-bonheur",
    "entry-theme-critique",
    "entry-theme-deonto",
    "entry-theme-justice",
    "entry-theme-meta",
    "entry-theme-religion",
    "entry-theme-util",
    "entry-theme-vertu",
    // Generic slots, used when a collection has no named theme.
    "entry-theme-1",
    "entry-theme-2",
    "entry-theme-3",
    "entry-theme-4",
    "entry-theme-5",
    "entry-theme-6",
    "entry-theme-7",
    "entry-theme-8",
];

// Kept short on purpose: every class here ships in the collections stylesheet.
// A new family needs a documented reason, because it widens what a generated
// body can look like.
export const COLLECTION_UTILITY_CLASSES = [
    // spacing
    "m-2",
    "m-4",
    "mx-auto",
    "my-4",
    "mt-1",
    "mt-2",
    "mt-3",
    "mt-4",
    "mt-6",
    "mt-8",
    "mb-1",
    "mb-2",
    "mb-3",
    "mb-4",
    "mb-6",
    "mb-8",
    "p-2",
    "p-3",
    "p-4",
    "px-2",
    "px-3",
    "px-4",
    "py-1",
    "py-2",
    "py-3",
    "pt-2",
    "pt-4",
    "pb-2",
    "pb-4",
    "pl-3",
    "pl-4",
    "gap-1",
    "gap-2",
    "gap-3",
    "gap-4",
    "gap-6",
    // layout
    "block",
    "inline-block",
    "flex",
    "inline-flex",
    "grid",
    "hidden",
    "flex-wrap",
    "flex-col",
    "grid-cols-2",
    "grid-cols-3",
    "items-start",
    "items-center",
    "items-baseline",
    "justify-start",
    "justify-between",
    "w-full",
    "max-w-[40ch]",
    "max-w-[60ch]",
    "max-w-[80ch]",
    // text
    "text-xs",
    "text-sm",
    "text-base",
    "text-lg",
    "text-xl",
    "font-normal",
    "font-semibold",
    "font-bold",
    "uppercase",
    "tracking-wide",
    "leading-snug",
    "leading-relaxed",
    "text-left",
    "text-center",
    "text-right",
    "whitespace-nowrap",
    // borders and colours
    "border",
    "border-t",
    "border-b",
    "border-l-4",
    "border-gray-200",
    "border-gray-300",
    "rounded-none",
    "text-gray-500",
    "text-gray-700",
    "text-gray-900",
    "bg-gray-50",
    "bg-transparent",
];

export const COLLECTION_BODY_CLASSES = new Set([
    ...COLLECTION_STRUCTURE_CLASSES,
    ...COLLECTION_CHANNEL_CLASSES,
    ...COLLECTION_THEME_CLASSES,
    ...COLLECTION_UTILITY_CLASSES,
]);

const CLASS_ATTRIBUTE_PATTERN = /class\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

export function collectionBodyClasses(html) {
    const found = new Set();

    for (const match of html.matchAll(CLASS_ATTRIBUTE_PATTERN)) {
        const value = match[1] ?? match[2] ?? "";

        for (const name of value.split(/\s+/)) {
            if (name !== "") found.add(name);
        }
    }

    return found;
}

export function unknownCollectionBodyClasses(html) {
    return [...collectionBodyClasses(html)].filter((name) => !COLLECTION_BODY_CLASSES.has(name)).sort();
}
