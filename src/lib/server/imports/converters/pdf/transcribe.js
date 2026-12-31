// Transcribes PDF pages with a vision model and checks the words.

import { ConversionError } from "../lib/errors.js";
import { range, roundTo } from "../lib/numbers.js";
import { encodePng, toGray } from "../lib/png.js";
import { splitLines, strip } from "../lib/text.js";
import { linkedNotes } from "./links.js";
import { bodyMargins, textLines } from "./lines.js";
import {
    furnitureKeys,
    isScanned,
    joinLineHyphens,
    movedBlockProblems,
    pageDifferences,
    suspectDifferences,
    vocabulary,
} from "./page-text.js";
import { readPages, sliceItems, withPdf } from "./pdfium.js";
import { PROMPT_VERSION, RETRY_PREFIX, STRUCTURE_PREFIX, SYSTEM_PROMPT, USER_PREFIX } from "./prompts.js";
import { noteLines, raisedNumbers, structureProblems } from "./structure.js";

const DPI = 150;
const MAX_TOKENS = 6000;
const LONG_MAX_TOKENS = 12000;
const WORKERS = 5;

// Reads what every page of the book needs: the text, the printed lines, the running
// headers and the vocabulary.
export async function readBook(bytes, { checkpoint = async () => {} } = {}) {
    const whole = await withPdf(bytes, (pdf) => ({
        pageCount: pdf.pageCount,
        bookmarks: pdf.bookmarks(),
        scanned: isScanned(pdf),
        links: linkedNotes(pdf),
    }));

    if (whole.pageCount === 0) throw new ConversionError("The PDF has no page");
    const pages = [];

    for (const slice of sliceItems(range(1, whole.pageCount + 1))) {
        await checkpoint();
        pages.push(
            ...(await withPdf(bytes, (pdf) =>
                readPages(pdf, slice, (page) => ({
                    raw: page.withText((text) => text.text()),
                    lines: textLines(page),
                })),
            )),
        );
    }

    const rawPages = pages.map(({ raw }) => raw);
    const bookLines = pages.map(({ lines }) => lines);

    return {
        ...whole,
        bytes,
        rawPages,
        bookLines,
        margins: bodyMargins(bookLines),
        furniture: furnitureKeys(rawPages),
        counts: vocabulary(rawPages),
    };
}

// Reads what the model needs for one page: its image, and what the checks look for.
const readContext = (page, scanned) => ({
    image: encodePng(toGray(page.render(DPI / 72))),
    notesArea: noteLines(page),
    raised: scanned ? [] : raisedNumbers(page),
});

// Joins a heading with the line of text below it. Without an empty line between them,
// this line is the end of a long heading.
export const joinHeadingLines = (markdown) =>
    markdown.replace(
        /^(#{1,6} [^\n]+)((?:\n(?![#>|\s]|[-*+] |-{3}|\d+[.)] |\[\^|!\[|\$\$)[^\n]+)+)/gmu,
        (_, heading, lines) => heading + lines.replaceAll("\n", " "),
    );

// Returns the page kind and the Markdown of the model answer.
export function parseReply(content) {
    const text = strip(content);
    const lines = splitLines(/^```[^\n]*\n(.*?)\n?```\s*$/su.exec(text)?.[1] ?? text);
    const kind = /^<!--\s*page:\s*([A-Za-z-]+)\s*-->$/u.exec(strip(lines[0] ?? ""))?.[1];

    return {
        kind: kind?.toLowerCase() ?? "body",
        markdown: joinHeadingLines(strip(lines.slice(kind ? 1 : 0).join("\n"))),
    };
}

function addUsage(total, usage) {
    for (const [key, value] of Object.entries(usage)) {
        if (typeof value === "number") total[key] = (total[key] ?? 0) + value;
        else if (value && typeof value === "object") total[key] = addUsage(total[key] ?? {}, value);
        else total[key] ??= value;
    }

    return total;
}

// Tells the model what to look at in its second transcription.
function retryText({ suspects, structure }) {
    const places = suspects.map(
        ({ before, pdf, markdown }) =>
            `- after "${before}": the text layer has "${pdf}", the transcription has "${markdown}"`,
    );
    const problems = structure.map((problem) => `- ${problem}`);

    return (
        (places.length > 0 ? RETRY_PREFIX + places.join("\n") : "") +
        (problems.length > 0 ? STRUCTURE_PREFIX + problems.join("\n") : "")
    );
}

// Transcribes one page. Returns a record that can be saved as JSON.
async function transcribePage(book, pageNumber, context, llm) {
    const index = pageNumber - 1;
    const raw = book.rawPages[index];
    const imageUrl = `data:image/png;base64,${context.image.toString("base64")}`;
    const total = { usage: {}, cost: 0, seconds: 0 };

    const ask = async (text, maxTokens) => {
        const answer = await llm.chat({
            messages: [
                { role: "system", content: SYSTEM_PROMPT },
                {
                    role: "user",
                    content: [
                        { type: "text", text },
                        { type: "image_url", image_url: { url: imageUrl } },
                    ],
                },
            ],
            maxTokens,
        });

        addUsage(total.usage, answer.usage);
        total.cost += answer.cost;
        total.seconds += answer.seconds;

        return answer;
    };
    const attempt = async (text) => {
        let answer = await ask(text, MAX_TOKENS);
        if (answer.finishReason === "length") answer = await ask(text, LONG_MAX_TOKENS);

        const reply = parseReply(answer.content);
        const differences = pageDifferences(raw, reply.markdown, book.furniture);

        return {
            ...reply,
            finishReason: answer.finishReason,
            differences,
            suspects: suspectDifferences(differences, reply.markdown, book.counts, book.scanned),
            structure: [
                ...structureProblems({
                    ...reply,
                    lines: book.bookLines[index],
                    notesArea: context.notesArea,
                    raised: context.raised,
                    margin: book.margins[index % 2],
                    links: book.links,
                    pageNumber,
                }),
                ...(reply.kind === "body" ? movedBlockProblems(raw, reply.markdown) : []),
            ],
        };
    };
    const countProblems = ({ suspects, structure }) => suspects.length + structure.length;

    const text = USER_PREFIX + joinLineHyphens(raw);
    const first = await attempt(text);
    let best = first;

    if (countProblems(first) > 0) {
        const second = await attempt(text + retryText(first));
        const isBetter =
            second.suspects.length <= first.suspects.length && countProblems(second) < countProblems(first);
        if (isBetter) best = second;
    }

    if (best.finishReason === "length") {
        best.suspects = [...best.suspects, { kind: "truncated", pdf: "", markdown: "", before: "" }];
    }

    return {
        page: pageNumber,
        prompt_version: PROMPT_VERSION,
        model: llm.model,
        reasoning_effort: llm.reasoning_effort,
        dpi: DPI,
        scanned: book.scanned,
        kind: best.kind,
        markdown: best.markdown,
        attempts: countProblems(first) > 0 ? 2 : 1,
        differences: best.differences,
        suspects: best.suspects,
        structure: best.structure,
        first_structure: first.structure,
        finish_reason: best.finishReason,
        usage: total.usage,
        cost_usd: roundTo(total.cost, 6),
        seconds: roundTo(total.seconds, 2),
    };
}

const isCurrent = (record, llm) =>
    record?.prompt_version === PROMPT_VERSION &&
    record.model === llm.model &&
    record.reasoning_effort === llm.reasoning_effort &&
    record.dpi === DPI;

export const pageKey = (pageNumber) => `pages/${String(pageNumber).padStart(4, "0")}`;

// Transcribes the pages that are not in the cache, several at the same time. When one page
// fails, the pages in progress still end and go to the cache. Then this function throws.
async function transcribeMissing(book, pageNumbers, { llm, cache, workers, onRecord }) {
    const contexts = await withPdf(book.bytes, (pdf) =>
        readPages(pdf, pageNumbers, (page) => readContext(page, book.scanned)),
    );
    const waiting = pageNumbers.map((page, index) => ({ page, context: contexts[index] }));
    let failure = null;

    const work = async () => {
        while (waiting.length > 0 && !failure) {
            const { page, context } = waiting.shift();

            try {
                llm.checkBudget();
                const record = await transcribePage(book, page, context, llm);
                await cache.set(pageKey(page), record);
                onRecord(record, false);
            } catch (error) {
                failure ??= error;
            }
        }
    };

    await Promise.all(Array.from({ length: workers }, work));

    if (failure) throw failure;
}

// Transcribes pages of the book. Returns the records in the order of pageNumbers.
//
// A page that is already in the cache is not paid again. The PDF is closed while the
// model works. checkpoint() runs between two parts of the book, and it can throw.
export async function transcribePages(
    book,
    pageNumbers,
    { llm, cache, onProgress = () => {}, checkpoint = async () => {}, workers = WORKERS },
) {
    const records = new Map();
    const onRecord = (record, isCached) => {
        records.set(record.page, record);
        onProgress({
            stage: "pages",
            page: record.page,
            done: records.size,
            total: pageNumbers.length,
            isCached,
            record,
        });
    };

    for (const slice of sliceItems(pageNumbers)) {
        await checkpoint();

        const cached = await Promise.all(slice.map((page) => cache.get(pageKey(page))));
        const current = cached.filter((record) => isCurrent(record, llm));

        for (const record of current) onRecord(record, true);

        const missing = slice.filter((page) => !records.has(page));

        if (missing.length > 0) await transcribeMissing(book, missing, { llm, cache, workers, onRecord });
    }

    return pageNumbers.map((page) => records.get(page));
}
