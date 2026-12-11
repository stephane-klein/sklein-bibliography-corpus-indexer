// The utility library a collection body may use. A body is HTML stored in the
// database and rendered with `{@html}`, so UnoCSS never sees it at build time:
// these classes are generated into the collections stylesheet instead.
//
// No class names a collection, an author, a channel or a theme. The body says
// what an element is with plain utilities, and picks colours from the palette.
//
// This file is a copy of `src/lib/shared/collection-body-classes.js` in the
// application repository. The package is published alone, so it cannot import
// the application copy. Keep the two identical: the parity test compares them
// and fails when they drift.

export const COLLECTION_COLOR_NAMES = [
    "slate",
    "gray",
    "zinc",
    "red",
    "orange",
    "amber",
    "yellow",
    "lime",
    "green",
    "emerald",
    "teal",
    "cyan",
    "sky",
    "blue",
    "indigo",
    "violet",
    "purple",
    "fuchsia",
    "pink",
    "rose",
];

// One tone per use: a readable text, two soft surfaces, a soft border and a
// strong border or fill.
const COLOR_UTILITIES = [
    ["text", "700"],
    ["bg", "50"],
    ["bg", "100"],
    ["bg", "600"],
    ["border", "200"],
    ["border", "600"],
];

const SPACING_PREFIXES = ["m", "mt", "mb", "mx", "my", "p", "px", "py", "pt", "pb", "pl", "pr", "gap"];
const SPACING_VALUES = [0, 1, 2, 3, 4, 5, 6, 8];

const LAYOUT_CLASSES = [
    "block",
    "inline-block",
    "inline-flex",
    "flex",
    "grid",
    "hidden",
    "flex-col",
    "flex-wrap",
    "items-start",
    "items-center",
    "items-baseline",
    "justify-start",
    "justify-between",
    "grid-cols-2",
    "grid-cols-3",
    "grid-cols-[7rem_8rem_minmax(0,1fr)_12rem]",
    "max-md:grid-cols-1",
    "max-md:gap-1",
    "w-full",
    "h-2",
    "w-2",
    "max-w-[60ch]",
    "max-w-[80ch]",
];

const TEXT_CLASSES = [
    "text-xs",
    "text-sm",
    "text-base",
    "text-lg",
    "text-xl",
    "text-2xl",
    "text-3xl",
    "!text-3xl",
    "font-normal",
    "font-medium",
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
    "italic",
];

const BORDER_CLASSES = [
    "border",
    "border-t",
    "border-b",
    "border-b-2",
    "border-l-4",
    "border-gray-300",
    "border-gray-900",
    "!m-0",
    "!mb-6",
    "rounded-sm",
    "rounded-full",
    "bg-white",
    "bg-[#fffdf8]",
    "text-white",
    "text-gray-500",
    "text-gray-900",
    "no-underline",
    "hover:underline",
    "list-none",
];

export const COLLECTION_UTILITY_CLASSES = [
    ...COLLECTION_COLOR_NAMES.flatMap((name) => COLOR_UTILITIES.map(([prefix, shade]) => `${prefix}-${name}-${shade}`)),
    ...SPACING_PREFIXES.flatMap((prefix) => SPACING_VALUES.map((value) => `${prefix}-${value}`)),
    ...LAYOUT_CLASSES,
    ...TEXT_CLASSES,
    ...BORDER_CLASSES,
];

export const COLLECTION_BODY_CLASSES = new Set(COLLECTION_UTILITY_CLASSES);

const CLASS_ATTRIBUTE_PATTERN = /class\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const STYLE_BLOCK_PATTERN = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const CLASS_SELECTOR_PATTERN = /\.(-?[A-Za-z_][A-Za-z0-9_-]*)/g;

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

// A body may define its own classes in the scoped style block. Read the class
// selectors there, so the check reports only a class that nothing defines.
export function styleDefinedClasses(html) {
    const blocks = [...html.matchAll(STYLE_BLOCK_PATTERN)].map((match) => match[1]);

    return new Set(blocks.flatMap((block) => [...block.matchAll(CLASS_SELECTOR_PATTERN)].map((match) => match[1])));
}

export function unknownCollectionBodyClasses(html) {
    const defined = styleDefinedClasses(html);

    return [...collectionBodyClasses(html)]
        .filter((name) => !COLLECTION_BODY_CLASSES.has(name) && !defined.has(name))
        .sort();
}
