import assert from "node:assert/strict";
import test from "node:test";

import {
    HOME_PAGE_COLLECTIONS,
    HOME_PAGE_DOCUMENTS,
    HOME_PAGE_DEFAULT,
    homePagePath,
    isHomePage,
} from "../src/lib/shared/home-page.js";

test("accepts only the supported home pages", () => {
    assert.equal(isHomePage(HOME_PAGE_COLLECTIONS), true);
    assert.equal(isHomePage(HOME_PAGE_DOCUMENTS), true);
    assert.equal(isHomePage("settings"), false);
    assert.equal(isHomePage(""), false);
    assert.equal(isHomePage(null), false);
    assert.equal(isHomePage(undefined), false);
});

test("maps a home page to its URL", () => {
    assert.equal(homePagePath(HOME_PAGE_COLLECTIONS), "/collections");
    assert.equal(homePagePath(HOME_PAGE_DOCUMENTS), "/documents");
});

test("falls back to collections for a missing or unknown home page", () => {
    assert.equal(HOME_PAGE_DEFAULT, HOME_PAGE_COLLECTIONS);
    assert.equal(homePagePath(null), "/collections");
    assert.equal(homePagePath(undefined), "/collections");
    assert.equal(homePagePath("settings"), "/collections");
});
