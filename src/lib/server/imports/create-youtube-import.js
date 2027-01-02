import { createHash } from "node:crypto";

import { isLlmConfigured } from "#lib/server/llm.js";
import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { isImportsStorageConfigured } from "#lib/server/storage.js";
import { parseYoutubeVideoId, youtubeVideoUrl } from "#lib/shared/youtube-url.js";
import { findExistingImportBySha, reserveImportId } from "./upload.js";

// The id of the video identifies the source, so the same video cannot be imported twice.
export const youtubeSourceSha256 = (videoId) =>
    `sha256:${createHash("sha256").update(`youtube:${videoId}`).digest("hex")}`;

// Finds a video that the corpus already has, also when the CLI imported it.
export async function findDocumentByVideoId(videoId, { db = sql } = {}) {
    const [row] = await db`
        SELECT slug AS node_slug,
               nanoid AS root_nanoid,
               title
          FROM hierarchical_content_nodes
         WHERE derivative_kind IS NULL
           AND source_url ~* '^https?://([a-z]+[.])?(youtube[.]com|youtu[.]be)/'
           AND strpos(source_url, ${videoId}) > 0
         ORDER BY depth, id
         LIMIT 1
    `;

    return row ?? null;
}

const duplicateImport = (existingImport) => ({
    ok: false,
    status: 409,
    reason: "duplicate_video_import",
    detail: `This video already has an import: #${existingImport.import_id} (${existingImport.state}). Delete its document or rerun the existing import from a stage.`,
    existingImport,
});

// Returns { ok: true, data } or { ok: false, status, reason, detail }. It does not call
// YouTube: the metadata stage does.
export async function createYoutubeImport({
    url,
    ownerUserId,
    pauseAtStage = null,
    requestedAt = null,
    speakerAttribution = "text",
}) {
    const videoId = parseYoutubeVideoId(url);

    if (!videoId) {
        return { ok: false, status: 422, reason: "invalid_url", detail: "url must be the URL of one YouTube video" };
    }

    if (!isImportsStorageConfigured()) {
        return {
            ok: false,
            status: 503,
            reason: "storage_unavailable",
            detail: "Import object storage is not configured",
        };
    }

    if (!isLlmConfigured()) {
        return {
            ok: false,
            status: 503,
            reason: "llm_unavailable",
            detail: "A video import needs a language model, and no API key is configured",
        };
    }

    const sourceSha256 = youtubeSourceSha256(videoId);
    const existingImport = await findExistingImportBySha(sourceSha256);

    if (existingImport) return duplicateImport(existingImport);

    const existingDocument = await findDocumentByVideoId(videoId);

    if (existingDocument) {
        return {
            ok: false,
            status: 409,
            reason: "duplicate_video_document",
            detail: `The corpus already has this video: ${existingDocument.node_slug} (${existingDocument.root_nanoid})`,
            existingDocument,
        };
    }

    try {
        const importId = await reserveImportId();
        const [row] = await sql.unsafe(
            `SELECT create_import_with_stages_and_first_job(
                _import_id => $1::bigint,
                _owner_user_id => $2::text,
                _source_file_name => NULL,
                _source_content_type => NULL,
                _source_byte_size => NULL,
                _source_sha256 => $3::text,
                _source_object_key => NULL,
                _pause_at_stage => $4::text,
                _requested_at => $5::timestamptz,
                _source_url => $6::text,
                _speaker_attribution => $7::text
            ) AS data`,
            [
                importId,
                ownerUserId,
                sourceSha256,
                pauseAtStage,
                requestedAt,
                youtubeVideoUrl(videoId),
                speakerAttribution,
            ],
        );

        logger.info({ importId: row.data.id, videoId }, "YouTube import created");

        return { ok: true, data: row.data };
    } catch (error) {
        // Another request created the same import after the check above.
        if (error?.code === "23505" && error?.constraint === "idx_imports_active_source_sha256") {
            return duplicateImport(await findExistingImportBySha(sourceSha256));
        }

        throw error;
    }
}
