import { basename } from "node:path";
import { stat } from "node:fs/promises";
import { createApiClient, resolveApiOptions } from "./api-client.js";
import { hashFile, sourceContentType } from "./source-files.js";
import { watchImport } from "./beta-import-show.js";
import { logger } from "./logger.js";

export async function runBetaImportCreate({
    filePath,
    tocReview = true,
    markdownClean = true,
    pauseAt = null,
    batch = false,
    watch = false,
    url,
    token,
    pollIntervalMs,
}) {
    const fileName = basename(filePath);
    const contentType = sourceContentType(fileName);

    if (!contentType) {
        throw new Error(`Only .epub and .pdf files can be imported: ${filePath}`);
    }

    const fileStat = await stat(filePath);

    if (!fileStat.isFile()) {
        throw new Error(`Import path must be a file: ${filePath}`);
    }

    if (fileStat.size <= 0) {
        throw new Error(`Import file is empty: ${filePath}`);
    }

    const sha256 = await hashFile(filePath);
    const params = new URLSearchParams({
        file_name: fileName,
        toc_review: tocReview ? "1" : "0",
        markdown_clean: markdownClean ? "1" : "0",
        batch: batch ? "1" : "0",
    });

    if (pauseAt) {
        params.set("pause_at", pauseAt);
    }

    const api = createApiClient(resolveApiOptions({ url, token }));
    const created = await api.postFile(`/api/v1/admin/imports?${params.toString()}`, {
        filePath,
        contentType,
        sha256,
        size: fileStat.size,
    });

    logger.info({ importId: created.id, state: created.state }, "Import created");

    if (watch) {
        return await watchImport({
            api,
            importId: created.id,
            ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
        });
    }

    return created;
}
