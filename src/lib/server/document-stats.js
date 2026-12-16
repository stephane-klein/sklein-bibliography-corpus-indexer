import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";

// Usage counters must never turn a search or a document view into an error.
export async function recordManualSearch({
    userId,
    mode,
    filterAuthors,
    filterTitle,
    filterKind,
    contentScope,
    resultCount,
    durationMs,
}) {
    try {
        await sql.unsafe(
            `SELECT record_manual_search(
                _user_id => $1::text,
                _mode => $2::text,
                _filter_authors => $3::boolean,
                _filter_title => $4::boolean,
                _filter_kind => $5::boolean,
                _content_scope => $6::text,
                _result_count => $7::int,
                _duration_ms => $8::int
            )`,
            [userId ?? null, mode, filterAuthors, filterTitle, filterKind, contentScope, resultCount, durationMs],
        );
    } catch (err) {
        logger.error({ err }, "Failed to record manual search");
    }
}

export async function recordDocumentAccess({ nodeSlug, channel, userId }) {
    try {
        await sql.unsafe(
            "SELECT record_document_access(_node_slug => $1::text, _channel => $2::text, _user_id => $3::text)",
            [nodeSlug, channel, userId ?? null],
        );
    } catch (err) {
        logger.error({ err, channel }, "Failed to record document access");
    }
}

export async function recordDocumentReading({ nodeSlug, seconds, userId }) {
    try {
        const [row] = await sql.unsafe(
            "SELECT record_document_reading(_node_slug => $1::text, _seconds => $2::int, _user_id => $3::text) AS recorded",
            [nodeSlug, seconds, userId ?? null],
        );

        return Boolean(row.recorded);
    } catch (err) {
        logger.error({ err }, "Failed to record document reading");
        return false;
    }
}
