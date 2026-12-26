import assert from "node:assert/strict";
import test from "node:test";

import {
    MARKDOWN_CLEAN_PROMPT_VERSION,
    MARKDOWN_CLEAN_SCHEMA_NAME,
    MAX_CLEAN_OUTPUT_TOKENS,
    MAX_REPORT_EXAMPLES,
    MIN_CLEAN_OUTPUT_TOKENS,
    appendReportExamples,
    applyEdits,
    buildMarkdownCleanPrompt,
    chunkParagraphs,
    extractCleanableParagraphs,
    isTruncatedMarkdownCleanResponse,
    maxTokensForPromptChars,
    parseMarkdownCleanEdits,
    parseMarkdownCleanJson,
    readCleanEdits,
    renderCleanedDocument,
    splitMarkdownDocument,
    truncatedMarkdownCleanError,
} from "../../src/lib/server/imports/markdown-clean.js";
import { selectMarkdownSource } from "../../src/lib/server/imports/markdown-source.js";
import { buildMarkdownCleanTaskPlan } from "../../src/lib/server/imports/markdown-clean-stage.js";
import { NonRetryableJobError } from "../../src/lib/server/jobs/errors.js";
import { buildChatBody, buildLlmCacheKey, resolveLlmConfig } from "../../src/lib/server/llm.js";

const RAW_DOCUMENT = `---
title: Sample Book
path: sample
---

# Chapter 1

The first paragraph has a
soft break and m~adresse.

- A list item with m~adresse.

> A quote with m~adresse.

| A | B |
| --- | --- |
| x | y |

\`\`\`
code with m~adresse
\`\`\`

[^1]: A footnote with m~adresse.

![image](images/a.png)

Second paragraph with [lien](https://example.com) and *emphasis*.

A hard break  
in the paragraph.
`;

test("extracts only plain prose paragraphs and keeps their exact offsets", () => {
    const { prefix, body } = splitMarkdownDocument(RAW_DOCUMENT);
    const paragraphs = extractCleanableParagraphs(body);

    assert.match(prefix, /^---\ntitle: Sample Book/);
    assert.deepEqual(
        paragraphs.map((paragraph) => paragraph.text),
        [
            "The first paragraph has a soft break and m~adresse.",
            "Second paragraph with [lien](https://example.com) and *emphasis*.",
        ],
    );
    assert.equal(paragraphs[0].raw, body.slice(paragraphs[0].start, paragraphs[0].end));
    assert.match(paragraphs[0].raw, /^The first paragraph has a\nsoft break/);
    assert.equal(paragraphs[0].index, 0);
    assert.equal(paragraphs[1].index, 1);
});

test("chunks paragraphs by accumulated character count", () => {
    const paragraphs = [
        { index: 0, text: "a".repeat(4000) },
        { index: 1, text: "b".repeat(3000) },
        { index: 2, text: "c".repeat(1000) },
    ];
    const chunks = chunkParagraphs(paragraphs, 5000);

    assert.deepEqual(
        chunks.map((chunk) => chunk.map((paragraph) => paragraph.index)),
        [[0], [1, 2]],
    );
});

test("builds a strict JSON schema prompt with paragraph numbers and book context", () => {
    const prompt = buildMarkdownCleanPrompt({
        bookTitle: "Sample Book",
        author: "Jane Doe",
        sectionTitle: "Chapter 1",
        paragraphs: ["First paragraph.", "Second paragraph."],
    });

    assert.equal(prompt.messages[0].role, "system");
    assert.equal(prompt.messages[1].role, "user");
    assert.match(prompt.messages[1].content, /Book: Sample Book/);
    assert.match(prompt.messages[1].content, /Author: Jane Doe/);
    assert.match(prompt.messages[1].content, /Section title: Chapter 1/);
    assert.match(prompt.messages[1].content, /Paragraph 1:\nFirst paragraph\./);
    assert.match(prompt.messages[1].content, /Paragraph 2:\nSecond paragraph\./);
    assert.equal(prompt.responseFormat.type, "json_schema");
    assert.equal(prompt.responseFormat.json_schema.name, MARKDOWN_CLEAN_SCHEMA_NAME);
    assert.equal(prompt.responseFormat.json_schema.strict, true);
    assert.deepEqual(prompt.responseFormat.json_schema.schema.required, ["edits"]);
    assert.equal(MARKDOWN_CLEAN_PROMPT_VERSION, "markdown-clean-v1");
    const promptChars = prompt.messages.reduce((total, message) => total + message.content.length, 0);
    assert.equal(prompt.maxTokens, maxTokensForPromptChars(promptChars));
    assert.ok(prompt.maxTokens >= MIN_CLEAN_OUTPUT_TOKENS);
});

test("scales the output token cap with the prompt size and bounds it", () => {
    assert.equal(maxTokensForPromptChars(1_000), MIN_CLEAN_OUTPUT_TOKENS);
    assert.equal(maxTokensForPromptChars(100_000), MAX_CLEAN_OUTPUT_TOKENS);
    assert.ok(maxTokensForPromptChars(10_000) > maxTokensForPromptChars(6_000));

    const small = buildMarkdownCleanPrompt({
        bookTitle: "Book",
        sectionTitle: "Section",
        paragraphs: ["Short paragraph."],
    });
    const large = buildMarkdownCleanPrompt({
        bookTitle: "Book",
        sectionTitle: "Section",
        paragraphs: ["Long paragraph. ".repeat(400)],
    });

    assert.ok(large.maxTokens > small.maxTokens);
    assert.equal(small.maxTokens, MIN_CLEAN_OUTPUT_TOKENS);
    assert.ok(large.maxTokens <= MAX_CLEAN_OUTPUT_TOKENS);
});

test("detects truncated or empty Mistral responses with an explicit error", () => {
    assert.equal(isTruncatedMarkdownCleanResponse({ finish_reason: "length", text: '{"edits":[]}' }), true);
    assert.equal(isTruncatedMarkdownCleanResponse({ finish_reason: "stop", text: "  " }), true);
    assert.equal(isTruncatedMarkdownCleanResponse({ finish_reason: "stop", text: '{"edits":[]}' }), false);

    const error = truncatedMarkdownCleanError({ finishReason: "length", outputTokens: 8192, maxTokens: 16384 });

    assert.ok(error instanceof NonRetryableJobError);
    assert.match(error.message, /finish_reason=length/);
    assert.match(error.message, /output_tokens=8192/);
    assert.match(error.message, /max_tokens=16384/);
});

test("parses strict JSON, fenced JSON and bare edit arrays", () => {
    assert.deepEqual(parseMarkdownCleanJson('{"edits":[]}'), { edits: [] });
    assert.deepEqual(
        parseMarkdownCleanEdits('```json\n{"edits":[{"paragraph":1,"before":"abc","after":"abd"}]}\n```'),
        [{ paragraph: 1, before: "abc", after: "abd" }],
    );
    assert.deepEqual(readCleanEdits([{ paragraph: 1, before: "abc", after: "abd" }]), [
        { paragraph: 1, before: "abc", after: "abd" },
    ]);
    assert.throws(() => parseMarkdownCleanJson(""), /empty/);
    assert.throws(() => parseMarkdownCleanJson("not json"), /not valid JSON/);
    assert.throws(() => readCleanEdits({ edits: "nope" }), /no edits list/);
});

test("applies local corrections to several paragraphs", () => {
    const result = applyEdits(
        ["Je m~adresse à vous parce que nous avons, seulement, parce, que le mythe.", "FJ.U'elle doit tendre."],
        [
            { paragraph: 1, before: "m~adresse", after: "m'adresse" },
            { paragraph: 1, before: "parce, que", after: "parce que" },
            { paragraph: 2, before: "FJ.U'elle", after: "qu'elle" },
        ],
    );

    assert.equal(result.applied.length, 3);
    assert.equal(result.rejected.length, 0);
    assert.equal(result.texts[0], "Je m'adresse à vous parce que nous avons, seulement, parce que le mythe.");
    assert.equal(result.texts[1], "qu'elle doit tendre.");
});

test("rejects absent, ambiguous, oversized and multiline edits", () => {
    assert.equal(
        applyEdits(["Un texte."], [{ paragraph: 1, before: "absent", after: "present" }]).rejected[0].reason,
        "before does not occur exactly once",
    );
    assert.equal(
        applyEdits(["abc abc"], [{ paragraph: 1, before: "abc", after: "abd" }]).rejected[0].reason,
        "before does not occur exactly once",
    );
    assert.equal(
        applyEdits(["Un texte."], [{ paragraph: 1, before: "Un texte", after: "Un\ntexte" }]).rejected[0].reason,
        "multiline replacement",
    );
    assert.equal(
        applyEdits(["Un texte."], [{ paragraph: 1, before: "Un texte", after: "Un texte entièrement réécrit" }])
            .rejected[0].reason,
        "replacement too long",
    );
    assert.equal(
        applyEdits(["Un texte."], [{ paragraph: 2, before: "Un", after: "Deux" }]).rejected[0].reason,
        "paragraph out of range",
    );
});

test("guards digits and OCR letter/digit confusions", () => {
    assert.equal(
        applyEdits(["En 1947, il écrit."], [{ paragraph: 1, before: "1947", after: "1948" }]).rejected[0].reason,
        "digits changed",
    );
    assert.equal(
        applyEdits(
            ["sur 1'immobilisation des prix"],
            [{ paragraph: 1, before: "1'immobilisation", after: "l'immobilisation" }],
        ).applied.length,
        1,
    );
    assert.equal(
        applyEdits(["2o.ooo francs"], [{ paragraph: 1, before: "2o.ooo", after: "20.000" }]).applied.length,
        1,
    );
    assert.equal(
        applyEdits(["de go roubles"], [{ paragraph: 1, before: "de go roubles", after: "de 90 roubles" }]).applied
            .length,
        1,
    );
});

test("guards sentence boundaries but accepts obvious punctuation fixes", () => {
    assert.equal(
        applyEdits(["Oui. Non."], [{ paragraph: 1, before: "Oui. Non.", after: "Oui Non." }]).rejected[0].reason,
        "sentence count changed",
    );
    assert.equal(
        applyEdits(["de. vente"], [{ paragraph: 1, before: "de. vente", after: "de vente" }]).applied.length,
        1,
    );
    assert.equal(
        applyEdits(["FJ.U'elle doit tendre."], [{ paragraph: 1, before: "FJ.U'elle", after: "qu'elle" }]).applied
            .length,
        1,
    );
    assert.equal(applyEdits([",. seVIr"], [{ paragraph: 1, before: ",. seVIr", after: "servir" }]).applied.length, 1);
});

test("rejects edits that change Markdown syntax", () => {
    const link = applyEdits(
        ["Le [lien](https://example.com)."],
        [{ paragraph: 1, before: "https://example.com", after: "https://example.org" }],
    );
    assert.equal(link.rejected[0].reason, "markdown syntax changed");

    const emphasis = applyEdits(["Un *mot* important."], [{ paragraph: 1, before: "*mot*", after: "mot" }]);
    assert.equal(emphasis.rejected[0].reason, "markdown syntax changed");

    const footnote = applyEdits(["Un texte[^1]."], [{ paragraph: 1, before: "[^1]", after: "" }]);
    assert.equal(footnote.rejected[0].reason, "empty or too short edit");
});

test("rebuilds changed paragraphs, rewraps them and keeps other bytes untouched", () => {
    const { prefix, body } = splitMarkdownDocument(RAW_DOCUMENT);
    const paragraphs = extractCleanableParagraphs(body);
    const correctedTexts = paragraphs.map((paragraph) => paragraph.text);
    correctedTexts[0] = "The first paragraph has a soft break and m'adresse.";

    const rendered = renderCleanedDocument({
        prefix,
        body,
        paragraphs,
        correctedTexts,
        maxLineLength: 32,
    });

    assert.ok(rendered.includes("m'adresse."));
    assert.ok(!rendered.includes("soft break and m~adresse"));
    assert.ok(rendered.includes("- A list item with m~adresse."));
    assert.ok(rendered.includes("Second paragraph with [lien](https://example.com) and *emphasis*."));
    assert.ok(rendered.includes("A hard break  \nin the paragraph."));
    assert.ok(rendered.includes("title: Sample Book"));
    for (const line of rendered.split("\n")) {
        if (line.startsWith("The first")) assert.ok(line.length <= 32);
    }

    assert.equal(
        renderCleanedDocument({
            prefix,
            body,
            paragraphs,
            correctedTexts: paragraphs.map((paragraph) => paragraph.text),
            maxLineLength: 120,
        }),
        `${prefix}${body}`,
    );
});

test("caps report examples", () => {
    const target = [];
    const entries = Array.from({ length: 30 }, (_, index) => ({ index }));

    appendReportExamples(target, entries);
    assert.equal(target.length, MAX_REPORT_EXAMPLES);
    assert.equal(target[0].index, 0);
    assert.equal(target.at(-1).index, MAX_REPORT_EXAMPLES - 1);
});

test("selects the cleaned Markdown cache only when markdown_clean succeeded", () => {
    const markdownStage = {
        cache_key: "sha256:markdown",
        artifact_prefix: "cache/src/markdown/hash/",
    };
    const cleanStage = {
        state: "succeeded",
        cache_key: "sha256:clean",
        artifact_prefix: "cache/src/markdown_clean/hash/",
    };

    assert.deepEqual(selectMarkdownSource({ markdownStage, markdownCleanStage: cleanStage }), {
        cleaned: true,
        prefix: cleanStage.artifact_prefix,
        cacheKey: cleanStage.cache_key,
    });

    for (const state of ["skipped", "failed", "pending"]) {
        assert.deepEqual(
            selectMarkdownSource({
                markdownStage,
                markdownCleanStage: { ...cleanStage, state },
            }),
            {
                cleaned: false,
                prefix: markdownStage.artifact_prefix,
                cacheKey: null,
            },
        );
    }
});

test("reuses the same LLM request key for unchanged batches after a partial retry", () => {
    const config = resolveLlmConfig({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY: "test-key" });
    const buildKey = (paragraphs) => {
        const prompt = buildMarkdownCleanPrompt({
            bookTitle: "Book",
            author: "Author",
            sectionTitle: "Section",
            paragraphs,
        });
        const body = buildChatBody({
            config,
            messages: prompt.messages,
            responseFormat: prompt.responseFormat,
            maxTokens: prompt.maxTokens,
        });

        return buildLlmCacheKey({
            provider: config.provider,
            model: config.model,
            promptVersion: MARKDOWN_CLEAN_PROMPT_VERSION,
            request: body,
        });
    };
    const first = buildKey(["First paragraph with m~adresse."]);
    const retryFirst = buildKey(["First paragraph with m~adresse."]);
    const second = buildKey(["Second paragraph with m~adresse."]);

    assert.equal(first.path, retryFirst.path);
    assert.notEqual(first.path, second.path);
});

test("plans markdown clean files and batches in deterministic positions", () => {
    const config = resolveLlmConfig({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY: "test-key" });
    const files = [
        { relativePath: "01.md", raw: "# One\n\nFirst paragraph.", frontmatter: {} },
        { relativePath: "02.md", raw: "# Two\n\nSecond paragraph.", frontmatter: {} },
    ];
    const planned = buildMarkdownCleanTaskPlan({
        files,
        llmConfig: config,
        bookTitle: "Book",
        author: "Author",
    });

    assert.equal(planned.count, 4);
    assert.deepEqual(
        planned.tasks.map((task) => task.position),
        [0, 1, 2, 3],
    );
    assert.equal(planned.tasks[0].parent_position, undefined);
    assert.equal(planned.tasks[1].parent_position, 0);
    assert.equal(planned.tasks[2].parent_position, undefined);
    assert.equal(planned.tasks[3].parent_position, 2);
    assert.equal(planned.tasks[1].title, "01.md [batch 1/1]");
    assert.equal(planned.tasks[1].cache_key, planned.filePlans[0].plan.batches[0].cacheKey.requestHash);
    assert.equal(
        planned.tasks.every((task) => task.state === "pending"),
        true,
    );

    const cached = buildMarkdownCleanTaskPlan({
        files,
        llmConfig: config,
        bookTitle: "Book",
        author: "Author",
        cached: true,
    });

    assert.equal(
        cached.tasks.every((task) => task.state === "succeeded"),
        true,
    );
    assert.deepEqual(cached.tasks[0].result, {
        path: "01.md",
        paragraphs: 1,
        batches: 1,
        cache_hit: true,
    });
    assert.deepEqual(cached.tasks[1].result, {
        path: "01.md",
        batch: 0,
        paragraphs: 1,
        cache_hit: true,
    });
});

test("leaves callout blocks out of cleanable paragraphs", () => {
    const paragraphs = extractCleanableParagraphs("> [!ENCADRÉ]\n>\n> Texte de l'encadré.\n\nUn paragraphe.\n");

    assert.deepEqual(
        paragraphs.map((paragraph) => paragraph.text),
        ["Un paragraphe."],
    );
});
