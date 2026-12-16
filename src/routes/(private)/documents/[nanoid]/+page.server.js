import { error } from "@sveltejs/kit";
import { m } from "#lib/paraglide/messages.js";
import { recordDocumentAccess } from "#lib/server/document-stats.js";
import { renderMarkdown } from "#lib/server/markdown.js";
import { sql } from "#lib/server/pg.js";
import { loadOutline } from "#lib/server/book-outline.js";
import { loadBookNavigation } from "#lib/server/book-navigation.js";
import { getEmbeddingModel } from "#lib/server/embedding.js";

export async function load({ params, locals }) {
    const [contentNode] = await sql`
        SELECT n.id,
               n.nanoid,
               n.slug,
               n.title,
               n.authors,
               n.original_published_date,
               n.video_duration_seconds,
               n.source_url,
               n.source_kind,
               n.derivative_kind,
               n.derivative_variant,
               n.content,
               n.markdown_source_file IS NULL AS is_container,
               n.parent_id IS NULL AS is_root,
               COALESCE(sources.items, '[]'::jsonb) AS sources,
               COALESCE(chunks.items, '[]'::jsonb) AS chunks,
               COALESCE(source_files.items, '[]'::jsonb) AS source_files
          FROM hierarchical_content_nodes n
          LEFT JOIN LATERAL (
              SELECT jsonb_agg(
                         jsonb_build_object(
                             'nanoid', source.nanoid,
                             'title', source.title,
                             'role', link.role,
                             'position', link.position
                         )
                         ORDER BY link.position
                     ) AS items
                FROM content_node_sources link
                JOIN hierarchical_content_nodes source ON source.id = link.source_content_node_id
               WHERE link.node_id = n.id
          ) sources ON true
          LEFT JOIN LATERAL (
              SELECT jsonb_agg(
                         jsonb_build_object(
                             'chunk_index', chunk.chunk_index,
                             'start_seconds', chunk.start_seconds,
                             'content', chunk.content
                         )
                         ORDER BY chunk.chunk_index
                     ) AS items
                FROM content_chunks chunk
               WHERE chunk.content_node_id = n.id
          ) chunks ON true
          LEFT JOIN LATERAL (
              SELECT jsonb_agg(
                         jsonb_build_object(
                             'id', f.id,
                             'file_name', f.file_name,
                             'content_type', f.content_type,
                             'byte_size', f.byte_size
                         )
                         ORDER BY f.file_name
                     ) AS items
                FROM content_node_source_files f
               WHERE f.node_slug = n.slug
          ) source_files ON true
         WHERE n.nanoid = ${params.nanoid}
    `;

    if (!contentNode) {
        error(404, "Document not found");
    }

    // A container has no text of its own: its page is the table of contents of
    // everything below it, in one query instead of one per level.
    // The book navigation is only useful below a root: a root page is the book
    // itself, so it has no parent and no previous or next chapter.
    const [outline, navigation] = await Promise.all([
        contentNode.is_container ? loadOutline(contentNode.id) : null,
        contentNode.is_root ? null : loadBookNavigation(contentNode.id),
    ]);

    // The raw Markdown and the chunk texts do not reach the browser: only the
    // rendering does.
    const { content, chunks, slug: nodeSlug, ...node } = contentNode;

    await recordDocumentAccess({ nodeSlug, channel: "page", userId: locals.user?.id ?? null });

    // The page already shows the title as its heading, and every leaf starts
    // with the same heading again.
    const body = (content ?? "").replace(/^\s*#\s+[^\n]*\r?\n/, "");

    return {
        contentNode: node,
        outline,
        navigation,
        embeddingModel: getEmbeddingModel(),
        contentHtml: node.is_container
            ? ""
            : renderMarkdown(body, {
                  chunks,
                  videoUrl: node.source_url,
                  labels: {
                      paragraph: m.documents_anchor_copy_paragraph(),
                      heading: m.documents_anchor_copy_heading(),
                      timecode: (time) => m.documents_timecode_open({ time }),
                  },
              }),
    };
}
