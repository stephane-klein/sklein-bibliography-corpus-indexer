import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { getStorageConfig, isImportsStorageConfigured } from "#lib/server/storage.js";
import { deleteImportSourceObject } from "./stream-upload.js";
import { duplicateShaDetail, findExistingImportBySha, findExistingSourceFileBySha } from "./upload.js";

export async function createImportFromUploadedSource({
    importId,
    ownerUserId,
    fileName,
    contentType,
    byteSize,
    sourceSha256,
    objectKey,
    tocReviewEnabled,
    markdownCleanEnabled,
    llmBatchEnabled,
    pauseAtStage,
    requestedAt = null,
    maxDocuments = null,
    maxChunksPerDocument = null,
}) {
    const deleteUploadedObject = async () => {
        if (isImportsStorageConfigured()) {
            await deleteImportSourceObject(getStorageConfig().importsBucket, objectKey);
        }
    };

    const existingImport = await findExistingImportBySha(sourceSha256);
    if (existingImport) {
        await deleteUploadedObject();
        return {
            ok: false,
            status: 409,
            reason: "duplicate_sha_import",
            detail: duplicateShaDetail({ existingImport }),
            existingImport,
        };
    }

    const existingBook = await findExistingSourceFileBySha(sourceSha256);
    if (existingBook) {
        await deleteUploadedObject();
        return {
            ok: false,
            status: 409,
            reason: "duplicate_sha_book",
            detail: duplicateShaDetail({ existingBook }),
            existingBook,
        };
    }

    try {
        const [row] = await sql.unsafe(
            `SELECT create_import_with_stages_and_first_job(
                _import_id => $1::bigint,
                _owner_user_id => $2::text,
                _source_file_name => $3::text,
                _source_content_type => $4::text,
                _source_byte_size => $5::bigint,
                _source_sha256 => $6::text,
                _source_object_key => $7::text,
                _root_nanoid => $8::text,
                _toc_review_enabled => $9::boolean,
                _markdown_clean_enabled => $10::boolean,
                _llm_batch_enabled => $11::boolean,
                _pause_at_stage => $12::text,
                _requested_at => $13::timestamptz,
                _max_documents => $14::int,
                _max_chunks_per_document => $15::int
            ) AS data`,
            [
                importId,
                ownerUserId,
                fileName,
                contentType,
                byteSize,
                sourceSha256,
                objectKey,
                null,
                tocReviewEnabled,
                markdownCleanEnabled,
                llmBatchEnabled,
                pauseAtStage,
                requestedAt,
                maxDocuments,
                maxChunksPerDocument,
            ],
        );

        return { ok: true, data: row.data };
    } catch (error) {
        await deleteUploadedObject();

        if (error?.code === "23505" && error?.constraint === "idx_imports_active_source_sha256") {
            const existing = await findExistingImportBySha(sourceSha256);
            return {
                ok: false,
                status: 409,
                reason: "duplicate_sha_import",
                detail: duplicateShaDetail({ existingImport: existing }),
                existingImport: existing,
            };
        }

        logger.error({ err: error, importId, objectKey }, "Failed to create import after upload");
        return {
            ok: false,
            status: 500,
            reason: "server_error",
            detail: `Failed to create import: ${error.message}`,
            error,
        };
    }
}
