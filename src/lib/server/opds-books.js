import { sql } from "#lib/server/pg.js";

// One row per book that has at least one EPUB or PDF source file. A book is a
// root node; a standalone Markdown document is also a root but has no source
// file row, so the join drops it. `limit + 1` lets the caller detect a next
// page without a second COUNT query.
export async function loadBooksPage({ offset, limit }) {
    return await sql`
        WITH book_page AS (
            SELECT n.id,
                   n.nanoid,
                   n.slug,
                   n.title,
                   n.authors,
                   n.language,
                   n.original_published_date,
                   greatest(n.updated_at, max(f.updated_at)) AS updated_at
              FROM hierarchical_content_nodes n
              JOIN content_node_source_files f ON f.node_slug = n.slug
             WHERE n.parent_id IS NULL
               AND n.derivative_kind IS NULL
             GROUP BY n.id
             ORDER BY lower(n.title), n.id
             LIMIT ${limit + 1}
            OFFSET ${offset}
        )
        SELECT b.id, b.nanoid, b.slug, b.title, b.authors, b.language,
               b.original_published_date, b.updated_at,
               jsonb_agg(
                   jsonb_build_object(
                       'id', f.id,
                       'file_name', f.file_name,
                       'content_type', f.content_type,
                       'byte_size', f.byte_size
                   )
                   ORDER BY CASE f.content_type
                                WHEN 'application/epub+zip' THEN 0
                                ELSE 1
                            END,
                            f.file_name
               ) AS files
          FROM book_page b
          JOIN content_node_source_files f ON f.node_slug = b.slug
         GROUP BY b.id, b.nanoid, b.slug, b.title, b.authors, b.language,
                  b.original_published_date, b.updated_at
         ORDER BY lower(b.title), b.id
    `;
}
