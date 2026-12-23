import assert from "node:assert/strict";
import test from "node:test";

import { resolveImportLanguage } from "../../src/lib/server/imports/language.js";

test("normalizes supported source language tags", () => {
    assert.equal(resolveImportLanguage("fr"), "fr");
    assert.equal(resolveImportLanguage("fr-FR"), "fr");
    assert.equal(resolveImportLanguage("fr_CA"), "fr");
    assert.equal(resolveImportLanguage("FR"), "fr");
    assert.equal(resolveImportLanguage("en"), "en");
    assert.equal(resolveImportLanguage("en-US"), "en");
    assert.equal(resolveImportLanguage("EN-GB"), "en");
    assert.equal(resolveImportLanguage("  en-US  "), "en");
});

test("returns null when source metadata has no language", () => {
    assert.equal(resolveImportLanguage(""), null);
    assert.equal(resolveImportLanguage("   "), null);
    assert.equal(resolveImportLanguage(undefined), null);
    assert.equal(resolveImportLanguage(null), null);
});

test("rejects unsupported source languages with a clear message", () => {
    assert.throws(() => resolveImportLanguage("nl-NL"), /Unsupported source language "nl-NL" \(supported: fr, en\)/);
    assert.throws(() => resolveImportLanguage("de"), /Unsupported source language "de"/);
});
