import { sqlReadonly } from "#lib/server/mcp/mcp-readonly-db.js";

import { nextOffsetFor } from "./read-document.js";

export async function readContentNode({ nanoid, offset, maxCharacters }) {
    const [node] = await sqlReadonly`
        SELECT id,
               title,
               video_duration_seconds,
               metadata->>'speaker_attribution' AS speaker_attribution,
               markdown_source_file IS NULL AS is_container,
               length(content) AS total_chars,
               substr(content, ${offset + 1}, ${maxCharacters}) AS page,
               length(substr(content, ${offset + 1}, ${maxCharacters})) AS page_chars
          FROM hierarchical_content_nodes
         WHERE nanoid = ${nanoid}
    `;

    if (!node) {
        return { found: false };
    }

    if (node.is_container) {
        const rows = await sqlReadonly`
            WITH RECURSIVE subtree AS (
                SELECT id, nanoid, title, position, depth,
                       markdown_source_file IS NULL AS is_container,
                       length(content) AS chars,
                       markdown_source_file_estimate_token_count AS tokens,
                       ARRAY[position, id] AS path
                  FROM hierarchical_content_nodes
                 WHERE parent_id = ${node.id}
                UNION ALL
                SELECT child.id, child.nanoid, child.title, child.position, child.depth,
                       child.markdown_source_file IS NULL,
                       length(child.content),
                       child.markdown_source_file_estimate_token_count,
                       subtree.path || ARRAY[child.position, child.id]
                  FROM hierarchical_content_nodes child
                  JOIN subtree ON child.parent_id = subtree.id
            )
            SELECT depth, nanoid, title, is_container, chars, tokens
              FROM subtree
             ORDER BY path
        `;

        return {
            found: true,
            isContainer: true,
            title: node.title,
            videoDurationSeconds: node.video_duration_seconds,
            rows,
        };
    }

    return {
        found: true,
        isContainer: false,
        title: node.title,
        videoDurationSeconds: node.video_duration_seconds,
        speakerAttribution: node.speaker_attribution,
        page: node.page,
        totalChars: node.total_chars,
        nextOffset: nextOffsetFor({ offset, pageChars: node.page_chars, totalChars: node.total_chars }),
    };
}
