import assert from "node:assert/strict";
import test from "node:test";

import { POST as uploadPost } from "../../src/routes/(private)/admin/imports/upload/+server.js";
import {
    IMPORTS_PAGE_SIZE,
    importsTotalPages,
    parseImportsPage,
} from "../../src/routes/(private)/admin/imports/_components/imports-page.js";
import {
    MAX_UPLOAD_BYTES,
    parsePositiveIntegerOption,
    parseUploadBody,
    parseUploadResult,
    uploadPercent,
    uploadUrl,
    validateUploadCandidate,
} from "../../src/routes/(private)/admin/imports/_components/upload.js";

test("parses imports pagination and computes total pages", () => {
    assert.equal(IMPORTS_PAGE_SIZE, 50);
    assert.equal(parseImportsPage(null), 1);
    assert.equal(parseImportsPage("2"), 2);
    assert.equal(parseImportsPage("0"), 1);
    assert.equal(parseImportsPage("-3"), 1);
    assert.equal(parseImportsPage("abc"), 1);
    assert.equal(importsTotalPages(0), 1);
    assert.equal(importsTotalPages(50), 1);
    assert.equal(importsTotalPages(51), 2);
    assert.equal(importsTotalPages(128), 3);
});

test("validates the uploaded file name, size and content type", () => {
    assert.deepEqual(validateUploadCandidate({ name: "book.epub", size: 1200 }), {
        ok: true,
        contentType: "application/epub+zip",
    });
    assert.deepEqual(validateUploadCandidate({ name: "book.PDF", size: 1200 }), {
        ok: true,
        contentType: "application/pdf",
    });
    assert.equal(validateUploadCandidate({ name: "notes.txt", size: 10 }).error, "invalid_type");
    assert.equal(validateUploadCandidate({ name: "book.epub", size: 0 }).error, "empty_file");
    assert.equal(validateUploadCandidate({ name: "book.epub", size: MAX_UPLOAD_BYTES + 1 }).error, "file_too_large");
});

test("builds the upload URL with options and pause stage", () => {
    const url = uploadUrl({
        fileName: "book.epub",
        tocReview: false,
        markdownClean: true,
        batch: true,
        pauseAt: "chunks",
    });
    const parsed = new URL(url, "https://example.test");

    assert.equal(parsed.pathname, "/admin/imports/upload");
    assert.equal(parsed.searchParams.get("file_name"), "book.epub");
    assert.equal(parsed.searchParams.get("toc_review"), "0");
    assert.equal(parsed.searchParams.get("markdown_clean"), "1");
    assert.equal(parsed.searchParams.get("batch"), "1");
    assert.equal(parsed.searchParams.get("pause_at"), "chunks");
    assert.equal(
        uploadUrl({ fileName: "book.epub" }),
        "/admin/imports/upload?file_name=book.epub&toc_review=1&markdown_clean=1&batch=0",
    );

    const limited = new URL(
        uploadUrl({
            fileName: "book.epub",
            maxDocuments: 4,
            maxChunksPerDocument: 2,
        }),
        "https://example.test",
    );
    assert.equal(limited.searchParams.get("max_documents"), "4");
    assert.equal(limited.searchParams.get("max_chunks_per_document"), "2");
    assert.equal(parsePositiveIntegerOption("4"), 4);
    assert.equal(parsePositiveIntegerOption("04"), 4);
    assert.equal(parsePositiveIntegerOption("0"), null);
    assert.equal(parsePositiveIntegerOption("-1"), null);
    assert.equal(parsePositiveIntegerOption("1.5"), null);
    assert.equal(parsePositiveIntegerOption("abc"), null);
});

test("computes upload progress and parses responses", () => {
    assert.equal(uploadPercent(50, 200), 25);
    assert.equal(uploadPercent(300, 200), 100);
    assert.equal(uploadPercent(0, 0), 0);
    assert.deepEqual(parseUploadBody('{"data":{"id":"42"}}'), { data: { id: "42" } });
    assert.equal(parseUploadBody("not json"), null);

    assert.deepEqual(parseUploadResult({ status: 201, body: { data: { id: "42" } } }), {
        ok: true,
        importId: "42",
    });
    assert.deepEqual(
        parseUploadResult({
            status: 409,
            body: { reason: "duplicate_sha_import", existing_import: { id: "7" } },
        }),
        { ok: false, kind: "duplicate_import", importId: "7" },
    );
    assert.deepEqual(
        parseUploadResult({
            status: 409,
            body: { reason: "duplicate_sha_book", existing_book: { root_nanoid: "abc1234567", node_slug: "book" } },
        }),
        { ok: false, kind: "duplicate_book", rootNanoid: "abc1234567", nodeSlug: "book" },
    );
    assert.equal(parseUploadResult({ status: 403, body: null }).kind, "forbidden");
    assert.equal(parseUploadResult({ status: 413, body: null }).kind, "file_too_large");
    assert.equal(parseUploadResult({ status: 503, body: null }).kind, "storage_unavailable");
    assert.equal(parseUploadResult({ status: 500, body: null }).kind, "server_error");
});

test("the web upload endpoint requires an administrator session", async () => {
    const request = new Request("http://localhost/admin/imports/upload?file_name=book.epub", {
        method: "POST",
        headers: { "content-type": "application/epub+zip" },
    });

    const anonymous = await uploadPost({
        locals: {},
        request,
        url: new URL(request.url),
    });
    assert.equal(anonymous.status, 401);

    const nonAdmin = await uploadPost({
        locals: { user: { id: "user-1", is_admin: false } },
        request,
        url: new URL(request.url),
    });
    assert.equal(nonAdmin.status, 403);
    assert.equal((await nonAdmin.json()).reason, "forbidden");
});
