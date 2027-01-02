import assert from "node:assert/strict";
import test from "node:test";

import { buildCollectionCss } from "../scripts/collection-css.js";

test("scopes the collection utility rules to the collection body", async () => {
    const css = await buildCollectionCss();
    const marker = "/* layer: default */";
    const markerIndex = css.indexOf(marker);
    const prelude = css.slice(0, markerIndex);
    const utilities = css.slice(markerIndex);

    assert.match(utilities, /^\/\* layer: default \*\/\n@scope \(\.page-body\) \{\n/);
    assert.match(utilities, /\.flex-col\{flex-direction:column;?\}/);
    assert.match(utilities, /\n\}\n$/);
    assert.doesNotMatch(prelude, /\.flex-col\{/);
});
