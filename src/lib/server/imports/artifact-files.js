import { GetObjectCommand } from "@aws-sdk/client-s3";

import { resolveArtifactBaseKey } from "./artifacts.js";
import { sql } from "#lib/server/pg.js";
import { getS3Client } from "#lib/server/storage.js";
import { isImportStage } from "#lib/shared/import-stages.js";

const IMPORT_ID = /^[1-9][0-9]*$/;

export function isArtifactNotFound(error) {
    return error?.name === "NotFound" || error?.name === "NoSuchKey" || error?.$metadata?.httpStatusCode === 404;
}

// Resolves an authenticated admin artifact path to its object key. The route
// handlers check the administrator session and storage configuration first.
export async function findImportArtifact({ id, stage, relativePath }) {
    if (!IMPORT_ID.test(id) || !isImportStage(stage) || typeof relativePath !== "string" || relativePath === "") {
        return null;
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
        return null;
    }

    return resolveArtifactBaseKey({
        stage,
        artifactPrefix: row.artifact_prefix,
        rootSlug: row.root_slug,
        relativePath,
    });
}

export async function readArtifactObject({ bucket, key, maxBytes = null }) {
    const object = await getS3Client().send(new GetObjectCommand({ Bucket: bucket, Key: key }));

    if (!object.Body) {
        throw new Error(`Artifact object is empty: ${key}`);
    }

    const contentLength = Number.isInteger(object.ContentLength) ? object.ContentLength : null;

    if (maxBytes !== null && contentLength !== null && contentLength > maxBytes) {
        return { bytes: null, contentLength, tooLarge: true };
    }

    const bytes = Buffer.from(await object.Body.transformToByteArray());

    if (maxBytes !== null && bytes.length > maxBytes) {
        return { bytes: null, contentLength: bytes.length, tooLarge: true };
    }

    return { bytes, contentLength: contentLength ?? bytes.length, tooLarge: false };
}
