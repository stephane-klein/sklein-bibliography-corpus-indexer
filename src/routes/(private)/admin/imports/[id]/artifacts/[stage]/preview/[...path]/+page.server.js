import { error } from "@sveltejs/kit";

import { findImportArtifact, isArtifactNotFound, readArtifactObject } from "#lib/server/imports/artifact-files.js";
import { buildArtifactPreview, MAX_ARTIFACT_PREVIEW_BYTES } from "#lib/server/imports/artifact-preview.js";
import { logger } from "#lib/server/logger.js";
import { getStorageConfig, isImportsStorageConfigured } from "#lib/server/storage.js";
import { importArtifactPreviewKind, importArtifactUrl } from "#lib/shared/import-artifacts.js";

export const trailingSlash = "never";

const relativePathOf = (value) => (Array.isArray(value) ? value.join("/") : (value ?? ""));

export async function load({ locals, params }) {
    if (locals.user?.is_admin !== true) {
        error(403, "Forbidden");
    }

    const relativePath = relativePathOf(params.path);
    const previewKind = importArtifactPreviewKind(relativePath);

    if (!previewKind) {
        error(404, "Artifact not found");
    }

    if (!isImportsStorageConfigured()) {
        error(503, "Object storage is not configured");
    }

    const resolved = await findImportArtifact({ id: params.id, stage: params.stage, relativePath });

    if (!resolved) {
        error(404, "Artifact not found");
    }

    let object;

    try {
        object = await readArtifactObject({
            bucket: getStorageConfig().importsBucket,
            key: resolved.baseKey,
            maxBytes: MAX_ARTIFACT_PREVIEW_BYTES,
        });
    } catch (readError) {
        if (isArtifactNotFound(readError)) {
            error(404, "Artifact not found");
        }

        logger.error(
            { err: readError, importId: params.id, stage: params.stage, relativePath },
            "Artifact preview failed",
        );
        error(503, "Object storage is unavailable");
    }

    const fileName = resolved.baseKey.split("/").pop() || relativePath.split("/").pop() || relativePath;
    const artifact = {
        importId: params.id,
        stage: params.stage,
        relativePath,
        fileName,
        previewKind,
        size: object.contentLength,
        downloadUrl: importArtifactUrl({ importId: params.id, stage: params.stage, artifact: relativePath }),
    };

    if (object.tooLarge) {
        return {
            artifact,
            content: null,
            issue: "too_large",
            jsonInvalid: false,
            maxPreviewBytes: MAX_ARTIFACT_PREVIEW_BYTES,
        };
    }

    const preview = buildArtifactPreview({ bytes: object.bytes, previewKind });

    return {
        artifact,
        ...preview,
        maxPreviewBytes: MAX_ARTIFACT_PREVIEW_BYTES,
    };
}
