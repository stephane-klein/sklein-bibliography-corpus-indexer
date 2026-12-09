import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import * as yaml from "js-yaml";
import { createApiClient, resolveApiOptions } from "./api-client.js";
import { collectionRoot, resolveTarget } from "./context.js";
import { collectCorpusDocuments, resolveBookDirs } from "./corpus-documents.js";
import { logger } from "./logger.js";
import { generateNanoid, parseNanoid } from "./nanoid.js";

const NANOID_ENDPOINT = "/api/v1/admin/hierarchical-content-nodes/nanoids";
const PAGE_SIZE = 1000;

// Writes the stable nanoid into each source when it is missing. The value comes
// from the database when the node is already imported, so the existing
// /documents/<nanoid>/ links survive; a new source gets a generated value.
export async function runAssignNanoids({ path, contentsDir, url, token, dryRun }) {
    const context = await resolveTarget({ path, contentsDir, command: "assign-nanoids" });
    const { kind, collection, documents } = await collectCorpusDocuments({ context });
    const roots = await bookRootEntries({ context });
    const mapping = await fetchNanoidMapping(createApiClient(resolveApiOptions({ url, token })));

    const assignments = planAssignments({
        entries: [...documents.map((document) => documentEntry(document)), ...roots],
        mapping,
    });

    for (const assignment of assignments.filter((entry) => entry.status !== "present")) {
        await writeAssignment({ assignment, dryRun });
    }

    logger.info(
        {
            path,
            kind,
            collection: collection === "root" ? "both" : collection,
            files: assignments.length,
            present: assignments.filter((entry) => entry.status === "present").length,
            reused: assignments.filter((entry) => entry.status === "reused").length,
            generated: assignments.filter((entry) => entry.status === "generated").length,
            database_entries: mapping.size,
            dry_run: dryRun,
        },
        "Nanoid assignment done",
    );
}

function documentEntry(document) {
    return {
        absolutePath: document.absolutePath,
        key: document.sourceFile,
        label: document.sourceFile,
        nanoid: document.nanoid,
        raw: document.raw.toString("utf8"),
        kind: "frontmatter",
    };
}

function planAssignments({ entries, mapping }) {
    const reserved = new Set(mapping.values());
    const claimed = new Map();

    return entries.map((entry) => {
        const fromDatabase = mapping.get(entry.key) ?? null;

        if (entry.nanoid !== null) {
            if (fromDatabase !== null && fromDatabase !== entry.nanoid) {
                logger.warn(
                    { file: entry.label, source_nanoid: entry.nanoid, database_nanoid: fromDatabase },
                    "Source nanoid differs from the database; the source is kept",
                );
            }

            claim({ claimed, nanoid: entry.nanoid, label: entry.label });

            return { ...entry, status: "present" };
        }

        if (fromDatabase !== null) {
            claim({ claimed, nanoid: fromDatabase, label: entry.label });

            return { ...entry, nanoid: fromDatabase, status: "reused" };
        }

        let nanoid = generateNanoid();

        while (reserved.has(nanoid) || claimed.has(nanoid)) {
            nanoid = generateNanoid();
        }

        claim({ claimed, nanoid, label: entry.label });

        return { ...entry, nanoid, status: "generated" };
    });
}

function claim({ claimed, nanoid, label }) {
    const previous = claimed.get(nanoid);

    if (previous !== undefined) {
        throw new Error(`duplicate nanoid ${nanoid} in ${previous} and ${label}`);
    }

    claimed.set(nanoid, label);
}

async function writeAssignment({ assignment, dryRun }) {
    const content =
        assignment.kind === "config"
            ? withConfigNanoid(assignment.raw, assignment.nanoid)
            : withFrontmatterNanoid(assignment.raw, assignment.nanoid);

    if (!dryRun) {
        await writeAtomically(assignment.absolutePath, content);
    }

    logger.info(
        {
            file: assignment.label,
            nanoid: assignment.nanoid,
            status: assignment.status,
            written: !dryRun,
        },
        "Nanoid assigned",
    );
}

// Inserts the key right after the opening ---, so the YAML of the document is
// kept as written. A file without frontmatter gets a minimal block.
export function withFrontmatterNanoid(raw, nanoid) {
    const line = `nanoid: "${nanoid}"`;
    const match = raw.match(/^---(\r?\n)/);

    if (!match) {
        const eol = raw.includes("\r\n") ? "\r\n" : "\n";

        return `---${eol}${line}${eol}---${eol}${raw}`;
    }

    return `${raw.slice(0, match[0].length)}${line}${match[1]}${raw.slice(match[0].length)}`;
}

export function withConfigNanoid(raw, nanoid) {
    const eol = raw.includes("\r\n") ? "\r\n" : "\n";

    return `nanoid: "${nanoid}"${eol}${raw}`;
}

async function fetchNanoidMapping(api) {
    const mapping = new Map();
    let cursor = null;

    while (true) {
        const query = cursor === null ? `?page_size=${PAGE_SIZE}` : `?page_size=${PAGE_SIZE}&cursor=${cursor}`;
        const page = await api.getPage(`${NANOID_ENDPOINT}${query}`);

        for (const row of page.data) {
            mapping.set(row.markdown_source_file ?? `book:${row.slug}`, row.nanoid);
        }

        if (page.next_cursor === null) {
            return mapping;
        }

        cursor = page.next_cursor;
    }
}

async function bookRootEntries({ context }) {
    if (context.collection !== "book" && context.collection !== "root") {
        return [];
    }

    const booksRoot = collectionRoot(context.contentsDir, "book");
    const target = context.collection === "root" ? booksRoot : context.target;
    const bookDirs = await resolveBookDirs({
        target,
        isDirectory: context.collection === "root" ? true : context.isDirectory,
        booksRoot,
    });

    return await Promise.all(
        bookDirs.map(async (bookDir) => {
            const absolutePath = join(bookDir, "config.yaml");
            const raw = await readFile(absolutePath, "utf8");
            const config = yaml.load(raw) ?? {};

            return {
                absolutePath,
                key: `book:${config.slug}`,
                label: relative(context.contentsDir, absolutePath).split(sep).join("/"),
                nanoid: parseNanoid(config.nanoid, "config.yaml"),
                raw,
                kind: "config",
            };
        }),
    );
}

async function writeAtomically(path, content) {
    const temporaryPath = `${path}.${process.pid}.tmp`;

    try {
        await writeFile(temporaryPath, content, "utf8");
        await rename(temporaryPath, path);
    } finally {
        await unlink(temporaryPath).catch(() => {});
    }
}
