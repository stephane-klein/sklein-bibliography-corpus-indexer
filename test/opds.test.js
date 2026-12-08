import assert from "node:assert/strict";
import test from "node:test";

import { parseBasicAuthorization } from "../src/lib/server/basic-auth.js";
import {
    OPDS_ACQUISITION_TYPE,
    booksPageUrl,
    buildBookEntry,
    buildFeed,
    buildNavigationEntry,
    escapeXml,
    formatLabel,
    latestUpdate,
    parsePage,
} from "../src/lib/server/opds.js";

function basic(email, password) {
    return `Basic ${Buffer.from(`${email}:${password}`, "utf8").toString("base64")}`;
}

test("parseBasicAuthorization reads an email and a password", () => {
    assert.deepEqual(parseBasicAuthorization(basic("alice@example.com", "correct horse battery staple")), {
        email: "alice@example.com",
        password: "correct horse battery staple",
    });
});

test("parseBasicAuthorization keeps colons in the password", () => {
    assert.deepEqual(parseBasicAuthorization(basic("alice@example.com", "pa:ss:word")), {
        email: "alice@example.com",
        password: "pa:ss:word",
    });
});

test("parseBasicAuthorization decodes UTF-8 credentials", () => {
    assert.deepEqual(parseBasicAuthorization(basic("émile@example.com", "mot de passe")), {
        email: "émile@example.com",
        password: "mot de passe",
    });
});

test("parseBasicAuthorization rejects other schemes and malformed values", () => {
    assert.equal(parseBasicAuthorization(null), null);
    assert.equal(parseBasicAuthorization("Bearer abc"), null);
    assert.equal(parseBasicAuthorization("Basic "), null);
    assert.equal(parseBasicAuthorization(`Basic ${Buffer.from("alice@example.com", "utf8").toString("base64")}`), null);
    assert.equal(parseBasicAuthorization(`Basic ${Buffer.from(":password", "utf8").toString("base64")}`), null);
});

test("escapeXml escapes text and attribute characters", () => {
    assert.equal(
        escapeXml(`Marks & Spencer <"quoted"> 'x'`),
        "Marks &amp; Spencer &lt;&quot;quoted&quot;&gt; &apos;x&apos;",
    );
});

test("formatLabel maps the two source formats", () => {
    assert.equal(formatLabel("application/epub+zip"), "EPUB");
    assert.equal(formatLabel("application/pdf"), "PDF");
    assert.equal(formatLabel("text/plain"), "File");
});

test("parsePage accepts only positive integers", () => {
    assert.equal(parsePage(null), 1);
    assert.equal(parsePage(""), 1);
    assert.equal(parsePage("0"), 1);
    assert.equal(parsePage("-2"), 1);
    assert.equal(parsePage("2.5"), 1);
    assert.equal(parsePage("3"), 3);
    assert.equal(parsePage("999999"), 10_000);
});

test("booksPageUrl leaves the first page without a query string", () => {
    assert.equal(booksPageUrl("https://corpus.example", 1), "https://corpus.example/opds/books");
    assert.equal(booksPageUrl("https://corpus.example", 2), "https://corpus.example/opds/books?page=2");
});

test("latestUpdate returns the most recent update, or now for an empty page", () => {
    assert.equal(
        latestUpdate([
            { updated_at: new Date("2026-01-01T00:00:00Z") },
            { updated_at: new Date("2026-03-01T00:00:00Z") },
        ]).toISOString(),
        "2026-03-01T00:00:00.000Z",
    );

    assert.ok(latestUpdate([]) instanceof Date);
});

test("buildFeed writes the navigation and acquisition links", () => {
    const feed = buildFeed({
        id: "urn:test:feed",
        title: "Books",
        updated: new Date("2026-12-07T12:00:00Z"),
        selfUrl: "https://corpus.example/opds/books",
        startUrl: "https://corpus.example/opds",
        nextUrl: "https://corpus.example/opds/books?page=2",
        kind: "acquisition",
        entries: [],
    });

    assert.match(feed, /<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom"/);
    assert.match(feed, /<title>Books<\/title>/);
    assert.match(feed, /<link rel="self" href="https:\/\/corpus\.example\/opds\/books"/);
    assert.match(feed, /<link rel="next" href="https:\/\/corpus\.example\/opds\/books\?page=2"/);
    assert.match(feed, new RegExp(OPDS_ACQUISITION_TYPE.replace(/[.+]/g, "\\$&")));
});

test("buildNavigationEntry points to a subsection", () => {
    const entry = buildNavigationEntry({
        id: "urn:test:books",
        title: "Books",
        updated: new Date("2026-12-07T12:00:00Z"),
        content: "EPUB and PDF books.",
        href: "https://corpus.example/opds/books",
    });

    assert.match(entry, /<link rel="subsection" href="https:\/\/corpus\.example\/opds\/books"/);
    assert.match(entry, /<content type="text">EPUB and PDF books\.<\/content>/);
});

test("buildBookEntry writes one acquisition link per format", () => {
    const entry = buildBookEntry({
        origin: "https://corpus.example",
        book: {
            nanoid: "nvc7w8p58n",
            title: "An Inquiry & Co",
            authors: ["Adam Smith", "M. Garnier"],
            language: "en",
            original_published_date: "1776",
            updated_at: new Date("2026-12-07T15:14:50Z"),
            files: [
                {
                    id: 1,
                    content_type: "application/epub+zip",
                    byte_size: "972105",
                },
                {
                    id: 2,
                    content_type: "application/pdf",
                    byte_size: "2048000",
                },
            ],
        },
    });

    assert.match(entry, /<title>An Inquiry &amp; Co<\/title>/);
    assert.match(entry, /<author><name>Adam Smith<\/name><\/author>/);
    assert.match(entry, /<dc:language>en<\/dc:language>/);
    assert.match(entry, /<dc:issued>1776<\/dc:issued>/);
    assert.match(entry, /title="EPUB"/);
    assert.match(entry, /title="PDF"/);
    assert.match(entry, /href="https:\/\/corpus\.example\/opds\/download\/1"/);
    assert.match(entry, /href="https:\/\/corpus\.example\/opds\/download\/2"/);
    assert.match(entry, /<content type="text">EPUB, PDF<\/content>/);
});
