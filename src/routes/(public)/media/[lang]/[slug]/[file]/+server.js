import { Readable } from "node:stream";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { logger } from "#lib/server/logger.js";
import { canReadContentAsset, findContentAsset } from "#lib/server/pages.js";
import { problem } from "#lib/server/problem.js";
import { recordCall as recordS3Call } from "#lib/server/s3-metrics.js";
import { getS3Client, getStorageConfig } from "#lib/server/storage.js";

// Media URLs end with a file name, never with a slash.
export const trailingSlash = "never";

export async function GET(event) {
    const assetKey = `${event.params.lang}/${event.params.slug}/${event.params.file}`;
    let asset;

    try {
        asset = await findContentAsset(assetKey);
    } catch (err) {
        logger.error({ err, assetKey }, "Could not look up an instance image");
        return problem(503, "Object storage is unavailable", event.request.url);
    }

    if (!asset) {
        return problem(404, "Image not found", event.request.url);
    }

    if (!canReadContentAsset(asset, Boolean(event.locals.user))) {
        return problem(403, "The image requires a signed-in user", event.request.url);
    }

    const pagesBucket = getStorageConfig()?.pagesBucket;

    if (!pagesBucket) {
        return problem(503, "Object storage is not configured", event.request.url);
    }

    const startedAt = performance.now();
    let object;

    try {
        object = await getS3Client().send(
            new GetObjectCommand({
                Bucket: pagesBucket,
                Key: assetKey,
            }),
        );
    } catch (err) {
        if (isNotFound(err)) {
            return problem(404, "Image not found", event.request.url);
        }

        logger.error({ err, assetKey }, "Instance image download failed");
        return problem(503, "Object storage is unavailable", event.request.url);
    } finally {
        recordS3Call(performance.now() - startedAt);
    }

    if (!object.Body) {
        return problem(502, "Object storage returned an empty response", event.request.url);
    }

    const headers = {
        "Content-Type": asset.contentType,
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
    };

    if (Number.isFinite(object.ContentLength)) {
        headers["Content-Length"] = String(object.ContentLength);
    }

    return new Response(Readable.toWeb(object.Body), { headers });
}

function isNotFound(error) {
    return error?.name === "NoSuchKey" || error?.name === "NotFound" || error?.$metadata?.httpStatusCode === 404;
}
