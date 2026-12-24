export const MAX_UPLOAD_BYTES = 256 * 1024 * 1024;

export function sourceContentTypeForUpload(fileName) {
    const lower = String(fileName ?? "").toLowerCase();

    if (lower.endsWith(".epub")) return "application/epub+zip";
    if (lower.endsWith(".pdf")) return "application/pdf";
    return null;
}

export function validateUploadCandidate({ name, size }) {
    const contentType = sourceContentTypeForUpload(name);

    if (!contentType) {
        return { ok: false, error: "invalid_type" };
    }

    if (!Number.isFinite(size) || size <= 0) {
        return { ok: false, error: "empty_file" };
    }

    if (size > MAX_UPLOAD_BYTES) {
        return { ok: false, error: "file_too_large" };
    }

    return { ok: true, contentType };
}

export function uploadUrl({
    fileName,
    tocReview = true,
    markdownClean = true,
    batch = false,
    pauseAt = "",
    maxDocuments = null,
    maxChunksPerDocument = null,
}) {
    const params = new URLSearchParams({
        file_name: fileName,
        toc_review: tocReview ? "1" : "0",
        markdown_clean: markdownClean ? "1" : "0",
        batch: batch ? "1" : "0",
    });

    if (pauseAt) {
        params.set("pause_at", pauseAt);
    }

    if (maxDocuments !== null) {
        params.set("max_documents", String(maxDocuments));
    }

    if (maxChunksPerDocument !== null) {
        params.set("max_chunks_per_document", String(maxChunksPerDocument));
    }

    return `/admin/imports/upload?${params.toString()}`;
}

export function parsePositiveIntegerOption(value) {
    const text = String(value ?? "").trim();

    if (!/^\d+$/.test(text)) return null;

    const number = Number(text);

    if (!Number.isSafeInteger(number) || number <= 0 || number > 2_147_483_647) return null;

    return number;
}

export function uploadPercent(loaded, total) {
    if (!Number.isFinite(total) || total <= 0) return 0;

    return Math.min(100, Math.max(0, Math.round((loaded / total) * 100)));
}

export function parseUploadResult({ status, body }) {
    if (status === 201 && body?.data?.id) {
        return { ok: true, importId: body.data.id };
    }

    const reason = body?.reason ?? null;

    if (reason === "duplicate_sha_import") {
        return {
            ok: false,
            kind: "duplicate_import",
            importId: body.existing_import?.id ?? null,
        };
    }

    if (reason === "duplicate_sha_book") {
        return {
            ok: false,
            kind: "duplicate_book",
            rootNanoid: body.existing_book?.root_nanoid ?? null,
            nodeSlug: body.existing_book?.node_slug ?? null,
        };
    }

    if (status === 401 || status === 403 || reason === "forbidden") {
        return { ok: false, kind: "forbidden" };
    }

    if (status === 413 || reason === "file_too_large") {
        return { ok: false, kind: "file_too_large" };
    }

    if (status === 503 || reason === "storage_unavailable") {
        return { ok: false, kind: "storage_unavailable" };
    }

    if (reason === "invalid_options") {
        return { ok: false, kind: "invalid_options" };
    }

    if (reason === "content_type_mismatch" || reason === "checksum_mismatch") {
        return { ok: false, kind: "invalid_type" };
    }

    if (reason === "body_required" || reason === "length_required") {
        return { ok: false, kind: "empty_file" };
    }

    return { ok: false, kind: "server_error" };
}

export function parseUploadBody(text) {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}
