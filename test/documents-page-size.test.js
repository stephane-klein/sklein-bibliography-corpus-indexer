import assert from "node:assert/strict";
import test from "node:test";

import {
    DOCUMENTS_PAGE_SIZE_AUTO,
    DOCUMENTS_PAGE_SIZE_DEFAULT,
    DOCUMENTS_PAGE_SIZE_MAX,
    DOCUMENTS_PAGE_SIZE_MIN,
    DOCUMENTS_PAGE_SIZE_OPTIONS,
    clampDocumentsPageSize,
    normalizeDocumentsPageSizePreference,
} from "../src/lib/shared/documents-page-size.js";

test("uses the default when the page size is missing or invalid", () => {
    assert.equal(clampDocumentsPageSize(undefined), DOCUMENTS_PAGE_SIZE_DEFAULT);
    assert.equal(clampDocumentsPageSize(null), DOCUMENTS_PAGE_SIZE_DEFAULT);
    assert.equal(clampDocumentsPageSize(""), DOCUMENTS_PAGE_SIZE_DEFAULT);
    assert.equal(clampDocumentsPageSize("not-a-number"), DOCUMENTS_PAGE_SIZE_DEFAULT);
    assert.equal(clampDocumentsPageSize("4.5"), DOCUMENTS_PAGE_SIZE_DEFAULT);
    assert.equal(clampDocumentsPageSize("6abc"), DOCUMENTS_PAGE_SIZE_DEFAULT);
    assert.equal(clampDocumentsPageSize(4.5), DOCUMENTS_PAGE_SIZE_DEFAULT);
});

test("keeps a valid page size", () => {
    assert.equal(clampDocumentsPageSize("25"), 25);
    assert.equal(clampDocumentsPageSize(50), 50);
});

test("clamps the page size to the allowed range", () => {
    assert.equal(clampDocumentsPageSize("0"), DOCUMENTS_PAGE_SIZE_MIN);
    assert.equal(clampDocumentsPageSize("-3"), DOCUMENTS_PAGE_SIZE_MIN);
    assert.equal(clampDocumentsPageSize("6"), DOCUMENTS_PAGE_SIZE_MIN);
    assert.equal(clampDocumentsPageSize("24"), DOCUMENTS_PAGE_SIZE_MIN);
    assert.equal(clampDocumentsPageSize("25"), DOCUMENTS_PAGE_SIZE_MIN);
    assert.equal(clampDocumentsPageSize("999"), DOCUMENTS_PAGE_SIZE_MAX);
});

test("normalizes the stored page size preference", () => {
    assert.equal(normalizeDocumentsPageSizePreference(undefined), DOCUMENTS_PAGE_SIZE_AUTO);
    assert.equal(normalizeDocumentsPageSizePreference(null), DOCUMENTS_PAGE_SIZE_AUTO);
    assert.equal(normalizeDocumentsPageSizePreference(""), DOCUMENTS_PAGE_SIZE_AUTO);
    assert.equal(normalizeDocumentsPageSizePreference("auto"), DOCUMENTS_PAGE_SIZE_AUTO);
    assert.equal(normalizeDocumentsPageSizePreference("30"), DOCUMENTS_PAGE_SIZE_AUTO);

    for (const option of DOCUMENTS_PAGE_SIZE_OPTIONS) {
        assert.equal(normalizeDocumentsPageSizePreference(String(option)), String(option));
        assert.equal(normalizeDocumentsPageSizePreference(option), String(option));
    }
});
