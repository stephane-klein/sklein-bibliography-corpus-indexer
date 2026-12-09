import assert from "node:assert/strict";
import test from "node:test";

import { collectionBodyText } from "../src/lib/server/mcp/collection-text.js";

test("converts the body to text without upper-casing headings", () => {
    const text = collectionBodyText("<h2>Pourquoi ce regroupement</h2><p>Un texte.</p>");

    assert.match(text, /Pourquoi ce regroupement/);
    assert.match(text, /Un texte\./);
});

test("drops scripts and styles", () => {
    const text = collectionBodyText("<p>Keep</p><script>drop()</script><style>p{}</style>");

    assert.match(text, /Keep/);
    assert.doesNotMatch(text, /drop\(\)/);
    assert.doesNotMatch(text, /p\{\}/);
});
