import { requireUser } from "#lib/server/auth/require-user.js";
import { createImportFromUploadedSource } from "#lib/server/imports/create-import.js";
import { uploadImportSource } from "#lib/server/imports/stream-upload.js";
import { isMissingModelForUpload, parseImportCreateQuery, reserveImportId } from "#lib/server/imports/upload.js";
import { logger } from "#lib/server/logger.js";
import { isImportsStorageConfigured } from "#lib/server/storage.js";

export const trailingSlash = "never";

const TITLES = new Map([
    [400, "Bad Request"],
    [401, "Unauthorized"],
    [403, "Forbidden"],
    [409, "Conflict"],
    [411, "Length Required"],
    [413, "Payload Too Large"],
    [422, "Unprocessable Entity"],
    [500, "Internal Server Error"],
    [503, "Service Unavailable"],
]);

function uploadProblem(status, reason, detail, url, extra = {}) {
    return Response.json(
        {
            type: "about:blank",
            title: TITLES.get(status) ?? "Error",
            status,
            reason,
            detail,
            instance: url,
            ...extra,
        },
        { status, headers: { "content-type": "application/problem+json" } },
    );
}

export async function POST(event) {
    const requestedAt = new Date();
    const authError = requireUser(event);
    if (authError) return authError;

    if (event.locals.user.is_admin !== true) {
        return uploadProblem(403, "forbidden", "Administrator access is required", event.request.url);
    }

    const parsedQuery = parseImportCreateQuery(event.url.searchParams);
    if (!parsedQuery.ok) {
        return uploadProblem(422, "invalid_options", parsedQuery.detail, event.request.url);
    }

    const { fileName, contentType, pauseAtStage, maxDocuments, maxChunksPerDocument } = parsedQuery.value;

    if (!isImportsStorageConfigured()) {
        return uploadProblem(503, "storage_unavailable", "Import object storage is not configured", event.request.url);
    }

    if (isMissingModelForUpload(contentType)) {
        return uploadProblem(
            503,
            "llm_unavailable",
            "A PDF import needs a language model, and no API key is configured",
            event.request.url,
        );
    }

    const requestContentType = (event.request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();

    if (requestContentType !== contentType) {
        return uploadProblem(422, "content_type_mismatch", `Content-Type must be ${contentType}`, event.request.url);
    }

    const importId = await reserveImportId();
    const uploaded = await uploadImportSource({
        request: event.request,
        importId,
        fileName,
        contentType,
    });

    if (!uploaded.ok) {
        return uploadProblem(uploaded.status, uploaded.reason, uploaded.detail, event.request.url);
    }

    const created = await createImportFromUploadedSource({
        importId,
        ownerUserId: event.locals.user.id,
        fileName,
        contentType,
        byteSize: uploaded.byteSize,
        sourceSha256: uploaded.actualSha256,
        objectKey: uploaded.objectKey,
        pauseAtStage,
        requestedAt,
        maxDocuments,
        maxChunksPerDocument,
    });

    if (!created.ok) {
        const extra = {};

        if (created.reason === "duplicate_sha_import" && created.existingImport) {
            extra.existing_import = {
                id: created.existingImport.import_id,
                state: created.existingImport.state,
                root_slug: created.existingImport.root_slug,
                title: created.existingImport.title,
            };
        }

        if (created.reason === "duplicate_sha_book" && created.existingBook) {
            extra.existing_book = {
                node_slug: created.existingBook.node_slug,
                root_nanoid: created.existingBook.root_nanoid,
                title: created.existingBook.title,
            };
        }

        return uploadProblem(created.status, created.reason, created.detail, event.request.url, extra);
    }

    logger.info(
        { importId: created.data.id, fileName, byteSize: uploaded.byteSize, objectKey: uploaded.objectKey },
        "Import created from admin UI",
    );

    return Response.json({ data: created.data }, { status: 201 });
}
