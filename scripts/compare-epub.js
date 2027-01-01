// Converts the EPUB books of a local folder and compares the Markdown with a saved
// baseline. It shows the effect of a change of the converter on real books.
//
// Without --llm, it makes no paid call. The books are not in the repository.

import { spawnSync } from "node:child_process";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { convertEpub } from "#lib/server/imports/converters/epub/convert.js";
import { epubFiles } from "#lib/server/imports/converters/epub/files.js";
import { parseYaml } from "#lib/server/imports/converters/lib/yaml.js";

const { values: options } = parseArgs({
    options: {
        dir: { type: "string", default: "tmp/epub-comparison" },
        book: { type: "string" },
        llm: { type: "boolean", default: false },
        "max-cents": { type: "string", default: "10" },
        "save-baseline": { type: "boolean", default: false },
    },
});

const root = resolve(options.dir);

async function readOptional(path) {
    try {
        return await readFile(path, "utf8");
    } catch (error) {
        if (error.code === "ENOENT") return null;

        throw error;
    }
}

function createDiskCache(directory) {
    const pathOf = (key) => join(directory, `${key}.json`);

    return {
        get: async (key) => JSON.parse((await readOptional(pathOf(key))) ?? "null") ?? undefined,
        set: async (key, value) => {
            await mkdir(dirname(pathOf(key)), { recursive: true });
            await writeFile(pathOf(key), `${JSON.stringify(value, null, 2)}\n`);
        },
    };
}

// The client reads the prices from the local database, and it records each paid call there.
async function createClient() {
    if (!options.llm) return null;

    const maxCents = Number(options["max-cents"]);

    if (!(maxCents > 0)) throw new Error("--max-cents must be a positive number");

    const { createLlmClient } = await import("#lib/server/llm.js");

    return await createLlmClient({ maxCents, attribution: { origin: "import", operation: "epub_roles" } });
}

const CHECKS = {
    contains: (text, value) => text.includes(value),
    not_contains: (text, value) => !text.includes(value),
    matches: (text, value) => new RegExp(value, "mu").test(text),
    not_matches: (text, value) => !new RegExp(value, "mu").test(text),
};

const failedChecks = (checks, text) =>
    checks.filter((check) =>
        Object.entries(CHECKS).some(([name, test]) => check[name] !== undefined && !test(text, check[name])),
    );

async function writeBook(directory, files) {
    await rm(directory, { recursive: true, force: true });

    for (const [path, content] of files) {
        const target = join(directory, path);

        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, content);
    }
}

function diffSummary(name, mode) {
    const { stdout } = spawnSync(
        "git",
        ["diff", "--no-index", "--shortstat", `baseline/${mode}/${name}/markdown`, `current/${mode}/${name}/markdown`],
        { cwd: root, encoding: "utf8" },
    );

    return stdout.trim() || "no difference";
}

async function compareBook(name, llm) {
    const mode = llm ? "llm" : "no-llm";
    const directory = join(root, "books", name);
    const fileName = (await readdir(directory)).find((file) => file.endsWith(".epub"));

    if (!fileName) throw new Error(`No EPUB file in ${directory}`);

    const book = await convertEpub(await readFile(join(directory, fileName)), {
        fileName,
        llm,
        cache: createDiskCache(join(root, "cache", name)),
    });
    const files = epubFiles(book, fileName);
    const current = join(root, "current", mode, name);
    const baseline = join(root, "baseline", mode, name);

    await writeBook(current, files);

    if (options["save-baseline"]) {
        await rm(baseline, { recursive: true, force: true });
        await cp(current, baseline, { recursive: true });
    }

    const { checks = [] } = parseYaml((await readOptional(join(directory, "checks.yaml"))) ?? "checks: []");
    const text = [...files]
        .filter(([path]) => path.endsWith(".md"))
        .map(([, content]) => content)
        .join("\n");
    const failed = failedChecks(checks, text);

    return {
        name,
        lost_words: book.report.words.missing_count,
        added_words: book.report.words.added_count,
        checks: `${checks.length - failed.length}/${checks.length}`,
        failed: failed.map(({ id }) => id),
        cost_usd: book.report.cost_usd,
        difference: (await readOptional(join(baseline, "report.json"))) ? diffSummary(name, mode) : "no baseline",
    };
}

const llm = await createClient();
const names = options.book ? [options.book] : (await readdir(join(root, "books"))).sort();

for (const name of names) console.log(await compareBook(name, llm));

if (llm) {
    const { sql } = await import("#lib/server/pg.js");

    await sql.end();
}
