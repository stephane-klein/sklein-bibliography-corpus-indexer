import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { MAX_CLIENT_SESSION_ID_CHARS } from "#lib/server/mcp/config.js";
import { resultMetaFor, toolArgumentsFor } from "#lib/server/mcp/log-fields.js";

export async function recordMcpAccess({
    toolName,
    transportSessionId,
    clientSessionId,
    tokenId,
    oauthGrantId,
    oauthClientId,
    oauthClientName,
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
    const safeQuery = typeof query === "string" ? query : "";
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
                oauth_grant_id,
                oauth_client_id,
                oauth_client_name,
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
                ${oauthGrantId ?? null},
                ${oauthClientId ?? null},
                ${oauthClientName ?? null},
                ${userId ?? null},
                ${clientName ?? null},
                ${clientVersion ?? null},
                ${ip ?? null},
                ${safeQuery},
                ${purpose ?? null},
                ${sql.json(safeToolArguments)},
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
                ${sql.json(safeResultMeta)},
                ${truncated ?? false}
            )
        `;
    } catch (err) {
        // The audit log must never turn a successful query into a failed tool
        // call, and a failed query must not hide the original error.
        logger.error({ err }, "Failed to record MCP access");
    }
}
