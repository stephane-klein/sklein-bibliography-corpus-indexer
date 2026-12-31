import { NonRetryableJobError } from "#lib/server/jobs/errors.js";
import { createLlmClient, resolveLlmConfig } from "#lib/server/llm.js";

import { ConversionError } from "./converters/lib/errors.js";
import { convertPdf } from "./converters/pdf/convert.js";
import { pdfBibliography, pdfFiles } from "./converters/pdf/files.js";
import { METADATA_PROMPT_VERSION, readPdfMetadata } from "./converters/pdf/metadata.js";
import { PROMPT_VERSION } from "./converters/pdf/prompts.js";
import { createImportLlmCache } from "./llm-cache.js";

export const PDF_CONTENT_TYPE = "application/pdf";
const REPORT_NAME = "report.json";

// Everything that changes the answers of the model. The stage cache keys contain it.
export function pdfModelOptions() {
    const { provider, model, reasoning_effort } = resolveLlmConfig();

    return {
        provider,
        model,
        reasoning_effort,
        page_prompt_version: PROMPT_VERSION,
        metadata_prompt_version: METADATA_PROMPT_VERSION,
    };
}

async function createPdfClient({ importRecord, stageRecord, signal, operation }) {
    const config = resolveLlmConfig();

    if (config.api_key === "") {
        throw new NonRetryableJobError(
            "A PDF import needs a language model: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY is not configured",
        );
    }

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

// The same PDF gives the same conversion error at each try, so the job must not retry it.
export async function withoutConversionRetry(convert) {
    try {
        return await convert();
    } catch (error) {
        if (error instanceof ConversionError) throw new NonRetryableJobError(error.message, { cause: error });

        throw error;
    }
}

export async function readImportPdfMetadata({ bytes, importRecord, stageRecord, checkpoint, signal }) {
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

// Returns the files of the markdown stage. The metadata stage writes config.yaml, and it
// knows the nanoid of the book, so the config.yaml of the converter is not used.
export async function convertImportPdf({ bytes, importRecord, stageRecord, checkpoint, signal }) {
    const llm = await createPdfClient({ importRecord, stageRecord, signal, operation: "pdf_conversion" });
    const fileName = importRecord.source_file_name;
    const files = await withoutConversionRetry(async () =>
        pdfFiles(
            await convertPdf(bytes, {
                fileName,
                llm,
                cache: createImportLlmCache({ sourceSha256: importRecord.source_sha256 }),
                checkpoint,
            }),
            fileName,
        ),
    );
    const entries = [...files];

    return {
        toc: files.get("toc.yaml"),
        report: files.get(REPORT_NAME),
        markdown: entries
            .filter(([path]) => path.startsWith("markdown/") && path.endsWith(".md"))
            .map(([path, content]) => ({ path: path.slice("markdown/".length), content })),
        images: entries
            .filter(([path]) => path.startsWith("markdown/images/"))
            .map(([path, bytes]) => ({ name: path.slice("markdown/images/".length), bytes })),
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
        cost_usd: report.estimated_cost_usd,
        cost_basis: "list_price",
    };
}
