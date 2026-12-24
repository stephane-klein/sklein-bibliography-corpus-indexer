import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import { MAX_SOURCE_FILE_BYTES, isImportsStorageConfigured } from "#lib/server/storage.js";
import { uploadImportSource } from "#lib/server/imports/stream-upload.js";
import { createImportFromUploadedSource } from "#lib/server/imports/create-import.js";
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
    const requestedAt = new Date();
    const actor = await requireAdminActor(event);
    if (actor.error) return actor.error;

    const parsedQuery = parseImportCreateQuery(event.url.searchParams);
    if (!parsedQuery.ok) return problem(422, parsedQuery.detail, event.request.url);

    const {
        fileName,
        contentType,
        tocReviewEnabled,
        markdownCleanEnabled,
        llmBatchEnabled,
        pauseAtStage,
        maxDocuments,
        maxChunksPerDocument,
    } = parsedQuery.value;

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

    const importId = await reserveImportId();
    const uploaded = await uploadImportSource({
        request: event.request,
        importId,
        fileName,
        contentType,
        expectedSha256,
    });

    if (!uploaded.ok) {
        return problem(uploaded.status, uploaded.detail, event.request.url);
    }

    const created = await createImportFromUploadedSource({
        importId,
        ownerUserId: actor.user.id,
        fileName,
        contentType,
        byteSize: uploaded.byteSize,
        sourceSha256: uploaded.actualSha256,
        objectKey: uploaded.objectKey,
        tocReviewEnabled,
        markdownCleanEnabled,
        llmBatchEnabled,
        pauseAtStage,
        requestedAt,
        maxDocuments,
        maxChunksPerDocument,
    });

    if (!created.ok) {
        if (created.reason === "server_error") {
            logger.error(
                { err: created.error, importId, objectKey: uploaded.objectKey },
                "Failed to create import after upload",
            );
        }

        return problem(created.status, created.detail, event.request.url);
    }

    logger.info(
        { importId: created.data.id, fileName, byteSize: uploaded.byteSize, objectKey: uploaded.objectKey },
        "Import created",
    );

    return Response.json(
        {
            data: created.data,
            _links: {
                self: { href: `/api/v1/admin/imports/${importId}` },
                imports: { href: "/api/v1/admin/imports" },
            },
        },
        { status: 201 },
    );
}
