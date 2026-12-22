import { GetObjectCommand } from "@aws-sdk/client-s3";
import { zipSync } from "fflate";

import { requireUser } from "#lib/server/auth/require-user.js";
import { resolveArtifactBaseKey } from "#lib/server/imports/artifacts.js";
import { listImportObjectKeys } from "#lib/server/imports/cache.js";
import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import { contentDisposition } from "#lib/server/source-files.js";
import { getS3Client, getStorageConfig, isImportsStorageConfigured } from "#lib/server/storage.js";
import { isImportStage } from "#lib/shared/import-stages.js";

export const trailingSlash = "never";

const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const READ_CONCURRENCY = 16;
const CONTENT_TYPES = new Map([
    [".yaml", "application/yaml; charset=utf-8"],
    [".yml", "application/yaml; charset=utf-8"],
    [".json", "application/json; charset=utf-8"],
    [".md", "text/markdown; charset=utf-8"],
    [".txt", "text/plain; charset=utf-8"],
    [".png", "image/png"],
    [".jpg", "image/jpeg"],
    [".jpeg", "image/jpeg"],
    [".gif", "image/gif"],
    [".webp", "image/webp"],
    [".avif", "image/avif"],
]);

function isNotFound(error) {
    return error?.name === "NotFound" || error?.name === "NoSuchKey" || error?.$metadata?.httpStatusCode === 404;
}

function contentTypeOf(fileName) {
    const index = fileName.lastIndexOf(".");

    if (index < 0) return "application/octet-stream";

    return CONTENT_TYPES.get(fileName.slice(index).toLowerCase()) ?? "application/octet-stream";
}

async function readObject({ bucket, key }) {
    const object = await getS3Client().send(new GetObjectCommand({ Bucket: bucket, Key: key }));

    if (!object.Body) {
        throw new Error(`Artifact object is empty: ${key}`);
    }

    return Buffer.from(await object.Body.transformToByteArray());
}

async function readArchiveEntries({ bucket, baseKey, keys }) {
    const entries = {};
    let totalBytes = 0;

    for (let offset = 0; offset < keys.length; offset += READ_CONCURRENCY) {
        const batch = keys.slice(offset, offset + READ_CONCURRENCY);
        const buffers = await Promise.all(batch.map((key) => readObject({ bucket, key })));

        for (const [index, key] of batch.entries()) {
            const bytes = buffers[index];
            totalBytes += bytes.length;

            if (totalBytes > MAX_ARCHIVE_BYTES) {
                return null;
            }

            entries[key.slice(baseKey.length + 1)] = new Uint8Array(bytes);
        }
    }

    return entries;
}

export async function GET(event) {
    const authError = requireUser(event);
    if (authError) return authError;

    if (event.locals.user.is_admin !== true) {
        return problem(403, "Forbidden", event.request.url);
    }

    const { id, stage } = event.params;
    const relativePath = Array.isArray(event.params.path) ? event.params.path.join("/") : (event.params.path ?? "");

    if (!/^[1-9][0-9]*$/.test(id) || !isImportStage(stage) || relativePath === "") {
        return problem(404, "Artifact not found", event.request.url);
    }

    if (!isImportsStorageConfigured()) {
        return problem(503, "Object storage is not configured", event.request.url);
    }

    const [row] = await sql.unsafe(
        `SELECT s.artifact_prefix AS artifact_prefix,
                i.root_slug AS root_slug
           FROM imports i
           LEFT JOIN import_stages s
             ON s.import_id = i.id
            AND s.stage = $2::text
          WHERE i.id = $1::bigint`,
        [id, stage],
    );

    if (!row) {
        return problem(404, "Artifact not found", event.request.url);
    }

    const resolved = resolveArtifactBaseKey({
        stage,
        artifactPrefix: row.artifact_prefix,
        rootSlug: row.root_slug,
        relativePath,
    });

    if (!resolved) {
        return problem(404, "Artifact not found", event.request.url);
    }

    const bucket = getStorageConfig().importsBucket;
    const directoryPrefix = `${resolved.baseKey}/`;

    try {
        const childKeys = await listImportObjectKeys({ prefix: directoryPrefix });

        if (childKeys.length > 0) {
            const entries = await readArchiveEntries({ bucket, baseKey: resolved.baseKey, keys: childKeys });

            if (!entries) {
                return problem(413, "Artifact archive exceeds the maximum size", event.request.url);
            }

            const archive = zipSync(entries);
            const folderName = resolved.baseKey.split("/").pop() || "artifacts";

            return new Response(archive, {
                headers: {
                    "Content-Type": "application/zip",
                    "Content-Length": String(archive.length),
                    "Content-Disposition": contentDisposition(`${folderName}.zip`, "attachment"),
                    "Cache-Control": "private, no-store",
                    "X-Content-Type-Options": "nosniff",
                },
            });
        }

        const bytes = await readObject({ bucket, key: resolved.baseKey });
        const fileName = resolved.baseKey.split("/").pop() || "artifact";

        return new Response(bytes, {
            headers: {
                "Content-Type": contentTypeOf(fileName),
                "Content-Length": String(bytes.length),
                "Content-Disposition": contentDisposition(fileName, "attachment"),
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
            },
        });
    } catch (error) {
        if (isNotFound(error)) {
            return problem(404, "Artifact not found", event.request.url);
        }

        logger.error({ err: error, importId: id, stage, relativePath }, "Artifact download failed");
        return problem(503, "Object storage is unavailable", event.request.url);
    }
}
