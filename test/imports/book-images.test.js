import assert from "node:assert/strict";
import test from "node:test";

import {
    bookImageObjectKey,
    resolveDocumentImageSource,
    validateBookImagePath,
} from "../../src/lib/server/book-images.js";
import { GET } from "../../src/routes/(private)/documents/[nanoid]/images/[...path]/+server.js";

test("rewrites local book image paths to the authenticated document route", () => {
    assert.equal(
        resolveDocumentImageSource("abc1234567", "images/chart one.png"),
        "/documents/abc1234567/images/chart%20one.png",
    );
    assert.equal(
        resolveDocumentImageSource("abc1234567", "./images/page-0001-1.png"),
        "/documents/abc1234567/images/page-0001-1.png",
    );
    assert.equal(resolveDocumentImageSource("abc1234567", "https://example.com/images/a.png"), null);
    assert.equal(resolveDocumentImageSource("abc1234567", "data:image/png;base64,abc"), null);
    assert.equal(resolveDocumentImageSource("abc1234567", "other/a.png"), null);
    assert.equal(resolveDocumentImageSource("abc1234567", "images/../secret.png"), null);
});

test("validates book image paths and builds the final object key", () => {
    assert.deepEqual(validateBookImagePath("images/chart.png"), {
        segments: ["images", "chart.png"],
        fileName: "chart.png",
        contentType: "image/png",
    });
    assert.equal(validateBookImagePath("../secret.png"), null);
    assert.equal(validateBookImagePath("images/file.svg"), null);
    assert.equal(bookImageObjectKey("abc-book", "chart.png"), "books/abc-book/markdown/images/chart.png");
});

test("the document image route requires an authenticated user", async () => {
    const response = await GET({
        locals: {},
        params: { nanoid: "abc1234567", path: "chart.png" },
        request: new Request("http://localhost/documents/abc1234567/images/chart.png"),
    });

    assert.equal(response.status, 401);
});
