import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { MAX_CLIENT_SESSION_ID_CHARS } from "#lib/server/mcp/config.js";
import { resultMetaFor, toolArgumentsFor } from "#lib/server/mcp/log-fields.js";

export async function recordMcpAccess({
    toolName,
    transportSessionId,
    clientSessionId,
    tokenId,
    userId,
    clientName,
    clientVersion,
    ip,
    query,
    purpose,
    toolArguments = {},
    success,
    errorStage,
    durationMs,
    embeddingMs,
    embeddingModel,
    vectorizeCalls,
    vectorizeCacheHits,
    embeddingTokens,
    embeddingCostUsd,
    inputChars,
    outputChars,
    resultCount = null,
    resultTotal = null,
    resultMeta = {},
    truncated,
}) {
    const safeToolArguments = toolArgumentsFor(toolName, toolArguments);
    const safeResultMeta = resultMetaFor(resultMeta);
    const safeResultCount = Number.isInteger(resultCount) && resultCount >= 0 ? resultCount : null;
    const safeResultTotal = Number.isInteger(resultTotal) && resultTotal >= 0 ? resultTotal : null;
    const safeClientSessionId =
        typeof clientSessionId === "string" && clientSessionId.trim() !== ""
            ? clientSessionId.trim().slice(0, MAX_CLIENT_SESSION_ID_CHARS)
            : null;

    try {
        await sql`
            INSERT INTO mcp_access_log (
                tool_name,
                transport_session_id,
                client_session_id,
                token_id,
                user_id,
                client_name,
                client_version,
                ip,
                query,
                purpose,
                tool_arguments,
                success,
                error_stage,
                duration_ms,
                embedding_ms,
                embedding_model,
                vectorize_calls,
                vectorize_cache_hits,
                embedding_tokens,
                embedding_cost_usd,
                input_chars,
                output_chars,
                result_count,
                result_total,
                result_meta,
                truncated
            )
            VALUES (
                ${toolName},
                ${transportSessionId ?? null},
                ${safeClientSessionId},
                ${tokenId ?? null},
                ${userId ?? null},
                ${clientName ?? null},
                ${clientVersion ?? null},
                ${ip ?? null},
                ${query},
                ${purpose ?? null},
                ${JSON.stringify(safeToolArguments)}::jsonb,
                ${success},
                ${errorStage ?? null},
                ${durationMs ?? null},
                ${embeddingMs ?? null},
                ${embeddingModel ?? null},
                ${vectorizeCalls ?? 0},
                ${vectorizeCacheHits ?? 0},
                ${embeddingTokens ?? 0},
                ${embeddingCostUsd ?? 0},
                ${inputChars ?? null},
                ${outputChars ?? null},
                ${safeResultCount},
                ${safeResultTotal},
                ${JSON.stringify(safeResultMeta)}::jsonb,
                ${truncated ?? false}
            )
        `;
    } catch (err) {
        // The audit log must never turn a successful query into a failed tool
        // call, and a failed query must not hide the original error.
        logger.error({ err }, "Failed to record MCP access");
    }
}

export async function getMcpAccessLogPageData({ from, to, page = 1, pageSize = 100, userId }) {
    const offset = (page - 1) * pageSize;

    // One round-trip for the page and its totals; see ADR 003. All arguments must
    // use PostgreSQL's named form, which a tagged template cannot express.
    const [row] = await sql.unsafe(
        `SELECT get_mcp_access_log_page_data(
            _user_id => $1::text,
            _from => $2::date,
            _to => $3::date,
            _limit => $4::int,
            _offset => $5::int
        ) AS data`,
        [userId, from, to, pageSize, offset],
    );

    const total = Number(row.data.total);

    return {
        rows: row.data.rows,
        total,
        totals: {
            vectorizeCalls: row.data.totals.vectorize_calls,
            vectorizeCacheHits: row.data.totals.vectorize_cache_hits,
            embeddingTokens: row.data.totals.embedding_tokens,
            embeddingCostUsd: row.data.totals.embedding_cost_usd,
        },
        page,
        pageCount: Math.ceil(total / pageSize),
        from,
        to,
    };
}
