// Tests of the page by page conversion, with a small PDF and a fake model.

import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { ConversionError } from "../../../src/lib/server/imports/converters/lib/errors.js";
import { convertPdf } from "../../../src/lib/server/imports/converters/pdf/convert.js";
import { readPdfMetadata } from "../../../src/lib/server/imports/converters/pdf/metadata.js";
import { movedBlockProblems } from "../../../src/lib/server/imports/converters/pdf/page-text.js";
import { PdfDocument, withPdf } from "../../../src/lib/server/imports/converters/pdf/pdfium.js";
import { joinHeadingLines, parseReply } from "../../../src/lib/server/imports/converters/pdf/transcribe.js";

const METADATA = { title: "Un livre", authors: ["A. Nonyme"], language: "fr" };
const PAGE = "<!-- page: body -->\n# Un\n\nBonjour";

// A PDF with one short text on each page.
function createPdf(pageCount) {
    const kids = Array.from({ length: pageCount }, (_, index) => `${4 + index * 2} 0 R`).join(" ");
    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`,
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ];

    for (let index = 0; index < pageCount; index += 1) {
        const text = "BT /F1 12 Tf 20 100 Td (Un) Tj 0 -30 Td (Bonjour) Tj ET";
        objects.push(
            `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
            `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
        );
    }

    let pdf = "%PDF-1.4\n";
    const offsets = objects.map((object, index) => {
        const offset = pdf.length;
        pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
        return `${String(offset).padStart(10, "0")} 00000 n \n`;
    });
    const start = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join("")}`;
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;

    return Buffer.from(pdf);
}

function memoryCache() {
    const values = new Map();

    return { values, get: async (key) => values.get(key), set: async (key, value) => values.set(key, value) };
}

// Counts the calls. failAt is the number of the page call that fails.
function fakeModel({ failAt = null, model = "test", answer = PAGE } = {}) {
    const llm = {
        model,
        pageCalls: 0,
        jsonCalls: 0,
        checkBudget() {},
        async chat() {
            llm.pageCalls += 1;
            if (llm.pageCalls === failAt) throw new Error("The model does not answer");

            return { content: answer, finishReason: "stop", usage: {}, cost: 0.001, seconds: 1 };
        },
        async askJson() {
            llm.jsonCalls += 1;

            return { data: METADATA, usage: {}, cost: 0.001, seconds: 1 };
        },
    };

    return llm;
}

const pageKeys = (cache) => [...cache.values.keys()].filter((key) => key.startsWith("pages/"));

test("a run after a failure pays only the missing pages", async () => {
    const cache = memoryCache();
    const pdf = createPdf(45);
    const options = { fileName: "livre.pdf", cache, workers: 1 };

    await assert.rejects(convertPdf(pdf, { ...options, llm: fakeModel({ failAt: 26 }) }), /does not answer/u);
    assert.equal(pageKeys(cache).length, 25);

    const llm = fakeModel();
    const seen = [];
    await convertPdf(pdf, { ...options, llm, onProgress: (event) => seen.push(event) });

    const pages = seen.filter((event) => event.stage === "pages");

    assert.equal(llm.pageCalls, 20);
    assert.deepEqual(
        pages.map((event) => event.isCached),
        Array.from({ length: 45 }, (_, index) => index < 25),
    );
});

test("another model reads the pages again", async () => {
    const cache = memoryCache();
    const options = { fileName: "livre.pdf", cache };
    const llm = fakeModel({ model: "other" });

    await convertPdf(createPdf(3), { ...options, llm: fakeModel() });
    await convertPdf(createPdf(3), { ...options, llm });

    assert.equal(llm.pageCalls, 3);
});

test("converts a page range", async () => {
    const cache = memoryCache();
    const { metadata, sections, report } = await convertPdf(createPdf(4), {
        fileName: "livre.pdf",
        cache,
        llm: fakeModel(),
        pages: [2, 3],
    });

    assert.deepEqual(pageKeys(cache), ["pages/0002", "pages/0003"]);
    assert.equal(metadata.title, "Un livre");
    assert.equal(report.pages.transcribed, 2);
    assert.ok(sections[0].markdown.includes("Bonjour"));
});

test("two conversions never open two PDFs, and the PDF is closed during a model call", async (t) => {
    const open = PdfDocument.open;
    let opened = 0;
    let mostOpened = 0;
    let openedDuringCall = 0;

    t.after(() => mock.restoreAll());
    mock.method(PdfDocument, "open", async (bytes) => {
        const pdf = await open(bytes);
        const close = pdf.close.bind(pdf);

        opened += 1;
        mostOpened = Math.max(mostOpened, opened);
        pdf.close = () => {
            opened -= 1;
            close();
        };

        return pdf;
    });

    const convert = async () => {
        const llm = fakeModel();
        const { chat } = llm;

        llm.chat = async (request) => {
            openedDuringCall = Math.max(openedDuringCall, opened);
            await new Promise((resolve) => setTimeout(resolve, 1));

            return await chat(request);
        };

        return await convertPdf(createPdf(25), { fileName: "livre.pdf", llm });
    };

    await convert();
    assert.equal(openedDuringCall, 0);

    await Promise.all([convert(), convert(), convert()]);
    assert.equal(mostOpened, 1);
    assert.equal(opened, 0);
});

test("a PDF that fails frees the place for the next one", async () => {
    await assert.rejects(
        withPdf(Buffer.from("not a PDF"), () => {}),
        ConversionError,
    );
    assert.equal(await withPdf(createPdf(2), (pdf) => pdf.pageCount), 2);
});

test("a checkpoint stops the work between two parts of the book", async () => {
    const cache = memoryCache();
    const checkpoint = async () => {
        if (pageKeys(cache).length > 0) throw new Error("pause");
    };

    await assert.rejects(
        convertPdf(createPdf(45), { fileName: "livre.pdf", cache, llm: fakeModel(), checkpoint }),
        /pause/u,
    );
    assert.equal(pageKeys(cache).length, 20);
});

test("the metadata need only the first and the last pages", async () => {
    const cache = memoryCache();
    const longPage = `<!-- page: body -->\n${"mot ".repeat(200)}`;
    const llm = fakeModel({ answer: longPage });
    const options = { fileName: "livre.pdf", cache, llm };
    const { metadata } = await readPdfMetadata(createPdf(30), options);

    assert.equal(metadata.title, "Un livre");
    assert.deepEqual(
        pageKeys(cache).sort(),
        [1, 2, 3, 4, 5, 29, 30].map((page) => `pages/${String(page).padStart(4, "0")}`),
    );

    await readPdfMetadata(createPdf(30), options);
    assert.equal(llm.jsonCalls, 1);

    await readPdfMetadata(createPdf(30), { ...options, llm: fakeModel({ model: "other", answer: longPage }) });
    assert.equal(cache.values.get("metadata").model, "other");
});

test("the metadata of a very short PDF", async () => {
    const cache = memoryCache();

    await readPdfMetadata(createPdf(1), { fileName: "livre.pdf", cache, llm: fakeModel() });
    assert.deepEqual(pageKeys(cache), ["pages/0001"]);
});

test("finds a long block at another place of the page", () => {
    const numbered = (name, count) =>
        Array.from(
            { length: count },
            (_, index) => `${name}${"abcdefghij"[index % 10]}${"klmnopqrst"[Math.floor(index / 10)]}`,
        );
    const page = numbered("page", 60);
    const move = (count) => {
        const block = numbered("bloc", count);

        return [[...block, ...page].join(" "), [...page, ...block].join(" ")];
    };

    assert.deepEqual(movedBlockProblems(...move(29)), []);
    assert.equal(movedBlockProblems(...move(30)).length, 1);
    assert.match(movedBlockProblems(...move(30))[0], /blocak blocbk/u);
});

test("joins the second line of a heading", () => {
    assert.equal(joinHeadingLines("## Un titre\ntrès long\n\nTexte"), "## Un titre très long\n\nTexte");
    assert.equal(parseReply("<!-- page: body -->\n# Un\ntitre").markdown, "# Un titre");

    for (const next of [
        "## Deux",
        "> Citation",
        "- Liste",
        "* Liste",
        "1. Liste",
        "| a |",
        "[^1]: Note",
        "![](figure)",
        "---",
    ]) {
        assert.equal(joinHeadingLines(`# Un\n${next}`), `# Un\n${next}`);
    }
});
