import { error } from "@sveltejs/kit";
import { sql } from "#lib/server/pg.js";

export const trailingSlash = "always";

export async function load({ params }) {
    const id = Number(params.id);

    if (!Number.isInteger(id) || id <= 0) {
        error(404, "Source file not found");
    }

    const [row] = await sql`
        SELECT f.id,
               f.file_name,
               f.content_type,
               f.byte_size,
               n.nanoid,
               n.title
          FROM content_node_source_files f
          JOIN hierarchical_content_nodes n ON n.slug = f.node_slug
         WHERE n.nanoid = ${params.nanoid} AND f.id = ${id}
    `;

    if (!row) {
        error(404, "Source file not found");
    }

    // EPUB stays download-only: browsers cannot render it. Only PDF has a
    // reader page, using the browser's native viewer.
    if (row.content_type !== "application/pdf") {
        error(404, "Source file cannot be viewed");
    }

    return {
        file: {
            id: Number(row.id),
            file_name: row.file_name,
            content_type: row.content_type,
            byte_size: Number(row.byte_size),
        },
        node: {
            nanoid: row.nanoid,
            title: row.title,
        },
    };
}
