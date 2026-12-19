import assert from "node:assert/strict";
import test from "node:test";

import { isCurrentPath } from "../src/lib/shared/nav.js";

test("the exact path is current", () => {
    assert.equal(isCurrentPath("/collections", "/collections"), true);
});

test("a child page keeps its section current", () => {
    assert.equal(isCurrentPath("/collections/abc123/edit", "/collections"), true);
});

test("a longer segment is not the same section", () => {
    assert.equal(isCurrentPath("/collections-old", "/collections"), false);
});

test("the account section covers every my page", () => {
    assert.equal(isCurrentPath("/my/preference", "/my"), true);
    assert.equal(isCurrentPath("/myprofile", "/my"), false);
});
