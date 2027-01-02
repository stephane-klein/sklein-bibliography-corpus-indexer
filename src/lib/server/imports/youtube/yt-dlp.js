// Reads a YouTube video with the yt-dlp program.

import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { ConversionError } from "../converters/lib/errors.js";
import { describeVideo } from "./video.js";

const execFileAsync = promisify(execFile);
const TIMEOUT_MS = 120_000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const BOT_CHECK = /confirm you.?re not a bot/i;
const FINAL_ERROR =
    /private video|video unavailable|video is unavailable|not available|has been removed|members-only|join this channel|confirm your age|account .* terminated|live event will begin|premieres? (in|will begin)/i;

const ytDlpPath = () => process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_YT_DLP_PATH || "yt-dlp";

// The program gets no secret of this application.
const childEnvironment = () => ({
    PATH: process.env.PATH,
    HOME: tmpdir(),
    TMPDIR: tmpdir(),
    LANG: "C.UTF-8",
});

// A ConversionError comes back at each try, so the job stops. The job tries the other
// errors again.
export function explainYtDlpError(error) {
    if (error?.code === "ENOENT") return new ConversionError(`yt-dlp is not installed: ${ytDlpPath()}`);

    const message =
        String(error?.stderr ?? "")
            .split("\n")
            .findLast((line) => line.startsWith("ERROR:")) ??
        (error?.killed ? "yt-dlp takes too long to answer" : `yt-dlp failed: ${error?.message}`);

    if (BOT_CHECK.test(message)) {
        return new ConversionError(`YouTube refuses the IP address of this server. ${message}`, { cause: error });
    }

    return FINAL_ERROR.test(message)
        ? new ConversionError(message, { cause: error })
        : new Error(message, { cause: error });
}

async function runYtDlp(args, { signal }) {
    try {
        const { stdout } = await execFileAsync(
            ytDlpPath(),
            [
                "--ignore-config",
                "--no-cache-dir",
                "--no-playlist",
                "--no-progress",
                "--skip-download",
                "--js-runtimes",
                `node:${process.execPath}`,
                ...args,
            ],
            { env: childEnvironment(), maxBuffer: MAX_OUTPUT_BYTES, signal, timeout: TIMEOUT_MS },
        );

        return stdout;
    } catch (error) {
        signal?.throwIfAborted();

        throw explainYtDlpError(error);
    }
}

const escapePattern = (text) => text.replace(/[\\^$.*+?()[\]{}|-]/g, "\\$&");

async function downloadSubtitles({ folder, infoPath, video, signal }) {
    await runYtDlp(
        [
            "--load-info-json",
            infoPath,
            video.subtitle_kind === "manual" ? "--write-subs" : "--write-auto-subs",
            "--sub-langs",
            escapePattern(video.subtitle_track),
            "--sub-format",
            "vtt",
            "--output",
            join(folder, "transcript.%(ext)s"),
        ],
        { signal },
    );

    const fileName = (await readdir(folder)).find((name) => name.endsWith(".vtt"));

    if (!fileName) throw new Error(`YouTube gave no subtitle file for the track ${video.subtitle_track}`);

    return await readFile(join(folder, fileName), "utf8");
}

async function readVideo(videoUrl, { signal }) {
    const folder = await mkdtemp(join(tmpdir(), "youtube-import-"));

    try {
        const infoJson = await runYtDlp(["--dump-single-json", "--", videoUrl], { signal });
        const video = describeVideo(JSON.parse(infoJson));
        const infoPath = join(folder, "info.json");

        // The second call reads this answer, so it does not open the page of the video again.
        await writeFile(infoPath, infoJson);

        return { video, vtt: await downloadSubtitles({ folder, infoPath, video, signal }) };
    } finally {
        await rm(folder, { recursive: true, force: true });
    }
}

let lastRead = Promise.resolve();

// Returns { video, vtt }. One call needs about 350 MB of memory, so this process reads one
// video at a time.
export function readYoutubeVideo(videoUrl, { signal } = {}) {
    const result = lastRead.then(() => {
        signal?.throwIfAborted();

        return readVideo(videoUrl, { signal });
    });

    lastRead = result.catch(() => {});

    return result;
}
