import assert from "node:assert/strict";
import test from "node:test";

import { annotateToc } from "../../src/lib/server/imports/readers/toc.js";
import {
    TOC_REVIEW_PROMPT_VERSION,
    TOC_REVIEW_SCHEMA_NAME,
    buildTocReviewPrompt,
    isTruncatedTocReviewResponse,
    listTocEntries,
    parseTocReviewText,
    tocReviewStats,
    truncatedTocReviewError,
    validateTocReviewOutput,
} from "../../src/lib/server/imports/toc-review.js";
import { NonRetryableJobError } from "../../src/lib/server/jobs/errors.js";

const RAW_TOC = [
    {
        title: "Chapter 1",
        slug: "01-chapter-1",
        path: "01-chapter-1",
        href: "book.xhtml#p0001",
        children: [
            {
                title: "Section 1.1",
                slug: "01-section-1-1",
                path: "01-chapter-1/01-section-1-1",
                href: "book.xhtml#p0002",
            },
        ],
    },
    {
        title: "Chapter 2",
        slug: "02-chapter-2",
        path: "02-chapter-2",
        href: "book.xhtml#p0003",
    },
];

test("lists TOC entries in pre-order with sequential ids and depths", () => {
    const entries = listTocEntries(RAW_TOC);

    assert.deepEqual(
        entries.map(({ id, title, depth }) => ({ id, title, depth })),
        [
            { id: "e0", title: "Chapter 1", depth: 1 },
            { id: "e1", title: "Section 1.1", depth: 2 },
            { id: "e2", title: "Chapter 2", depth: 1 },
        ],
    );
    assert.equal(entries[0].entry.slug, "01-chapter-1");
});

test("ignores raw TOC entries without a title and hoists their children", () => {
    const toc = [
        {
            title: "Part",
            href: "part.xhtml",
            children: [
                {
                    title: "   ",
                    href: "",
                    children: [{ title: "Chapter 1", href: "chapter-1.xhtml" }],
                },
                { title: "", href: "" },
            ],
        },
        {
            title: "",
            href: "",
            children: [{ title: "Chapter 2", href: "chapter-2.xhtml" }],
        },
        { title: "", href: "" },
    ];

    const entries = listTocEntries(toc);
    assert.deepEqual(
        entries.map(({ id, title, depth }) => ({ id, title, depth })),
        [
            { id: "e0", title: "Part", depth: 1 },
            { id: "e1", title: "Chapter 1", depth: 2 },
            { id: "e2", title: "Chapter 2", depth: 1 },
        ],
    );
    assert.equal(JSON.parse(buildTocReviewPrompt({ bookTitle: "Book", toc }).messages[1].content).entries.length, 3);

    const reviewed = validateTocReviewOutput(
        {
            entries: [
                { id: "e0", title: "Part", depth: 1 },
                { id: "e1", title: "Chapter 1", depth: 2 },
                { id: "e2", title: "Chapter 2", depth: 1 },
            ],
        },
        toc,
    );
    assert.equal(reviewed.length, 2);
    assert.equal(reviewed[0].children[0].title, "Chapter 1");
    assert.equal(reviewed[1].title, "Chapter 2");
    assert.deepEqual(tocReviewStats({ rawToc: toc, reviewedToc: reviewed }), {
        entries_raw: 3,
        entries_reviewed: 3,
        changed_titles: 0,
        changed_depths: 0,
    });

    assert.deepEqual(annotateToc(toc), [
        {
            title: "Part",
            slug: "1-part",
            path: "1-part",
            href: "part.xhtml",
            children: [
                {
                    title: "Chapter 1",
                    slug: "1-chapter-1",
                    path: "1-part/1-chapter-1",
                    href: "chapter-1.xhtml",
                },
            ],
        },
        {
            title: "Chapter 2",
            slug: "2-chapter-2",
            path: "2-chapter-2",
            href: "chapter-2.xhtml",
        },
    ]);
});

test("builds a strict JSON schema prompt without slugs or hrefs", () => {
    const prompt = buildTocReviewPrompt({ bookTitle: "A Book", toc: RAW_TOC });
    const userPayload = JSON.parse(prompt.messages[1].content);

    assert.equal(prompt.messages[0].role, "system");
    assert.equal(prompt.messages[1].role, "user");
    assert.deepEqual(userPayload, {
        title: "A Book",
        entries: [
            { id: "e0", title: "Chapter 1", depth: 1 },
            { id: "e1", title: "Section 1.1", depth: 2 },
            { id: "e2", title: "Chapter 2", depth: 1 },
        ],
    });
    assert.equal(prompt.responseFormat.type, "json_schema");
    assert.equal(prompt.responseFormat.json_schema.name, TOC_REVIEW_SCHEMA_NAME);
    assert.equal(prompt.responseFormat.json_schema.strict, true);
    assert.deepEqual(prompt.responseFormat.json_schema.schema.required, ["entries"]);
    assert.equal(prompt.responseFormat.json_schema.schema.properties.entries.items.properties.depth.maximum, 6);
    assert.equal(prompt.maxTokens, 16_384);
    assert.equal(TOC_REVIEW_PROMPT_VERSION, "toc-review-v1");
});

test("sizes the TOC review output cap to leave room for reasoning", () => {
    const tocWithEntries = (count) =>
        Array.from({ length: count }, (_, index) => ({
            title: `Chapter ${index + 1}`,
            href: `chapter-${index + 1}.xhtml`,
        }));

    assert.equal(buildTocReviewPrompt({ bookTitle: "Small", toc: tocWithEntries(10) }).maxTokens, 16_384);
    assert.equal(buildTocReviewPrompt({ bookTitle: "Medium", toc: tocWithEntries(100) }).maxTokens, 30_000);
    assert.equal(buildTocReviewPrompt({ bookTitle: "Large", toc: tocWithEntries(300) }).maxTokens, 65_536);
});

test("detects truncated or empty TOC review responses with diagnostic details", () => {
    assert.equal(isTruncatedTocReviewResponse({ finish_reason: "length", text: "partial" }), true);
    assert.equal(isTruncatedTocReviewResponse({ finish_reason: "stop", text: "" }), true);
    assert.equal(isTruncatedTocReviewResponse({ finish_reason: "stop", text: "{}" }), false);

    const truncated = truncatedTocReviewError({
        finishReason: "length",
        outputTokens: 16_384,
        maxTokens: 16_384,
    });
    assert.ok(truncated instanceof NonRetryableJobError);
    assert.match(
        truncated.message,
        /TOC review response is truncated or empty \(finish_reason=length, output_tokens=16384, max_tokens=16384\)/,
    );

    const empty = truncatedTocReviewError({ finishReason: "stop", outputTokens: 0, maxTokens: 16_384 });
    assert.ok(empty instanceof NonRetryableJobError);
    assert.match(empty.message, /finish_reason=stop, output_tokens=0, max_tokens=16384/);
});

test("applies title and hierarchy changes while keeping identifiers and order", () => {
    const reviewed = validateTocReviewOutput(
        {
            entries: [
                { id: "e2", title: "  Chapter   Two! ", depth: 2 },
                { id: "e0", title: "Chapter One", depth: 1 },
                { id: "e1", title: "Section 1.1", depth: 2 },
            ],
        },
        RAW_TOC,
    );

    assert.deepEqual(reviewed, [
        {
            title: "Chapter One",
            slug: "01-chapter-1",
            path: "01-chapter-1",
            href: "book.xhtml#p0001",
            children: [
                {
                    title: "Section 1.1",
                    slug: "01-section-1-1",
                    path: "01-chapter-1/01-section-1-1",
                    href: "book.xhtml#p0002",
                },
                {
                    title: "Chapter Two!",
                    slug: "02-chapter-2",
                    path: "02-chapter-2",
                    href: "book.xhtml#p0003",
                },
            ],
        },
    ]);
});

test("caps a depth jump at one level below the previous entry", () => {
    const reviewed = validateTocReviewOutput(
        {
            entries: [
                { id: "e0", title: "Chapter 1", depth: 1 },
                { id: "e1", title: "Section 1.1", depth: 5 },
                { id: "e2", title: "Chapter 2", depth: 1 },
            ],
        },
        RAW_TOC,
    );

    assert.equal(reviewed[0].children[0].title, "Section 1.1");
    assert.equal(reviewed[1].title, "Chapter 2");
    assert.equal(reviewed[0].children.length, 1);
});

test("rejects invalid TOC review responses", () => {
    const valid = {
        entries: [
            { id: "e0", title: "Chapter 1", depth: 1 },
            { id: "e1", title: "Section 1.1", depth: 2 },
            { id: "e2", title: "Chapter 2", depth: 1 },
        ],
    };

    assert.throws(() => parseTocReviewText("", RAW_TOC), /empty/);
    assert.throws(() => parseTocReviewText("not json", RAW_TOC), /not valid JSON/);
    assert.throws(() => validateTocReviewOutput({ entries: [] }, RAW_TOC), /expected 3 entries/);
    assert.throws(
        () =>
            validateTocReviewOutput(
                { entries: valid.entries.map((entry) => (entry.id === "e2" ? { ...entry, id: "e9" } : entry)) },
                RAW_TOC,
            ),
        /unknown entry id/,
    );
    assert.throws(
        () =>
            validateTocReviewOutput(
                { entries: valid.entries.map((entry) => (entry.id === "e1" ? { ...entry, id: "e0" } : entry)) },
                RAW_TOC,
            ),
        /duplicate entry id/,
    );
    assert.throws(() => validateTocReviewOutput({ entries: valid.entries.slice(0, 2) }, RAW_TOC), /expected 3 entries/);
    assert.throws(
        () =>
            validateTocReviewOutput(
                { entries: valid.entries.map((entry) => (entry.id === "e0" ? { ...entry, title: "  " } : entry)) },
                RAW_TOC,
            ),
        /empty title/,
    );
    assert.throws(
        () =>
            validateTocReviewOutput(
                { entries: valid.entries.map((entry) => (entry.id === "e0" ? { ...entry, depth: 0 } : entry)) },
                RAW_TOC,
            ),
        /invalid depth/,
    );
});

test("counts title and hierarchy changes", () => {
    const reviewed = validateTocReviewOutput(
        {
            entries: [
                { id: "e0", title: "Chapter One", depth: 1 },
                { id: "e1", title: "Section 1.1", depth: 1 },
                { id: "e2", title: "Chapter 2", depth: 1 },
            ],
        },
        RAW_TOC,
    );

    assert.equal(reviewed.length, 3);
    assert.deepEqual(tocReviewStats({ rawToc: RAW_TOC, reviewedToc: reviewed }), {
        entries_raw: 3,
        entries_reviewed: 3,
        changed_titles: 1,
        changed_depths: 1,
    });
});
