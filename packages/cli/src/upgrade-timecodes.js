import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import { createApiClient, resolveApiOptions } from "./api-client.js";
import { chunkMarkdown } from "./chunking.js";
import { resolveTarget } from "./context.js";
import { logger } from "./logger.js";
import { parseMarkdown, titleOf } from "./markdown.js";

// The upgrade writes only content_chunks.start_seconds. It never reads or writes
// the sidecar, the embeddings binary, content_chunks.content or the vector
// columns, so the existing embeddings stay valid.
export async function runUpgradeTimecodes({ path, contentsDir, url, token, dryRun }) {
    const context = await resolveTarget({ path, contentsDir, command: "upgrade-timecodes" });
    const fileNames = context.isDirectory
        ? (await readdir(context.target, { recursive: true }))
              .filter((fileName) => fileName.endsWith(".md") && !fileName.endsWith(".dialogue.md"))
              .sort()
        : [basename(context.target)];
    const directoryRoot = context.isDirectory ? context.target : dirname(context.target);

    if (fileNames.length === 0) {
        throw new Error("No Markdown files found");
    }

    const api = dryRun ? null : createApiClient(resolveApiOptions({ url, token }));
    const counts = { files: fileNames.length, upgraded: 0, chunks: 0 };

    for (const fileName of fileNames) {
        const absolutePath = join(directoryRoot, fileName);
        const raw = await readFile(absolutePath, "utf8");
        const { frontmatter, body } = parseMarkdown(raw);
        const sourceFile = relative(context.contentsDir, absolutePath).split(sep).join("/");
        const title = titleOf(frontmatter, body, basename(absolutePath, ".md"));
        const payload = buildTimecodeUpgrade({ sourceFile, body, frontmatter, title });

        if (dryRun) {
            counts.upgraded += 1;
            counts.chunks += payload.chunks.length;
            logger.info(
                {
                    file: sourceFile,
                    chunks: payload.chunks.length,
                    timecodes: payload.chunks.map((chunk) => ({
                        chunk_index: chunk.chunk_index,
                        start_seconds: chunk.start_seconds,
                    })),
                },
                "Timecodes would be upgraded",
            );
            continue;
        }

        const result = await api.put("/api/v1/admin/hierarchical-content-chunks/start-seconds", payload);
        counts.upgraded += 1;
        counts.chunks += result.requested;
        logger.info(
            {
                file: sourceFile,
                requested: result.requested,
                updated: result.updated,
                unchanged: result.unchanged,
            },
            "Timecodes upgraded",
        );
    }

    logger.info(
        {
            path,
            kind: context.isDirectory ? "directory" : "file",
            files: counts.files,
            upgraded: counts.upgraded,
            chunks: counts.chunks,
            dry_run: dryRun,
        },
        "Timecode upgrade done",
    );
}

export function buildTimecodeUpgrade({ sourceFile, body, frontmatter, title }) {
    if (frontmatter?.has_timecodes !== true) {
        throw new Error(`Refusing to upgrade ${sourceFile}: the frontmatter does not set has_timecodes: true`);
    }

    const chunks = chunkMarkdown(body, title)
        .filter((chunk) => Number.isInteger(chunk.start_seconds))
        .map((chunk) => ({
            chunk_index: chunk.chunk_index,
            start_seconds: chunk.start_seconds,
            text: chunk.text,
        }));

    if (chunks.length === 0) {
        throw new Error(`Refusing to upgrade ${sourceFile}: no leading timecode was found`);
    }

    return { source_file: sourceFile, chunks };
}
