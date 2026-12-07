import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { logger } from "./logger.js";

const CONTENT_TYPES = new Map([
    [".epub", "application/epub+zip"],
    [".pdf", "application/pdf"],
]);

// Returns the content type when the file is a supported source file, otherwise null.
export function sourceContentType(fileName) {
    const lower = String(fileName ?? "").toLowerCase();

    for (const [extension, contentType] of CONTENT_TYPES) {
        if (lower.endsWith(extension)) {
            return contentType;
        }
    }

    return null;
}

// Lists the EPUB and PDF files at the top level of a book directory.
export async function discoverSourceFiles(bookDir) {
    const entries = await readdir(bookDir, { withFileTypes: true });

    return entries
        .filter((entry) => entry.isFile())
        .map((entry) => ({ fileName: entry.name, contentType: sourceContentType(entry.name) }))
        .filter((file) => file.contentType !== null)
        .sort((left, right) => left.fileName.localeCompare(right.fileName));
}

export async function hashFile(filePath) {
    const hash = createHash("sha256");

    await pipeline(createReadStream(filePath), hash);

    return `sha256:${hash.digest("hex")}`;
}

// Uploads the source files of one book through the admin API. The admin API
// writes the object to RustFS and records its metadata in PostgreSQL.
export async function uploadBookSourceFiles({ api, bookDir, slug, sourceKind, dryRun, skip }) {
    const counts = { uploaded: 0, skipped: 0, missing: 0 };

    if (skip) {
        return counts;
    }

    const files = await discoverSourceFiles(bookDir);

    if (files.length === 0) {
        if (sourceKind === "epub" || sourceKind === "pdf") {
            logger.warn({ book: slug, source_kind: sourceKind }, "No local source file to upload");
            counts.missing += 1;
        }

        return counts;
    }

    for (const file of files) {
        const filePath = join(bookDir, file.fileName);
        const size = (await stat(filePath)).size;
        const sha256 = await hashFile(filePath);

        if (dryRun) {
            counts.skipped += 1;
            logger.info({ book: slug, file: file.fileName, size }, "Book source file would be uploaded");
            continue;
        }

        const result = await api.putFile(
            `/api/v1/admin/hierarchical-content-nodes/${encodeURIComponent(slug)}/source-files/${encodeURIComponent(file.fileName)}`,
            { filePath, contentType: file.contentType, sha256, size },
        );
        const uploaded = result.file?.uploaded !== false;

        if (uploaded) {
            counts.uploaded += 1;
        } else {
            counts.skipped += 1;
        }

        logger.info({ book: slug, file: file.fileName, size, uploaded }, "Book source file processed");
    }

    return counts;
}
