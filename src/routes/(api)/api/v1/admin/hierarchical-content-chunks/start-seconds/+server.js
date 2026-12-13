import { safeParse } from "valibot";
import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import { contentChunkStartSecondsSchema } from "#lib/server/api-schemas/content-chunk.js";
import { planStartSecondsUpdate } from "#lib/server/content-chunk-timecodes.js";
import { requireAdminToken } from "../../_helpers.js";

const MAX_CHUNKS = 5000;

class UpgradeError extends Error {
    constructor(status, detail) {
        super(detail);
        this.status = status;
        this.detail = detail;
    }
}

function validateRequest(body) {
    const parsed = safeParse(contentChunkStartSecondsSchema, body);

    if (!parsed.success) {
        throw new UpgradeError(422, parsed.issues[0].message);
    }

    const { chunks } = parsed.output;

    if (chunks.length === 0) {
        throw new UpgradeError(422, "chunks must not be empty");
    }

    if (chunks.length > MAX_CHUNKS) {
        throw new UpgradeError(422, `chunks must not exceed ${MAX_CHUNKS} items`);
    }

    if (new Set(chunks.map((chunk) => chunk.chunk_index)).size !== chunks.length) {
        throw new UpgradeError(422, "chunk_index must be unique");
    }

    return parsed.output;
}

async function applyStartSeconds(tx, request) {
    const [node] = await tx`
        SELECT id
        FROM hierarchical_content_nodes
        WHERE markdown_source_file = ${request.source_file}
    `;

    if (!node) {
        throw new UpgradeError(404, `document is not imported: ${request.source_file}`);
    }

    const existingChunks = await tx`
        SELECT chunk_index,
               content,
               start_seconds
        FROM content_chunks
        WHERE content_node_id = ${node.id}
        ORDER BY chunk_index
    `;
    const plan = planStartSecondsUpdate({ existingChunks, requestedChunks: request.chunks });

    if (plan.missing.length > 0 || plan.mismatched.length > 0) {
        throw new UpgradeError(
            409,
            `chunk content does not match the imported document: missing=${plan.missing.join(",") || "none"} ` +
                `mismatched=${plan.mismatched.join(",") || "none"}`,
        );
    }

    if (plan.updates.length === 0) {
        return {
            source_file: request.source_file,
            requested: request.chunks.length,
            updated: 0,
            unchanged: request.chunks.length,
        };
    }

    const [result] = await tx.unsafe(
        "SELECT set_content_chunk_start_seconds(_source_file => $1::text, _start_seconds => $2::jsonb) AS updated",
        [request.source_file, JSON.stringify(plan.updates)],
    );

    return {
        source_file: request.source_file,
        requested: request.chunks.length,
        updated: result.updated,
        unchanged: request.chunks.length - result.updated,
    };
}

export async function PUT(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    let body;

    try {
        body = await event.request.json();
    } catch {
        return problem(400, "Invalid JSON body", event.request.url);
    }

    let request;

    try {
        request = validateRequest(body);
    } catch (err) {
        if (err instanceof UpgradeError) {
            return problem(err.status, err.detail, event.request.url);
        }

        throw err;
    }

    try {
        const result = await sql.begin((tx) => applyStartSeconds(tx, request));

        return Response.json({
            data: result,
            _links: {
                self: { href: "/api/v1/admin/hierarchical-content-chunks/start-seconds" },
            },
        });
    } catch (err) {
        if (err instanceof UpgradeError) {
            return problem(err.status, err.detail, event.request.url);
        }

        throw err;
    }
}
