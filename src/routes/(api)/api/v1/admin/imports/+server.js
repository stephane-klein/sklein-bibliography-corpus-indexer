import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import {
    MAX_SOURCE_FILE_BYTES,
    ensureBucket,
    getS3Client,
    getStorageConfig,
    importSourceKey,
    isImportsStorageConfigured,
} from "#lib/server/storage.js";
import {
    duplicateShaDetail,
    findExistingImportBySha,
    findExistingSourceFileBySha,
    parseImportCreateQuery,
    reserveImportId,
} from "#lib/server/imports/upload.js";
import { requireAdminActor, requireAdminToken } from "../_helpers.js";

const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/;

export async function GET(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const pageSize = Math.min(
        Math.max(Number.parseInt(event.url.searchParams.get("page_size") ?? "50", 10) || 50, 1),
        100,
    );
    const offset = Math.max(Number.parseInt(event.url.searchParams.get("offset") ?? "0", 10) || 0, 0);
    const [row] = await sql.unsafe(
        `SELECT get_imports_page_data(
            _limit => $1::int,
            _offset => $2::int
        ) AS data`,
        [pageSize, offset],
    );

    return Response.json({
        data: row.data.imports,
        total: row.data.total,
        _links: {
            self: { href: "/api/v1/admin/imports" },
        },
    });
}

export async function POST(event) {
    const actor = await requireAdminActor(event);
    if (actor.error) return actor.error;

    const parsedQuery = parseImportCreateQuery(event.url.searchParams);
    if (!parsedQuery.ok) return problem(422, parsedQuery.detail, event.request.url);

    const { fileName, contentType, tocReviewEnabled, markdownCleanEnabled, llmBatchEnabled, pauseAtStage } =
        parsedQuery.value;

    if (!isImportsStorageConfigured()) {
        return problem(503, "Import object storage is not configured", event.request.url);
    }

    const requestContentType = (event.request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();

    if (requestContentType !== contentType) {
        return problem(422, `Content-Type must be ${contentType}`, event.request.url);
    }

    const contentLength = Number(event.request.headers.get("content-length"));

    if (!Number.isFinite(contentLength) || contentLength <= 0) {
        return problem(411, "A positive Content-Length header is required", event.request.url);
    }

    if (contentLength > MAX_SOURCE_FILE_BYTES) {
        return problem(413, `Import files are limited to ${MAX_SOURCE_FILE_BYTES} bytes`, event.request.url);
    }

    const expectedSha256 = event.request.headers.get("x-content-sha256");

    if (!expectedSha256 || !SHA256_PATTERN.test(expectedSha256)) {
        return problem(422, "X-Content-SHA256 must use the sha256:<hex> format", event.request.url);
    }

    const existingImport = await findExistingImportBySha(expectedSha256);
    if (existingImport) {
        return problem(409, duplicateShaDetail({ existingImport }), event.request.url);
    }

    const existingBook = await findExistingSourceFileBySha(expectedSha256);
    if (existingBook) {
        return problem(409, duplicateShaDetail({ existingBook }), event.request.url);
    }

    if (!event.request.body) {
        return problem(400, "A request body is required", event.request.url);
    }

    const importsBucket = getStorageConfig().importsBucket;
    const importId = await reserveImportId();
    const objectKey = importSourceKey(importId, fileName);
    const hash = createHash("sha256");
    let byteSize = 0;
    const body = new Transform({
        transform(chunk, _encoding, callback) {
            hash.update(chunk);
            byteSize += chunk.length;
            callback(null, chunk);
        },
    });

    Readable.fromWeb(event.request.body).pipe(body);

    try {
        await ensureBucket({ bucket: importsBucket });
        await new Upload({
            client: getS3Client(),
            params: {
                Bucket: importsBucket,
                Key: objectKey,
                Body: body,
                ContentType: contentType,
                ContentLength: contentLength,
                CacheControl: "private, no-store",
                Metadata: { sha256: expectedSha256 },
            },
        }).done();
    } catch (error) {
        body.destroy(error);
        logger.error({ err: error, bucket: importsBucket, objectKey }, "Import source upload failed");
        return problem(503, "Object storage is unavailable", event.request.url);
    }

    const actualSha256 = `sha256:${hash.digest("hex")}`;

    if (actualSha256 !== expectedSha256 || byteSize !== contentLength) {
        await deleteImportObject(importsBucket, objectKey);
        logger.warn(
            { objectKey, expectedSha256, actualSha256, contentLength, byteSize },
            "Import source checksum mismatch",
        );
        return problem(422, "Uploaded content does not match X-Content-SHA256 and Content-Length", event.request.url);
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
                _pause_at_stage => $12::text
            ) AS data`,
            [
                importId,
                actor.user.id,
                fileName,
                contentType,
                contentLength,
                actualSha256,
                objectKey,
                null,
                tocReviewEnabled,
                markdownCleanEnabled,
                llmBatchEnabled,
                pauseAtStage,
            ],
        );

        logger.info({ importId: row.data.id, fileName, byteSize, objectKey }, "Import created");

        return Response.json(
            {
                data: row.data,
                _links: {
                    self: { href: `/api/v1/admin/imports/${importId}` },
                    imports: { href: "/api/v1/admin/imports" },
                },
            },
            { status: 201 },
        );
    } catch (error) {
        await deleteImportObject(importsBucket, objectKey);

        if (error?.code === "23505" && error?.constraint === "idx_imports_active_source_sha256") {
            const duplicate = await findExistingImportBySha(actualSha256);
            return problem(409, duplicateShaDetail({ existingImport: duplicate }), event.request.url);
        }

        logger.error({ err: error, importId, objectKey }, "Failed to create import after upload");
        return problem(500, `Failed to create import: ${error.message}`, event.request.url);
    }
}

async function deleteImportObject(bucket, key) {
    try {
        await getS3Client().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    } catch (error) {
        logger.warn({ err: error, bucket, key }, "Could not delete import object after failure");
    }
}
