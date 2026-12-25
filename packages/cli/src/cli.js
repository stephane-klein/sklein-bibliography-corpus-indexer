#!/usr/bin/env node
import { createRequire } from "node:module";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import { runAssignNanoids } from "./assign-nanoids.js";
import { runBetaBookDelete } from "./beta-book-delete.js";
import { runBetaImportCacheClear } from "./beta-import-cache-clear.js";
import { runBetaImportCancel } from "./beta-import-cancel.js";
import { runBetaImportPauseNow } from "./beta-import-pause-now.js";
import { runBetaImportPause } from "./beta-import-pause.js";
import { runBetaImportConfirm } from "./beta-import-confirm.js";
import { runBetaImportCreate } from "./beta-import-create.js";
import { runBetaImportList } from "./beta-import-list.js";
import { runBetaImportResume } from "./beta-import-resume.js";
import { runBetaImportRerun } from "./beta-import-rerun.js";
import { runBetaImportShow } from "./beta-import-show.js";
import { runBetaPricingRefresh } from "./beta-pricing-refresh.js";
import { runDeleteCollection } from "./delete-collection.js";
import { CACHE_CLEARABLE_IMPORT_STAGES, IMPORT_STAGES } from "./import-stages.js";
import { runGenerateEmbeddings } from "./generate-embeddings.js";
import { runGenerateSidecars } from "./generate-sidecars.js";
import { runImportBooks } from "./import-books.js";
import { runImportCollections } from "./import-collections.js";
import { runImportSingleDocuments } from "./import-single-documents.js";
import { configureLogger } from "./logger.js";
import { runMigrateCorpus } from "./migrate-corpus.js";
import { runPrintCollectionSkill } from "./print-collection-skill.js";
import { runPrintPageSkill } from "./print-page-skill.js";
import { runReindexBm25 } from "./reindex-bm25.js";
import { runUpgradeTimecodes } from "./upgrade-timecodes.js";

const { version } = createRequire(import.meta.url)("../package.json");
const PROGRAM = "sklein-bibliography-corpus-indexer";

const handle = (run) => async (argv) => {
    configureLogger({ verbose: argv.verbose });

    try {
        await run(argv);
    } catch (error) {
        console.error(`error: ${error.message}`);

        if (argv.verbose && error.stack) {
            console.error(error.stack);
        }

        process.exitCode = 1;
    }
};

const dryRun = {
    describe: "Report changes without writing",
    type: "boolean",
    default: false,
};

const embeddingsOptions = (yargs) =>
    yargs
        .option("dry-run", dryRun)
        .option("skip-embeddings", {
            describe: "Import documents only, without their chunk embeddings",
            type: "boolean",
            default: false,
        })
        .option("require-embeddings", {
            describe: "Fail when a document has no embedding sidecar",
            type: "boolean",
            default: false,
        });

const betaImportCommands = (yargs) =>
    yargs
        .command(
            "create <file>",
            "Upload an EPUB or PDF file and create an import",
            (yargs) =>
                yargs
                    .option("toc-review", {
                        describe: "Review the table of contents with the LLM",
                        type: "boolean",
                        default: true,
                    })
                    .option("markdown-clean", {
                        describe: "Clean the Markdown text with the LLM",
                        type: "boolean",
                        default: true,
                    })
                    .option("pause-at", {
                        describe: "Stop before this stage",
                        type: "string",
                        choices: IMPORT_STAGES,
                    })
                    .option("batch", {
                        describe: "Use the batch API when batch is enabled",
                        type: "boolean",
                        default: false,
                    })
                    .option("test-mode", {
                        describe:
                            "Limit the import to the first 4 Markdown content documents and 2 chunks per document",
                        type: "boolean",
                        default: false,
                    })
                    .option("max-documents", {
                        describe: "Keep only the first N Markdown content documents (partial admin test import)",
                        type: "number",
                    })
                    .option("max-chunks-per-document", {
                        describe: "Keep at most N chunks per document (partial admin test import)",
                        type: "number",
                    })
                    .option("watch", {
                        describe: "Follow the import until it stops",
                        type: "boolean",
                        default: false,
                    }),
            handle((argv) =>
                runBetaImportCreate({
                    filePath: argv.file,
                    tocReview: argv.tocReview,
                    markdownClean: argv.markdownClean,
                    pauseAt: argv.pauseAt ?? null,
                    batch: argv.batch,
                    testMode: argv.testMode,
                    maxDocuments: argv.maxDocuments ?? null,
                    maxChunksPerDocument: argv.maxChunksPerDocument ?? null,
                    watch: argv.watch,
                    url: argv.url,
                    token: argv.token,
                }),
            ),
        )
        .command(
            "list",
            "List recent imports",
            (yargs) =>
                yargs
                    .option("limit", {
                        describe: "Maximum number of imports",
                        type: "number",
                        default: 50,
                    })
                    .option("offset", {
                        describe: "Number of imports to skip",
                        type: "number",
                        default: 0,
                    }),
            handle((argv) =>
                runBetaImportList({
                    url: argv.url,
                    token: argv.token,
                    pageSize: argv.limit,
                    offset: argv.offset,
                }),
            ),
        )
        .command(
            "show <id>",
            "Show one import and its stages",
            (yargs) =>
                yargs.option("watch", {
                    describe: "Follow the import until it stops",
                    type: "boolean",
                    default: false,
                }),
            handle((argv) =>
                runBetaImportShow({
                    id: argv.id,
                    watch: argv.watch,
                    url: argv.url,
                    token: argv.token,
                }),
            ),
        )
        .command(
            "confirm <id>",
            "Confirm a readable slug conflict and continue the import",
            () => {},
            handle((argv) =>
                runBetaImportConfirm({
                    id: argv.id,
                    url: argv.url,
                    token: argv.token,
                }),
            ),
        )
        .command(
            "pause <id>",
            "Pause before a stage or pause the running stage now",
            (yargs) =>
                yargs
                    .option("at", {
                        describe: "Stage before which to pause",
                        type: "string",
                        choices: IMPORT_STAGES,
                    })
                    .option("now", {
                        describe: "Pause the running stage at its next checkpoint",
                        type: "boolean",
                        default: false,
                    })
                    .check((argv) => {
                        if (Boolean(argv.at) === Boolean(argv.now)) {
                            throw new Error("Choose either --at <stage> or --now");
                        }

                        return true;
                    }),
            handle((argv) =>
                argv.now
                    ? runBetaImportPauseNow({
                          id: argv.id,
                          url: argv.url,
                          token: argv.token,
                      })
                    : runBetaImportPause({
                          id: argv.id,
                          stage: argv.at,
                          url: argv.url,
                          token: argv.token,
                      }),
            ),
        )
        .command(
            "resume <id>",
            "Resume a paused import or cancel a pending pause request",
            () => {},
            handle((argv) =>
                runBetaImportResume({
                    id: argv.id,
                    url: argv.url,
                    token: argv.token,
                }),
            ),
        )
        .command(
            "cancel <id>",
            "Cancel an active import permanently",
            () => {},
            handle((argv) =>
                runBetaImportCancel({
                    id: argv.id,
                    url: argv.url,
                    token: argv.token,
                }),
            ),
        )
        .command(
            "rerun <id>",
            "Reset an import from a stage and enqueue it again",
            (yargs) =>
                yargs.option("from", {
                    describe: "Stage to rerun from",
                    type: "string",
                    choices: IMPORT_STAGES,
                }),
            handle((argv) =>
                runBetaImportRerun({
                    id: argv.id,
                    fromStage: argv.from ?? null,
                    url: argv.url,
                    token: argv.token,
                }),
            ),
        )
        .command(
            "cache-clear <id>",
            "Delete cached stage artifacts and optionally LLM responses",
            (yargs) =>
                yargs
                    .option("stage", {
                        describe: "Stage whose cache is cleared",
                        type: "string",
                        choices: CACHE_CLEARABLE_IMPORT_STAGES,
                    })
                    .option("all", {
                        describe: "Clear the cache of every stage of the import",
                        type: "boolean",
                        default: false,
                    })
                    .option("file", {
                        describe: "Markdown file relative path for markdown_clean",
                        type: "string",
                    })
                    .option("llm", {
                        describe: "Also delete cached LLM responses (new paid calls)",
                        type: "boolean",
                        default: false,
                    })
                    .option("dry-run", {
                        describe: "List what would be deleted without deleting",
                        type: "boolean",
                        default: false,
                    })
                    .check((argv) => {
                        if (Boolean(argv.all) === Boolean(argv.stage)) {
                            throw new Error("Choose either --stage <stage> or --all");
                        }

                        return true;
                    }),
            handle((argv) =>
                runBetaImportCacheClear({
                    id: argv.id,
                    stage: argv.stage ?? null,
                    all: argv.all,
                    file: argv.file ?? null,
                    llm: argv.llm,
                    dryRun: argv.dryRun,
                    url: argv.url,
                    token: argv.token,
                }),
            ),
        )
        .demandCommand(1, `Use an import command, or run \`${PROGRAM} beta import --help\`.`);

const betaBookCommands = (yargs) =>
    yargs
        .command(
            "delete <nanoid>",
            "Delete an imported book, its nodes, chunks and files",
            () => {},
            handle((argv) =>
                runBetaBookDelete({
                    nanoid: argv.nanoid,
                    url: argv.url,
                    token: argv.token,
                }),
            ),
        )
        .demandCommand(1, `Use a book command, or run \`${PROGRAM} beta book --help\`.`);

const betaPricingCommands = (yargs) =>
    yargs
        .command(
            "refresh",
            "Queue the model price refresh job",
            () => {},
            handle((argv) => runBetaPricingRefresh({ url: argv.url, token: argv.token })),
        )
        .demandCommand(1, `Use a pricing command, or run \`${PROGRAM} beta pricing --help\`.`);

const betaCommands = (yargs) =>
    yargs
        .command("import", "Import admin commands", betaImportCommands, () => {})
        .command("book", "Book admin commands", betaBookCommands, () => {})
        .command("pricing", "Model price admin commands", betaPricingCommands, () => {})
        .demandCommand(1, `Use a beta command, or run \`${PROGRAM} beta --help\`.`);

const cli = yargs(hideBin(process.argv))
    .scriptName("")
    .usage(`${PROGRAM} <command> [path] [options]`)
    .option("url", {
        describe: "Base URL of the webapp (default: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_URL)",
        type: "string",
    })
    .option("token", {
        describe: "Admin token (default: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_TOKEN)",
        type: "string",
    })
    .option("contents-dir", {
        describe: "Corpus contents directory (default: discovered from <path>)",
        type: "string",
    })
    .option("verbose", {
        describe: "Print debug details and error stacks",
        type: "boolean",
        default: false,
    })
    .command(
        "generate-sidecars <path>",
        "Write one .md.yaml sidecar per Markdown document",
        (yargs) =>
            yargs
                .option("dry-run", {
                    describe: "Report what would be written without writing",
                    type: "boolean",
                    default: false,
                })
                .option("force", {
                    describe: "Regenerate sidecars even when the manifest matches",
                    type: "boolean",
                    default: false,
                }),
        handle((argv) =>
            runGenerateSidecars({
                path: argv.path,
                contentsDir: argv.contentsDir,
                dryRun: argv.dryRun,
                force: argv.force,
            }),
        ),
    )
    .command(
        "generate-embeddings <path>",
        "Generate .md.embeddings.bin files for the YAML sidecars",
        (yargs) =>
            yargs
                .option("dry-run", {
                    describe: "Report what would be embedded without generating vectors",
                    type: "boolean",
                    default: false,
                })
                .option("force", {
                    describe: "Regenerate embeddings even when they match",
                    type: "boolean",
                    default: false,
                }),
        handle((argv) =>
            runGenerateEmbeddings({
                path: argv.path,
                contentsDir: argv.contentsDir,
                url: argv.url,
                token: argv.token,
                dryRun: argv.dryRun,
                force: argv.force,
            }),
        ),
    )
    .command(
        "migrate-corpus <path>",
        "Rewrite sidecar manifests and embeddings headers to schema 2, without re-chunking or re-embedding",
        (yargs) =>
            yargs.option("dry-run", {
                describe: "Report what would be migrated without writing",
                type: "boolean",
                default: false,
            }),
        handle((argv) =>
            runMigrateCorpus({
                path: argv.path,
                contentsDir: argv.contentsDir,
                dryRun: argv.dryRun,
            }),
        ),
    )
    .command(
        "upgrade-timecodes <path>",
        "Write content_chunks.start_seconds from the leading [mm:ss] markers, without re-embedding",
        (yargs) =>
            yargs.option("dry-run", {
                describe: "Report the timecodes without writing to the database",
                type: "boolean",
                default: false,
            }),
        handle((argv) =>
            runUpgradeTimecodes({
                path: argv.path,
                contentsDir: argv.contentsDir,
                url: argv.url,
                token: argv.token,
                dryRun: argv.dryRun,
            }),
        ),
    )
    .command(
        "assign-nanoids <path>",
        "Write the stable nanoid of each source, reusing the values of the database",
        (yargs) =>
            yargs.option("dry-run", {
                describe: "Report what would be written without editing the sources",
                type: "boolean",
                default: false,
            }),
        handle((argv) =>
            runAssignNanoids({
                path: argv.path,
                contentsDir: argv.contentsDir,
                url: argv.url,
                token: argv.token,
                dryRun: argv.dryRun,
            }),
        ),
    )
    .command(
        "reindex-bm25",
        "Rebuild the BM25 index used by document search",
        () => {},
        handle((argv) => runReindexBm25({ url: argv.url, token: argv.token })),
    )
    .command(
        "import-single-documents <path>",
        "Import standalone Markdown documents and their chunk embeddings",
        (yargs) =>
            embeddingsOptions(yargs).option("prune", {
                describe: "Delete rows whose source file no longer exists (directories only)",
                type: "boolean",
                default: false,
            }),
        handle((argv) =>
            runImportSingleDocuments({
                path: argv.path,
                contentsDir: argv.contentsDir,
                url: argv.url,
                token: argv.token,
                dryRun: argv.dryRun,
                prune: argv.prune,
                skipEmbeddings: argv.skipEmbeddings,
                requireEmbeddings: argv.requireEmbeddings,
            }),
        ),
    )
    .command(
        "import-books <path>",
        "Import books with their hierarchy, source files and chunk embeddings",
        (yargs) =>
            embeddingsOptions(yargs)
                .option("prune", {
                    describe: "Delete book nodes no longer present in the imported tree",
                    type: "boolean",
                    default: false,
                })
                .option("skip-source-files", {
                    describe: "Do not upload the EPUB/PDF source files",
                    type: "boolean",
                    default: false,
                }),
        handle((argv) =>
            runImportBooks({
                path: argv.path,
                contentsDir: argv.contentsDir,
                url: argv.url,
                token: argv.token,
                dryRun: argv.dryRun,
                prune: argv.prune,
                skipEmbeddings: argv.skipEmbeddings,
                requireEmbeddings: argv.requireEmbeddings,
                skipSourceFiles: argv.skipSourceFiles,
            }),
        ),
    )
    .command(
        "import-collections <path>",
        "Import collection pages and their document list",
        (yargs) => yargs.option("dry-run", dryRun),
        handle((argv) =>
            runImportCollections({
                path: argv.path,
                url: argv.url,
                token: argv.token,
                dryRun: argv.dryRun,
            }),
        ),
    )
    .command(
        "print-collection-skill",
        "Print the collection writing skill on standard output",
        () => {},
        handle(() => runPrintCollectionSkill()),
    )
    .command(
        "print-page-skill",
        "Print the instance page and slideshow skill on standard output",
        () => {},
        handle(() => runPrintPageSkill()),
    )
    .command(
        "delete-collection <nanoid>",
        "Delete one collection page by its nanoid",
        (yargs) => yargs.option("dry-run", dryRun),
        handle((argv) =>
            runDeleteCollection({
                nanoid: argv.nanoid,
                url: argv.url,
                token: argv.token,
                dryRun: argv.dryRun,
            }),
        ),
    )
    .command("beta", "Temporary beta admin commands", betaCommands, () => {})
    .command(
        "completion",
        "Generate a shell completion script for bash or zsh",
        () => {},
        () => cli.showCompletionScript(PROGRAM, "completion"),
    )
    .demandCommand(1, `Use one of the available commands, or run \`${PROGRAM} --help\`.`)
    .strictCommands()
    .recommendCommands()
    .version(version)
    .help();

cli.parse();
