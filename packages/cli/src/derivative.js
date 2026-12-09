import { normalizeSlug } from "./markdown.js";
import { normalizeNanoid } from "./nanoid.js";

export const DERIVATIVE_KINDS = [
    "summary",
    "synthesis",
    "analysis",
    "comparison",
    "translation",
    "extraction",
    "compilation",
    "collation",
];

export const SOURCE_ROLES = ["primary", "secondary", "compared"];

export function hasDerivative(frontmatter) {
    return frontmatter.derivative !== undefined && frontmatter.derivative !== null;
}

export function parseDerivative(frontmatter, label = "frontmatter") {
    if (!hasDerivative(frontmatter)) {
        return { kind: null, variant: null, sources: [] };
    }

    const derivative = frontmatter.derivative;

    if (typeof derivative !== "object" || Array.isArray(derivative)) {
        throw new Error(`${label}: derivative must be an object`);
    }

    const kind = derivative.kind;

    if (typeof kind !== "string" || !DERIVATIVE_KINDS.includes(kind)) {
        throw new Error(`${label}: derivative.kind must be one of ${DERIVATIVE_KINDS.join(", ")}`);
    }

    const variant = derivative.variant;

    if (variant !== undefined && variant !== null && (typeof variant !== "string" || !variant.trim())) {
        throw new Error(`${label}: derivative.variant must be a non-empty string when set`);
    }

    if (!Array.isArray(derivative.sources) || derivative.sources.length === 0) {
        throw new Error(`${label}: derivative.sources must contain at least one source`);
    }

    const seen = new Set();
    const sources = derivative.sources.map((source, index) => {
        if (!source || typeof source !== "object" || Array.isArray(source)) {
            throw new Error(`${label}: derivative.sources[${index}] must be an object`);
        }

        const slug = source.slug === undefined || source.slug === null ? null : normalizeSlug(source.slug);
        const nanoid = source.nanoid === undefined || source.nanoid === null ? null : normalizeNanoid(source.nanoid);

        if (source.slug !== undefined && source.slug !== null && slug === null) {
            throw new Error(`${label}: derivative.sources[${index}].slug is invalid`);
        }

        if (source.nanoid !== undefined && source.nanoid !== null && nanoid === null) {
            throw new Error(`${label}: derivative.sources[${index}].nanoid is invalid`);
        }

        if ((slug === null) === (nanoid === null)) {
            throw new Error(`${label}: derivative.sources[${index}] must have exactly one of slug or nanoid`);
        }

        const role = source.role ?? "primary";

        if (!SOURCE_ROLES.includes(role)) {
            throw new Error(`${label}: derivative.sources[${index}].role must be one of ${SOURCE_ROLES.join(", ")}`);
        }

        const key = slug ? `slug:${slug}` : `nanoid:${nanoid}`;

        if (seen.has(key)) {
            throw new Error(`${label}: duplicate source ${key}`);
        }

        seen.add(key);

        return slug ? { slug, role } : { nanoid, role };
    });

    return { kind, variant: variant ?? null, sources };
}

export function assertNoSelfReference(derivative, { slug, nanoid }, label = "frontmatter") {
    if (!derivative.kind) {
        return;
    }

    const isSelf = derivative.sources.some(
        (source) =>
            (typeof slug === "string" && source.slug === slug) ||
            (typeof nanoid === "string" && source.nanoid === nanoid),
    );

    if (isSelf) {
        throw new Error(`${label}: a node cannot be its own source`);
    }
}

export function sortDocumentsByDependency(documents) {
    const bySlug = new Map();

    for (const document of documents) {
        if (bySlug.has(document.slug)) {
            throw new Error(`duplicate slug in import: ${document.slug}`);
        }

        bySlug.set(document.slug, document);
    }

    const dependencies = new Map(
        documents.map((document) => [
            document.slug,
            (document.derivative?.sources ?? [])
                .map((source) => source.slug)
                .filter((slug) => typeof slug === "string" && slug !== document.slug && bySlug.has(slug)),
        ]),
    );
    const state = new Map();
    const sorted = [];

    function visit(slug, trail) {
        const current = state.get(slug);

        if (current === "done") {
            return;
        }

        if (current === "visiting") {
            const cycle = [...trail.slice(trail.indexOf(slug)), slug].join(" -> ");
            throw new Error(`derivative source cycle: ${cycle}`);
        }

        state.set(slug, "visiting");

        for (const dependency of dependencies.get(slug) ?? []) {
            visit(dependency, [...trail, slug]);
        }

        state.set(slug, "done");
        sorted.push(bySlug.get(slug));
    }

    for (const document of documents) {
        visit(document.slug, []);
    }

    return sorted;
}
