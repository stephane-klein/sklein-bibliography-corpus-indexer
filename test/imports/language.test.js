import assert from "node:assert/strict";
import test from "node:test";

import { resolveImportLanguage, resolveImportLanguageWithFallback } from "../../src/lib/server/imports/language.js";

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

test("normalizes MARC 21 and ISO 639-2 codes for supported languages", () => {
    assert.equal(resolveImportLanguage("fre"), "fr");
    assert.equal(resolveImportLanguage("fra"), "fr");
    assert.equal(resolveImportLanguage("FRE"), "fr");
    assert.equal(resolveImportLanguage("fre-FR"), "fr");
    assert.equal(resolveImportLanguage("eng"), "en");
    assert.equal(resolveImportLanguage("ENG"), "en");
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
    assert.throws(() => resolveImportLanguage("ger"), /Unsupported source language "ger" \(supported: fr, en\)/);
    assert.throws(() => resolveImportLanguage("nld"), /Unsupported source language "nld"/);
});

test("uses the Open Library language only when the source language is missing or unsupported", () => {
    assert.equal(resolveImportLanguageWithFallback("fr-FR", "en"), "fr");
    assert.equal(resolveImportLanguageWithFallback("nl-NL", "en"), "en");
    assert.equal(resolveImportLanguageWithFallback("", "fr"), "fr");
    assert.equal(resolveImportLanguageWithFallback(null, "en-US"), "en");
    assert.equal(resolveImportLanguageWithFallback("", null), null);
    assert.equal(resolveImportLanguageWithFallback("fre", "en"), "fr");
    assert.equal(resolveImportLanguageWithFallback("", "fre"), "fr");
    assert.equal(resolveImportLanguageWithFallback("", "eng"), "en");
    assert.throws(
        () => resolveImportLanguageWithFallback("nl-NL", "nl"),
        /Unsupported source language "nl-NL" \(supported: fr, en\)/,
    );
    assert.throws(
        () => resolveImportLanguageWithFallback("nl-NL", null),
        /Unsupported source language "nl-NL" \(supported: fr, en\)/,
    );
});
