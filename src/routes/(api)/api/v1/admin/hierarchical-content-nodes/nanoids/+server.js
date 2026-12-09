import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import { requireAdminToken } from "../../_helpers.js";

const DEFAULT_PAGE_SIZE = 1000;
const MAX_PAGE_SIZE = 1000;

// Lists the public identifier of every content node an importer can match to a
// source: the file-backed nodes and the book roots. The CLI needs the whole
// mapping to keep the existing /documents/<nanoid>/ links across a re-import.
export async function GET(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const cursorParam = event.url.searchParams.get("cursor");
    const pageSizeParam = event.url.searchParams.get("page_size");

    if (cursorParam !== null && !/^[0-9]+$/.test(cursorParam)) {
        return problem(422, "cursor must be a non-negative integer", event.request.url);
    }

    const pageSize = pageSizeParam === null ? DEFAULT_PAGE_SIZE : Number(pageSizeParam);

    if (!Number.isInteger(pageSize) || pageSize < 1) {
        return problem(422, "page_size must be a positive integer", event.request.url);
    }

    const limit = Math.min(pageSize, MAX_PAGE_SIZE);
    const cursor = cursorParam === null ? null : Number(cursorParam);
    const rows =
        cursor === null
            ? await sql`
                  SELECT
                      id,
                      nanoid,
                      slug,
                      depth,
                      markdown_source_file
                  FROM hierarchical_content_nodes
                  WHERE markdown_source_file IS NOT NULL
                     OR depth = 0
                  ORDER BY id
                  LIMIT ${limit + 1}
              `
            : await sql`
                  SELECT
                      id,
                      nanoid,
                      slug,
                      depth,
                      markdown_source_file
                  FROM hierarchical_content_nodes
                  WHERE (markdown_source_file IS NOT NULL OR depth = 0)
                    AND id > ${cursor}
                  ORDER BY id
                  LIMIT ${limit + 1}
              `;
    const hasMore = rows.length > limit;

    if (hasMore) {
        rows.pop();
    }

    return Response.json({
        data: rows,
        next_cursor: hasMore ? rows[rows.length - 1].id : null,
        _links: {
            self: { href: "/api/v1/admin/hierarchical-content-nodes/nanoids" },
        },
    });
}
