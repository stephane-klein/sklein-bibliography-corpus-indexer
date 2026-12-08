import assert from "node:assert/strict";
import test from "node:test";
import { isPageSlug, pageKey, parsePageKey, parsePageSource, selectFooterPages } from "../src/lib/server/pages.js";

const page = (overrides) => ({
    slug: "about",
    lang: "en",
    title: "About",
    visibility: "public",
    footer: true,
    order: 0,
    ...overrides,
});

test("pageKey builds the language and slug path", () => {
    assert.equal(pageKey("fr", "a-propos"), "fr/a-propos.md");
});

test("parsePageKey accepts one language and one slug", () => {
    assert.deepEqual(parsePageKey("fr/a-propos.md"), { lang: "fr", slug: "a-propos" });
    assert.equal(parsePageKey("fr/a-propos.txt"), null);
    assert.equal(parsePageKey("fr/A-propos.md"), null);
    assert.equal(parsePageKey("fr/nested/about.md"), null);
    assert.equal(parsePageKey("about.md"), null);
});

test("parsePageSource reads the frontmatter and the Markdown body", () => {
    const source = `---
title: À propos
lang: fr
visibility: public
footer: true
order: 10
---

Texte de la page.
`;
    const parsed = parsePageSource("fr/a-propos.md", source);

    assert.equal(parsed.slug, "a-propos");
    assert.equal(parsed.lang, "fr");
    assert.equal(parsed.title, "À propos");
    assert.equal(parsed.visibility, "public");
    assert.equal(parsed.footer, true);
    assert.equal(parsed.order, 10);
    assert.equal(parsed.body.trim(), "Texte de la page.");
});

test("parsePageSource applies the footer and order defaults", () => {
    const source = `---
title: About
lang: en
visibility: authenticated
---

Body.
`;
    const parsed = parsePageSource("en/about.md", source);

    assert.equal(parsed.footer, false);
    assert.equal(parsed.order, 0);
    assert.equal(parsed.visibility, "authenticated");
});

test("parsePageSource rejects an invalid frontmatter", () => {
    assert.equal(parsePageSource("fr/a-propos.md", "Texte sans frontmatter."), null);
    assert.equal(parsePageSource("fr/a-propos.md", "---\ntitle: À propos\nlang: en\nvisibility: public\n---\n"), null);
    assert.equal(parsePageSource("fr/a-propos.md", "---\ntitle: À propos\nlang: fr\nvisibility: secret\n---\n"), null);
    assert.equal(parsePageSource("fr/a-propos.md", "---\nlang: fr\nvisibility: public\n---\n"), null);
});

test("selectFooterPages keeps one entry per slug and sorts by order", () => {
    const pages = [
        page({ slug: "about", lang: "en", title: "About", order: 20 }),
        page({ slug: "about", lang: "fr", title: "À propos", order: 10 }),
        page({ slug: "legal", lang: "fr", title: "Mentions légales", order: 30 }),
        page({ slug: "hidden", lang: "fr", title: "Hidden", footer: false }),
    ];

    const french = selectFooterPages(pages, "fr");

    assert.deepEqual(
        french.map((entry) => entry.slug),
        ["about", "legal"],
    );
    assert.equal(french[0].title, "À propos");
    assert.equal(selectFooterPages(pages, "en")[0].title, "About");
});

test("isPageSlug accepts lowercase single segments only", () => {
    assert.equal(isPageSlug("a-propos"), true);
    assert.equal(isPageSlug("../about"), false);
    assert.equal(isPageSlug("nested/about"), false);
    assert.equal(isPageSlug("About"), false);
    assert.equal(isPageSlug(""), false);
});
