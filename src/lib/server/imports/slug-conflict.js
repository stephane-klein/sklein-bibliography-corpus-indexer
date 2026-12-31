import { sql } from "#lib/server/pg.js";

export async function findSlugConflictRootNanoid({ importId, rootNanoid, titleSlug, sourceSha256 }, { db = sql } = {}) {
    if (typeof titleSlug !== "string" || titleSlug.trim() === "") return null;

    const [existingImport] = await db`
        SELECT root_nanoid
          FROM imports
         WHERE id <> ${importId}::bigint
           AND root_deleted_at IS NULL
           AND title_slug = ${titleSlug}
           AND source_sha256 <> ${sourceSha256}
         ORDER BY created_at, id
         LIMIT 1
    `;

    if (existingImport) return existingImport.root_nanoid;

    const [existingNode] = await db`
        SELECT nanoid
          FROM hierarchical_content_nodes
         WHERE parent_id IS NULL
           AND derivative_kind IS NULL
           AND slug = ${titleSlug}
           AND nanoid <> ${rootNanoid}
         ORDER BY id
         LIMIT 1
    `;

    return existingNode?.nanoid ?? null;
}
