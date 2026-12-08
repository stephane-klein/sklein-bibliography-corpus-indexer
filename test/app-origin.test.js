import assert from "node:assert/strict";
import test from "node:test";

import { getAppOrigin } from "../src/lib/server/app-origin.js";

test("reads SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN", () => {
    assert.equal(
        getAppOrigin({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN: "https://app.example.com" }),
        "https://app.example.com",
    );
});

test("falls back to the local development origin", () => {
    assert.equal(getAppOrigin({}), "http://localhost:5173");
});

test("normalizes the configured origin", () => {
    assert.equal(
        getAppOrigin({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN: "https://app.example.com/path/" }),
        "https://app.example.com",
    );
});
