import { Readable } from "node:stream";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import { requireUser } from "#lib/server/require-user.js";
import { getS3Client, getStorageConfig, isStorageConfigured } from "#lib/server/storage.js";

// The page keeps the trailing slash of every document URL. An endpoint does not
// inherit the page option from the root layout, so it declares its own.
export const trailingSlash = "always";

export async function GET(event) {
    const authError = requireUser(event);

    if (authError) {
        return authError;
    }

    const id = Number(event.params.id);

    if (!Number.isInteger(id) || id <= 0) {
        return problem(404, "Source file not found", event.request.url);
    }

    if (!isStorageConfigured()) {
        return problem(503, "Object storage is not configured", event.request.url);
    }

    const [file] = await sql`
        SELECT f.object_key, f.file_name, f.content_type, f.byte_size
          FROM content_node_source_files f
          JOIN hierarchical_content_nodes n ON n.slug = f.node_slug
         WHERE n.nanoid = ${event.params.nanoid} AND f.id = ${id}
    `;

    if (!file) {
        return problem(404, "Source file not found", event.request.url);
    }

    let object;

    try {
        object = await getS3Client().send(
            new GetObjectCommand({
                Bucket: getStorageConfig().bucket,
                Key: file.object_key,
            }),
        );
    } catch (error) {
        if (error?.name === "NoSuchKey" || error?.name === "NotFound" || error?.$metadata?.httpStatusCode === 404) {
            return problem(404, "Source file not found", event.request.url);
        }

        logger.error({ err: error, objectKey: file.object_key }, "Source file download failed");
        return problem(503, "Object storage is unavailable", event.request.url);
    }

    if (!object.Body) {
        return problem(502, "Object storage returned an empty response", event.request.url);
    }

    // The PDF viewer page embeds the file in an iframe. EPUB cannot be rendered
    // by browsers, so it always keeps the attachment disposition.
    const inline = event.url.searchParams.get("inline") === "1" && file.content_type === "application/pdf";

    return new Response(Readable.toWeb(object.Body), {
        headers: {
            "Content-Type": file.content_type,
            "Content-Length": String(file.byte_size),
            "Content-Disposition": contentDisposition(file.file_name, inline ? "inline" : "attachment"),
            "Cache-Control": "private, max-age=3600",
            "X-Content-Type-Options": "nosniff",
        },
    });
}

function contentDisposition(fileName, disposition) {
    const fallback = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");

    return `${disposition}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
