export const TEST_MODE_DEFAULT_MAX_DOCUMENTS = 4;
export const TEST_MODE_DEFAULT_MAX_CHUNKS_PER_DOCUMENT = 2;

function positiveLimit(value, name) {
    if (value === undefined || value === null) return null;

    if (!Number.isInteger(value) || value <= 0) {
        throw new Error(`${name} must be a positive integer`);
    }

    return value;
}

export function resolveImportTestLimits({ testMode = false, maxDocuments = null, maxChunksPerDocument = null } = {}) {
    const documents = positiveLimit(maxDocuments, "--max-documents");
    const chunks = positiveLimit(maxChunksPerDocument, "--max-chunks-per-document");

    if (!testMode) {
        return { maxDocuments: documents, maxChunksPerDocument: chunks };
    }

    return {
        maxDocuments: documents ?? TEST_MODE_DEFAULT_MAX_DOCUMENTS,
        maxChunksPerDocument: chunks ?? TEST_MODE_DEFAULT_MAX_CHUNKS_PER_DOCUMENT,
    };
}

export function formatPartialImportLimits(importRecord) {
    const parts = [];

    if (importRecord?.max_documents !== null && importRecord?.max_documents !== undefined) {
        parts.push(`max ${importRecord.max_documents} content documents`);
    }

    if (importRecord?.max_chunks_per_document !== null && importRecord?.max_chunks_per_document !== undefined) {
        parts.push(`max ${importRecord.max_chunks_per_document} chunks per document`);
    }

    return parts.join(" · ");
}
