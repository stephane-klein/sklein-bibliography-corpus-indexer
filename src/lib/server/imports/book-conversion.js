import { NonRetryableJobError } from "#lib/server/jobs/errors.js";
import { createLlmClient, resolveLlmConfig } from "#lib/server/llm.js";
import { logger } from "#lib/server/logger.js";

import { convertEpub } from "./converters/epub/convert.js";
import { epubFiles } from "./converters/epub/files.js";
import { ROLES_PROMPT_VERSION } from "./converters/epub/roles.js";
import { openEpub } from "./converters/epub/source.js";
import { ConversionError } from "./converters/lib/errors.js";
import { convertPdf } from "./converters/pdf/convert.js";
import { pdfBibliography, pdfFiles } from "./converters/pdf/files.js";
import { METADATA_PROMPT_VERSION, readPdfMetadata } from "./converters/pdf/metadata.js";
import { PROMPT_VERSION } from "./converters/pdf/prompts.js";
import { createImportLlmCache } from "./llm-cache.js";

const EPUB_CONTENT_TYPE = "application/epub+zip";
const PDF_CONTENT_TYPE = "application/pdf";

// Everything that changes the answers of the model. The stage cache keys contain it.
function pdfModelOptions() {
    const { provider, model, reasoning_effort } = resolveLlmConfig();

    return {
        provider,
        model,
        reasoning_effort,
        page_prompt_version: PROMPT_VERSION,
        metadata_prompt_version: METADATA_PROMPT_VERSION,
    };
}

// An EPUB can be converted without a model. A wrong configuration must not stop it.
function findEpubModel(importRecord) {
    try {
        const config = resolveLlmConfig();

        return config.api_key === "" ? null : config;
    } catch (error) {
        logger.warn({ err: error, importId: importRecord.id }, "The LLM configuration is not usable for this EPUB");

        return null;
    }
}

function epubModelOptions(importRecord) {
    const config = findEpubModel(importRecord);

    return (
        config && {
            provider: config.provider,
            model: config.model,
            reasoning_effort: config.reasoning_effort,
            roles_prompt_version: ROLES_PROMPT_VERSION,
        }
    );
}

async function createClient({ config, importRecord, stageRecord, signal, operation }) {
    return await createLlmClient({
        config,
        attribution: {
            userId: importRecord.owner_user_id ?? null,
            origin: "import",
            operation,
            importId: importRecord.id,
            stageId: stageRecord.id,
        },
        signal,
    });
}

async function createPdfClient({ importRecord, stageRecord, signal, operation }) {
    const config = resolveLlmConfig();

    if (config.api_key === "") {
        throw new NonRetryableJobError(
            "A PDF import needs a language model: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY is not configured",
        );
    }

    return await createClient({ config, importRecord, stageRecord, signal, operation });
}

// The same file gives the same conversion error at each try, so the job must not retry it.
async function withoutConversionRetry(convert) {
    try {
        return await convert();
    } catch (error) {
        if (error instanceof ConversionError) throw new NonRetryableJobError(error.message, { cause: error });

        throw error;
    }
}

async function readPdfSource({ bytes, importRecord, stageRecord, checkpoint, signal, reportProgress }) {
    reportProgress({ step: "first_pages" });

    const llm = await createPdfClient({ importRecord, stageRecord, signal, operation: "pdf_metadata" });
    const { metadata } = await withoutConversionRetry(() =>
        readPdfMetadata(bytes, {
            fileName: importRecord.source_file_name,
            llm,
            cache: createImportLlmCache({ sourceSha256: importRecord.source_sha256 }),
            checkpoint,
        }),
    );

    return { title: metadata.title, ...pdfBibliography(metadata) };
}

// The file gives the metadata of an EPUB. No model call.
async function readEpubSource({ bytes }) {
    const { metadata } = await withoutConversionRetry(() => openEpub(bytes));

    return { ...metadata, source_kind: "epub" };
}

// Changes the events of a converter into the progress that the import page shows. The cost
// counts only the pages paid by this run.
export function createConversionProgress(reportProgress) {
    const pages = { cached: 0, flagged: 0, cost_usd: 0 };

    return ({ stage, done, total, isCached, record }) => {
        if (stage !== "pages") {
            reportProgress({ step: stage, ...(total ? { done, total } : {}) });
            return;
        }

        if (isCached) pages.cached += 1;
        else pages.cost_usd += record.cost_usd;
        if (record.suspects.length + record.structure.length > 0) pages.flagged += 1;

        reportProgress({ step: "pages", done, total, ...pages });
    };
}

async function convertPdfSource({ bytes, importRecord, stageRecord, checkpoint, signal, reportProgress }) {
    reportProgress({ step: "preparation" });

    const fileName = importRecord.source_file_name;
    const book = await convertPdf(bytes, {
        fileName,
        llm: await createPdfClient({ importRecord, stageRecord, signal, operation: "pdf_conversion" }),
        cache: createImportLlmCache({ sourceSha256: importRecord.source_sha256 }),
        checkpoint,
        onProgress: createConversionProgress(reportProgress),
    });

    return pdfFiles(book, fileName);
}

// When the model does not answer, the unclear blocks stay paragraphs. The report tells it.
async function convertEpubSource({ bytes, importRecord, stageRecord, signal, reportProgress }) {
    reportProgress({ step: "preparation" });

    const onProgress = createConversionProgress(reportProgress);
    const fileName = importRecord.source_file_name;
    const config = findEpubModel(importRecord);

    if (!config) return epubFiles(await convertEpub(bytes, { fileName, onProgress }), fileName);

    try {
        const book = await convertEpub(bytes, {
            fileName,
            llm: await createClient({ config, importRecord, stageRecord, signal, operation: "epub_roles" }),
            cache: createImportLlmCache({ sourceSha256: importRecord.source_sha256 }),
            onProgress,
        });

        return epubFiles(book, fileName);
    } catch (error) {
        if (signal?.aborted || error instanceof ConversionError) throw error;

        logger.warn(
            { err: error, importId: importRecord.id },
            "The model did not read the unclear blocks of this EPUB",
        );

        const book = await convertEpub(bytes, { fileName, onProgress });

        book.report.role_errors.push(error.message);

        return epubFiles(book, fileName);
    }
}

const totalOf = (counts = {}) => Object.values(counts).reduce((sum, count) => sum + count, 0);

// Joins the word differences of the two steps that check the words of a PDF.
function pdfWordDifferences({ words, section_words: sectionWords = {} }) {
    const differences = [words, sectionWords];
    const listOf = (key) => [...new Set(differences.flatMap((item) => Object.keys(item[key] ?? {})))];
    const countOf = (key) => differences.reduce((sum, item) => sum + totalOf(item[key]), 0);

    return {
        words: words.book,
        missing_words: countOf("missing"),
        missing_word_list: listOf("missing"),
        added_words: countOf("added"),
        added_word_list: listOf("added"),
    };
}

// Keeps the part of the report that the import page shows.
export function summarizePdfReport(report) {
    const flagged = [...report.suspect_pages, ...report.structure_problems].map(({ page }) => page);

    return {
        pages_read: report.pages.transcribed,
        pages_kept: report.pages.kept,
        flagged_pages: [...new Set(flagged)].sort((a, b) => a - b),
        orphan_notes: report.orphan_notes.length,
        note_problems: report.note_problems ?? [],
        ...pdfWordDifferences(report),
        cost_usd: report.estimated_cost_usd,
        cost_basis: "list_price",
    };
}

export function summarizeEpubReport(report) {
    return {
        words: report.words.total,
        missing_words: report.words.missing_count,
        missing_word_list: Object.keys(report.words.missing),
        removed_sections: report.removed_sections,
        unclear_blocks: report.unclear_blocks,
        role_errors: report.role_errors,
        cost_usd: report.cost_usd,
        cost_basis: "list_price",
    };
}

const SOURCES = new Map([
    [
        EPUB_CONTENT_TYPE,
        {
            kind: "epub",
            readMetadata: readEpubSource,
            convert: convertEpubSource,
            modelOptions: epubModelOptions,
            summarize: summarizeEpubReport,
        },
    ],
    [
        PDF_CONTENT_TYPE,
        {
            kind: "pdf",
            readMetadata: readPdfSource,
            convert: convertPdfSource,
            modelOptions: pdfModelOptions,
            summarize: summarizePdfReport,
        },
    ],
]);

// Returns what the stages need to know about the format of an uploaded file.
export function findImportSource(contentType) {
    const source = SOURCES.get(contentType);

    if (!source) throw new NonRetryableJobError(`Unsupported source content type: ${contentType}`);

    return source;
}

// Returns the files of the markdown stage. The metadata stage writes config.yaml, and it
// knows the nanoid of the book, so the config.yaml of the converter is not used.
export async function convertImportBook(context) {
    const { convert } = findImportSource(context.importRecord.source_content_type);
    const files = await withoutConversionRetry(() => convert(context));
    const entries = [...files];

    return {
        toc: files.get("toc.yaml"),
        report: files.get("report.json"),
        markdown: entries
            .filter(([path]) => path.startsWith("markdown/") && path.endsWith(".md"))
            .map(([path, content]) => ({ path: path.slice("markdown/".length), content })),
        images: entries
            .filter(([path]) => path.startsWith("markdown/images/"))
            .map(([path, bytes]) => ({ name: path.slice("markdown/images/".length), bytes })),
    };
}
