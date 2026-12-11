import assert from "node:assert/strict";
import test from "node:test";
import {
    buildPagesCache,
    findPageInCache,
    findSlideshowInCache,
    isPageSlug,
    isPagesCacheFresh,
    pageKey,
    parseContentKey,
    parseContentSource,
    parsePageKey,
    parsePageSource,
    parseSlideshowSource,
    selectFooterPages,
    selectFooterSlideshows,
} from "../src/lib/server/pages.js";

const page = (overrides) => ({
    slug: "about",
    lang: "en",
    title: "About",
    visibility: "public",
    footer: true,
    order: 0,
    ...overrides,
});

const slideshow = (overrides) => ({
    key: "en/about/slides.md",
    slug: "about",
    lang: "en",
    title: "About slides",
    page: "about",
    order: 0,
    visibility: "public",
    returnUrl: null,
    body: "## Slide\n\nText.",
    ...overrides,
});

const slideSource = ({
    lang = "en",
    slug = "foobar",
    extra = "",
    body = "## Slide one\n\nText.\n\n---\n\n## Slide two\n\nText.",
} = {}) =>
    `---
type: slide
slug: ${slug}
title: About slides
lang: ${lang}
${extra}
---

${body}
`;

test("pageKey builds the language and slug path", () => {
    assert.equal(pageKey("fr", "a-propos"), "fr/a-propos.md");
});

test("parsePageKey accepts one flat language and slug", () => {
    assert.deepEqual(parsePageKey("fr/a-propos.md"), { lang: "fr", slug: "a-propos" });
    assert.equal(parsePageKey("fr/a-propos/slides.md"), null);
    assert.equal(parsePageKey("fr/a-propos.txt"), null);
    assert.equal(parsePageKey("fr/A-propos.md"), null);
    assert.equal(parsePageKey("about.md"), null);
});

test("parseContentKey recognises flat documents and attached slideshows", () => {
    assert.deepEqual(parseContentKey("fr/a-propos.md"), {
        kind: "flat",
        lang: "fr",
        slug: "a-propos",
    });
    assert.deepEqual(parseContentKey("fr/a-propos/slides.md"), {
        kind: "attached-slideshow",
        lang: "fr",
        slug: "a-propos",
    });
    assert.equal(parseContentKey("fr/a-propos/other.md"), null);
    assert.equal(parseContentKey("fr/a-propos/slides.txt"), null);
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

test("parsePageSource reads the optional author, date and reading time", () => {
    const source = `---
title: À propos
lang: fr
visibility: public
author: Stéphane Klein
published_at: 2026-12-08
reading_minutes: 4
---

Texte de la page.
`;
    const parsed = parsePageSource("fr/a-propos.md", source);

    assert.equal(parsed.author, "Stéphane Klein");
    assert.equal(parsed.publishedAt, "2026-12-08");
    assert.equal(parsed.readingMinutes, 4);
});

test("parsePageSource leaves the optional author fields null", () => {
    const source = `---
title: About
lang: en
visibility: public
---

Body.
`;
    const parsed = parsePageSource("en/about.md", source);

    assert.equal(parsed.author, null);
    assert.equal(parsed.publishedAt, null);
    assert.equal(parsed.readingMinutes, null);
});

test("parsePageSource rejects an empty author, an invalid day or a bad reading time", () => {
    const pageWith = (field) => `---\ntitle: About\nlang: en\nvisibility: public\n${field}\n---\n\nBody.\n`;

    assert.equal(parsePageSource("en/about.md", pageWith('author: ""')), null);
    assert.equal(parsePageSource("en/about.md", pageWith("published_at: 2026-02-31")), null);
    assert.equal(parsePageSource("en/about.md", pageWith("published_at: 2026-12-08T10:00:00Z")), null);
    assert.equal(parsePageSource("en/about.md", pageWith("reading_minutes: 0")), null);
    assert.equal(parsePageSource("en/about.md", pageWith('reading_minutes: "4"')), null);
});

test("parsePageSource rejects an invalid frontmatter", () => {
    assert.equal(parsePageSource("fr/a-propos.md", "Texte sans frontmatter."), null);
    assert.equal(parsePageSource("fr/a-propos.md", "---\ntitle: À propos\nlang: en\nvisibility: public\n---\n"), null);
    assert.equal(parsePageSource("fr/a-propos.md", "---\ntitle: À propos\nlang: fr\nvisibility: secret\n---\n"), null);
    assert.equal(parsePageSource("fr/a-propos.md", "---\nlang: fr\nvisibility: public\n---\n"), null);
});

test("parsePageSource refuses a document whose frontmatter says slide", () => {
    assert.equal(parsePageSource("en/about.md", slideSource()), null);
});

test("parseContentSource reads a flat page when type is page or absent", () => {
    const withoutType = `---\ntitle: About\nlang: en\nvisibility: public\n---\n\nBody.\n`;
    const explicitPage = `---\ntype: page\ntitle: About\nlang: en\nvisibility: public\n---\n\nBody.\n`;

    assert.equal(parseContentSource("en/about.md", withoutType).kind, "page");
    assert.equal(parseContentSource("en/about.md", explicitPage).kind, "page");
});

test("parseContentSource reads a flat slide and keeps its optional page", () => {
    const free = parseContentSource("en/foobar.md", slideSource());
    const attached = parseContentSource("en/foobar.md", slideSource({ extra: "page: about" }));

    assert.equal(free.kind, "slideshow");
    assert.equal(free.value.slug, "foobar");
    assert.equal(free.value.page, null);
    assert.equal(attached.value.page, "about");
});

test("parseContentSource attaches a nested slides.md to its folder", () => {
    const parsed = parseContentSource("fr/a-propos/slides.md", slideSource({ lang: "fr", slug: "a-propos" }));

    assert.equal(parsed.kind, "slideshow");
    assert.equal(parsed.value.slug, "a-propos");
    assert.equal(parsed.value.page, "a-propos");
});

test("parseContentSource uses the frontmatter slug, not the key", () => {
    const parsed = parseContentSource("fr/a-propos/slides.md", slideSource({ lang: "fr", slug: "presentation" }));

    assert.equal(parsed.value.slug, "presentation");
    assert.equal(parsed.value.page, "a-propos");
});

test("parseContentSource requires a valid slug", () => {
    const withoutSlug = `---\ntype: slide\ntitle: About slides\nlang: en\n---\n\n## Slide\n\nText.\n`;

    assert.equal(parseContentSource("en/foobar.md", withoutSlug), null);
    assert.equal(parseContentSource("en/foobar.md", slideSource({ slug: "Not Valid" })), null);
});

test("parseContentSource refuses a nested slides.md that is not type slide", () => {
    const source = `---\ntitle: À propos\nlang: fr\nvisibility: public\n---\n\nBody.\n`;

    assert.equal(parseContentSource("fr/a-propos/slides.md", source), null);
});

test("parseContentSource refuses a nested slides.md with a conflicting page", () => {
    assert.equal(
        parseContentSource(
            "fr/a-propos/slides.md",
            slideSource({ lang: "fr", slug: "a-propos", extra: "page: autre" }),
        ),
        null,
    );
});

test("parseContentSource refuses a slide with an empty body or a bad return URL", () => {
    assert.equal(parseContentSource("en/foobar.md", slideSource({ body: "   " })), null);
    assert.equal(parseContentSource("en/foobar.md", slideSource({ extra: "return_url: https://example.com/" })), null);
});

test("parseSlideshowSource reads a flat slide and returns its return URL", () => {
    const parsed = parseSlideshowSource("en/foobar.md", slideSource({ extra: "return_url: /about/" }));

    assert.equal(parsed.slug, "foobar");
    assert.equal(parsed.returnUrl, "/about/");
    assert.equal(parsed.visibility, "public");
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

test("selectFooterSlideshows keeps one entry per page and sorts by order", () => {
    const slideshows = [
        slideshow({ slug: "one", page: "about", title: "One", order: 20 }),
        slideshow({ slug: "two", page: "legal", title: "Two", order: 10 }),
        slideshow({ slug: "free", page: null, title: "Free", order: 0 }),
        slideshow({ slug: "hidden", page: "about", visibility: "authenticated", order: 1 }),
    ];

    const selected = selectFooterSlideshows(slideshows, "en");

    assert.deepEqual(
        selected.map((entry) => entry.slug),
        ["two", "one"],
    );
    assert.equal(selectFooterSlideshows(slideshows, "en", { authenticated: true })[0].slug, "hidden");
});

test("selectFooterSlideshows prefers the current language for the same page", () => {
    const slideshows = [
        slideshow({ slug: "about-en", lang: "en", page: "about", order: 10 }),
        slideshow({ slug: "about-fr", lang: "fr", page: "about", order: 20 }),
    ];

    assert.equal(selectFooterSlideshows(slideshows, "fr")[0].slug, "about-fr");
    assert.equal(selectFooterSlideshows(slideshows, "en")[0].slug, "about-en");
});

test("buildPagesCache indexes pages and slideshows", () => {
    const entry = buildPagesCache(
        [page({ key: "en/about.md" }), page({ key: "fr/about.md", lang: "fr" })],
        [slideshow({ key: "en/about/slides.md" })],
    );

    assert.equal(entry.byKey.get("en/about.md").lang, "en");
    assert.equal(entry.byKey.get("fr/about.md").lang, "fr");
    assert.equal(entry.slideshowByKey.get("en/about").slug, "about");
});

test("findPageInCache prefers the current language and falls back", () => {
    const entry = buildPagesCache([
        page({ key: "en/about.md", slug: "about", lang: "en", title: "About" }),
        page({ key: "fr/about.md", slug: "about", lang: "fr", title: "À propos" }),
        page({ key: "en/colophon.md", slug: "colophon", lang: "en", title: "Colophon" }),
    ]);

    assert.equal(findPageInCache(entry, "about", "fr").title, "À propos");
    assert.equal(findPageInCache(entry, "about", "en").title, "About");
    assert.equal(findPageInCache(entry, "colophon", "fr").title, "Colophon");
    assert.equal(findPageInCache(entry, "missing", "fr"), null);
    assert.equal(findPageInCache(entry, "../about", "fr"), null);
});

test("findSlideshowInCache prefers the current language and falls back", () => {
    const entry = buildPagesCache(
        [],
        [
            slideshow({ key: "en/about/slides.md", slug: "about", lang: "en", title: "About slides" }),
            slideshow({ key: "fr/a-propos/slides.md", slug: "a-propos", lang: "fr", title: "Diaporama" }),
        ],
    );

    assert.equal(findSlideshowInCache(entry, "about", "fr").title, "About slides");
    assert.equal(findSlideshowInCache(entry, "a-propos", "en").title, "Diaporama");
    assert.equal(findSlideshowInCache(entry, "missing", "en"), null);
    assert.equal(findSlideshowInCache(entry, "../about", "en"), null);
});

test("isPagesCacheFresh expires after 24 hours", () => {
    const now = Date.now();
    const entry = buildPagesCache([], [], now);

    assert.equal(isPagesCacheFresh(entry, now + 1000), true);
    assert.equal(isPagesCacheFresh(entry, now + 24 * 60 * 60 * 1000), false);
    assert.equal(isPagesCacheFresh(null, now), false);
});

test("isPageSlug accepts lowercase single segments only", () => {
    assert.equal(isPageSlug("a-propos"), true);
    assert.equal(isPageSlug("../about"), false);
    assert.equal(isPageSlug("nested/about"), false);
    assert.equal(isPageSlug("About"), false);
    assert.equal(isPageSlug(""), false);
});
