import assert from "node:assert/strict";
import test from "node:test";
import {
    buildFooterNav,
    buildPagesCache,
    canReadContentAsset,
    findAssetInCache,
    findPageInCache,
    findSlideshowInCache,
    isPageSlug,
    isPagesCacheFresh,
    pageKey,
    parseAssetKey,
    parseContentKey,
    parseContentSource,
    parseFooterManifest,
    parsePageKey,
    parsePageSource,
    parseSlideshowSource,
    resolveContentImage,
} from "../src/lib/server/pages.js";

const page = (overrides) => ({
    slug: "about",
    lang: "en",
    title: "About",
    visibility: "public",
    ...overrides,
});

const labels = {
    stats: "Statistics",
    mcp: "MCP",
    opds: "OPDS",
    apiReference: "API Reference",
};

const slideshow = (overrides) => ({
    key: "en/about/slides.md",
    slug: "about",
    lang: "en",
    title: "About slides",
    page: "about",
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

test("parseAssetKey accepts supported images in a document folder", () => {
    assert.deepEqual(parseAssetKey("fr/about/photo.png"), {
        key: "fr/about/photo.png",
        lang: "fr",
        slug: "about",
        fileName: "photo.png",
        contentType: "image/png",
    });
    assert.equal(parseAssetKey("fr/about/photo.jpeg").contentType, "image/jpeg");
    assert.equal(parseAssetKey("fr/about/photo.jpg").contentType, "image/jpeg");
    assert.equal(parseAssetKey("fr/about/photo.webp").contentType, "image/webp");
    assert.equal(parseAssetKey("fr/about/photo.gif").contentType, "image/gif");
    assert.equal(parseAssetKey("fr/about/photo.avif").contentType, "image/avif");
    assert.equal(parseAssetKey("fr/about/slides.md"), null);
    assert.equal(parseAssetKey("fr/about/photo.svg"), null);
    assert.equal(parseAssetKey("fr/about/icons/photo.png"), null);
    assert.equal(parseAssetKey("fr/about/Photo.PNG"), null);
    assert.equal(parseAssetKey("xx/about/photo.png"), null);
});

test("resolveContentImage maps relative image names to media URLs", () => {
    assert.deepEqual(resolveContentImage("fr/about.md", "photo.png"), {
        key: "fr/about/photo.png",
        url: "/media/fr/about/photo.png",
    });
    assert.deepEqual(resolveContentImage("fr/about.md", "./photo.png"), {
        key: "fr/about/photo.png",
        url: "/media/fr/about/photo.png",
    });
    assert.deepEqual(resolveContentImage("fr/about/slides.md", "photo.png"), {
        key: "fr/about/photo.png",
        url: "/media/fr/about/photo.png",
    });
    assert.deepEqual(resolveContentImage("fr/talk.md", "photo.png"), {
        key: "fr/talk/photo.png",
        url: "/media/fr/talk/photo.png",
    });
    assert.equal(resolveContentImage("fr/about.md", "https://example.com/photo.png"), null);
    assert.equal(resolveContentImage("fr/about.md", "data:image/png;base64,AAAA"), null);
    assert.equal(resolveContentImage("fr/about.md", "../photo.png"), null);
    assert.equal(resolveContentImage("fr/about.md", "icons/photo.png"), null);
    assert.equal(resolveContentImage("fr/about.md", "photo.svg"), null);
});

test("parsePageSource reads the frontmatter and the Markdown body", () => {
    const source = `---
title: À propos
lang: fr
visibility: public
---

Texte de la page.
`;
    const parsed = parsePageSource("fr/a-propos.md", source);

    assert.equal(parsed.slug, "a-propos");
    assert.equal(parsed.lang, "fr");
    assert.equal(parsed.title, "À propos");
    assert.equal(parsed.visibility, "public");
    assert.equal(parsed.body.trim(), "Texte de la page.");
});

test("parsePageSource ignores legacy footer and order fields", () => {
    const source = `---
title: About
lang: en
visibility: authenticated
footer: true
order: 10
---

Body.
`;
    const parsed = parsePageSource("en/about.md", source);

    assert.equal(parsed.visibility, "authenticated");
    assert.equal(parsed.footer, undefined);
    assert.equal(parsed.order, undefined);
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

test("parsePageSource enables the table of contents by default and reads toc", () => {
    const pageWith = (extra = "") => `---\ntitle: About\nlang: en\nvisibility: public\n${extra}\n---\n\nBody.\n`;

    assert.equal(parsePageSource("en/about.md", pageWith()).toc, true);
    assert.equal(parsePageSource("en/about.md", pageWith("toc: true")).toc, true);
    assert.equal(parsePageSource("en/about.md", pageWith("toc: false")).toc, false);
});

test("parsePageSource rejects a toc that is not a boolean", () => {
    const pageWith = (field) => `---\ntitle: About\nlang: en\nvisibility: public\n${field}\n---\n\nBody.\n`;

    assert.equal(parsePageSource("en/about.md", pageWith('toc: "false"')), null);
    assert.equal(parsePageSource("en/about.md", pageWith("toc: 0")), null);
});

test("parsePageSource reads the optional slideshow slug", () => {
    const source = `---
title: Confidentialité
lang: fr
visibility: public
slides: privacy
---

Body.
`;
    const parsed = parsePageSource("fr/privacy.md", source);

    assert.equal(parsed.slides, "privacy");
    assert.equal(parsePageSource("fr/privacy.md", source.replace("slides: privacy\n", "")).slides, null);
});

test("parsePageSource rejects an invalid slideshow slug", () => {
    const source = `---
title: Confidentialité
lang: fr
visibility: public
slides: "Not Valid"
---

Body.
`;

    assert.equal(parsePageSource("fr/privacy.md", source), null);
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

test("parseFooterManifest reads an ordered list of items", () => {
    const manifest = parseFooterManifest(`items:
  - page:about
  - mcp
  - api-reference
`);

    assert.deepEqual(manifest, { items: ["page:about", "mcp", "api-reference"] });
});

test("parseFooterManifest rejects an invalid document", () => {
    assert.equal(parseFooterManifest(""), null);
    assert.equal(parseFooterManifest("items: mcp"), null);
    assert.equal(parseFooterManifest("items: [mcp, 12]"), null);
    assert.equal(parseFooterManifest("- mcp"), null);
    assert.equal(parseFooterManifest('items:\n  - ""'), null);
    assert.equal(parseFooterManifest("items: [mcp"), null);
});

test("buildFooterNav uses the default order when no manifest exists", () => {
    const pages = [
        page({ slug: "legal", lang: "fr", title: "Mentions légales" }),
        page({ slug: "about", lang: "en", title: "About" }),
        page({ slug: "about", lang: "fr", title: "À propos" }),
    ];

    const french = buildFooterNav({ pages, locale: "fr", labels, warn: () => {} });

    assert.deepEqual(
        french.map((entry) => entry.key),
        ["page:about", "page:legal", "mcp", "opds", "api-reference"],
    );
    assert.equal(french[0].label, "À propos");
    assert.equal(french[0].href, "/about/");
});

test("buildFooterNav puts stats before MCP only for a signed-in visitor", () => {
    const signedIn = buildFooterNav({
        pages: [],
        locale: "en",
        isAuthenticated: true,
        labels,
        warn: () => {},
    });
    const anonymous = buildFooterNav({ pages: [], locale: "en", labels, warn: () => {} });

    assert.deepEqual(
        signedIn.map((entry) => entry.key),
        ["stats", "mcp", "opds", "api-reference"],
    );
    assert.deepEqual(
        anonymous.map((entry) => entry.key),
        ["mcp", "opds", "api-reference"],
    );
});

test("buildFooterNav follows the manifest order", () => {
    const pages = [
        page({ slug: "about", lang: "en", title: "About" }),
        page({ slug: "privacy", lang: "en", title: "Privacy" }),
    ];
    const nav = buildFooterNav({
        pages,
        footerItems: ["page:privacy", "mcp", "page:about", "opds", "api-reference", "stats"],
        locale: "en",
        isAuthenticated: true,
        labels,
        warn: () => {},
    });

    assert.deepEqual(
        nav.map((entry) => entry.key),
        ["page:privacy", "mcp", "page:about", "opds", "api-reference", "stats"],
    );
});

test("buildFooterNav skips duplicates, unknown entries and missing pages with a warning", () => {
    const warnings = [];
    const nav = buildFooterNav({
        pages: [page({ slug: "about", lang: "en", title: "About" })],
        footerItems: ["mcp", "mcp", "unknown", "page:missing", "page:not valid", "opds"],
        locale: "en",
        labels,
        warn: (info, message) => warnings.push({ info, message }),
    });

    assert.deepEqual(
        nav.map((entry) => entry.key),
        ["mcp", "opds"],
    );
    assert.equal(warnings.length, 4);
});

test("buildFooterNav hides stats from anonymous visitors even when listed", () => {
    const nav = buildFooterNav({
        pages: [],
        footerItems: ["stats", "mcp"],
        locale: "en",
        labels,
        warn: () => {},
    });

    assert.deepEqual(
        nav.map((entry) => entry.key),
        ["mcp"],
    );
});

test("buildPagesCache indexes pages and slideshows", () => {
    const entry = buildPagesCache(
        [page({ key: "en/about.md" }), page({ key: "fr/about.md", lang: "fr" })],
        [slideshow({ key: "en/about/slides.md" })],
        ["mcp"],
    );

    assert.equal(entry.byKey.get("en/about.md").lang, "en");
    assert.equal(entry.byKey.get("fr/about.md").lang, "fr");
    assert.equal(entry.slideshowByKey.get("en/about").slug, "about");
    assert.deepEqual(entry.footerItems, ["mcp"]);
});

test("buildPagesCache keeps public access when any referencing document is public", () => {
    const entry = buildPagesCache(
        [
            page({
                key: "en/about.md",
                assetKeys: ["en/about/shared.png", "en/about/public.png"],
            }),
        ],
        [
            slideshow({
                key: "en/about/slides.md",
                assetKeys: ["en/about/shared.png", "en/about/private.png"],
                visibility: "authenticated",
            }),
        ],
    );

    assert.deepEqual(findAssetInCache(entry, "en/about/shared.png"), {
        key: "en/about/shared.png",
        contentType: "image/png",
        visibility: "public",
    });
    assert.equal(findAssetInCache(entry, "en/about/public.png").visibility, "public");
    assert.equal(findAssetInCache(entry, "en/about/private.png").visibility, "authenticated");
    assert.equal(findAssetInCache(entry, "en/about/missing.png"), null);
    assert.equal(findAssetInCache(entry, "en/about/slides.md"), null);
});

test("canReadContentAsset requires a signed-in visitor for authenticated images", () => {
    assert.equal(canReadContentAsset({ visibility: "public" }, false), true);
    assert.equal(canReadContentAsset({ visibility: "authenticated" }, false), false);
    assert.equal(canReadContentAsset({ visibility: "authenticated" }, true), true);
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
    const entry = buildPagesCache([], [], null, now);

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
