import { safeParse } from "valibot";
import { contentChunkSyncSchema } from "#lib/server/api-schemas/content-chunk.js";

const MAX_CHUNKS = 5000;

export class SyncError extends Error {
    constructor(status, detail) {
        super(detail);
        this.status = status;
        this.detail = detail;
    }
}

export class DryRunRollback extends Error {
    constructor(result) {
        super("dry run");
        this.result = result;
    }
}

export function validateContentChunkSyncRequest(body) {
    const parsed = safeParse(contentChunkSyncSchema, body);

    if (!parsed.success) {
        throw new SyncError(422, parsed.issues[0].message);
    }

    const { chunks, chunk_count: chunkCount } = parsed.output;

    if (chunks.length !== chunkCount) {
        throw new SyncError(422, `chunk_count is ${chunkCount}, but chunks contains ${chunks.length} items`);
    }

    if (chunks.length > MAX_CHUNKS) {
        throw new SyncError(422, `chunks must not exceed ${MAX_CHUNKS} items`);
    }

    for (const [index, chunk] of chunks.entries()) {
        if (chunk.chunk_index !== index) {
            throw new SyncError(422, `chunk_index must be ${index}, got ${chunk.chunk_index}`);
        }
    }

    return { request: parsed.output };
}

export async function syncContentChunks(tx, { request }) {
    const [node] = await tx`
        SELECT id, markdown_source_file_hash
        FROM hierarchical_content_nodes
        WHERE markdown_source_file = ${request.source_file}
    `;

    if (!node) {
        throw new SyncError(422, `document is not imported: ${request.source_file}`);
    }

    if (node.markdown_source_file_hash !== request.source_file_hash) {
        throw new SyncError(
            409,
            "source_file_hash does not match the imported document; re-import the Markdown file first",
        );
    }

    const requestQuotes = request.chunks
        .filter((chunk) => chunk.quote_kind != null)
        .map((chunk) => [chunk.chunk_index, chunk.quote_kind, chunk.quote_attribution ?? null]);
    const [existing] = await tx`
        SELECT count(*)::int AS count,
               min(markdown_source_file_hash) AS markdown_source_file_hash,
               min(embedding_provider) AS embedding_provider,
               min(embedding_model) AS embedding_model,
               min(embedding_strategy) AS embedding_strategy,
               min(embedding_input_format) AS embedding_input_format,
               min(embedding_input_type) AS embedding_input_type,
               coalesce(
                   jsonb_agg(jsonb_build_array(chunk_index, quote_kind, quote_attribution) ORDER BY chunk_index)
                       FILTER (WHERE quote_kind IS NOT NULL),
                   '[]'::jsonb
               ) AS quote_chunks
        FROM content_chunks
        WHERE content_node_id = ${node.id}
    `;

    if (
        existing.count > 0 &&
        existing.count === request.chunk_count &&
        existing.markdown_source_file_hash === request.source_file_hash &&
        existing.embedding_provider === request.embedding_provider &&
        existing.embedding_model === request.embedding_model &&
        existing.embedding_strategy === request.embedding_strategy &&
        existing.embedding_input_format === request.embedding_input_format &&
        existing.embedding_input_type === request.embedding_input_type &&
        JSON.stringify(existing.quote_chunks ?? []) === JSON.stringify(requestQuotes)
    ) {
        const result = {
            source_file: request.source_file,
            deleted: 0,
            inserted: 0,
            chunks: existing.count,
            unchanged: true,
        };

        if (request.dry_run) {
            throw new DryRunRollback({ ...result, dry_run: true });
        }

        return { ...result, dry_run: false };
    }

    const deletedRows = await tx`
        DELETE FROM content_chunks
        WHERE content_node_id = ${node.id}
        RETURNING id
    `;
    const metadata = {
        embedding_file: request.embedding_file,
        embedding_format: request.embedding_format,
    };

    for (const chunk of request.chunks) {
        await tx`
            INSERT INTO content_chunks (
                content_node_id,
                markdown_source_file,
                markdown_source_file_hash,
                chunk_index,
                heading_path,
                content,
                content_token_count,
                start_seconds,
                quote_kind,
                quote_attribution,
                embedding_provider,
                embedding_model,
                embedding_dimension,
                embedding_strategy,
                embedding_input_format,
                embedding_input_type,
                embedding,
                metadata
            )
            VALUES (
                ${node.id},
                ${request.source_file},
                ${request.source_file_hash},
                ${chunk.chunk_index},
                ${chunk.heading_path},
                ${chunk.content},
                ${chunk.content_token_count},
                ${chunk.start_seconds ?? null},
                ${chunk.quote_kind ?? null},
                ${chunk.quote_attribution ?? null},
                ${request.embedding_provider},
                ${request.embedding_model},
                ${request.embedding_dimension},
                ${request.embedding_strategy},
                ${request.embedding_input_format},
                ${request.embedding_input_type},
                ${JSON.stringify(chunk.embedding)}::vector,
                ${tx.json(metadata)}::jsonb
            )
        `;
    }

    const result = {
        source_file: request.source_file,
        deleted: deletedRows.length,
        inserted: request.chunks.length,
        chunks: request.chunks.length,
        unchanged: false,
    };

    if (request.dry_run) {
        throw new DryRunRollback({ ...result, dry_run: true });
    }

    return { ...result, dry_run: false };
}
