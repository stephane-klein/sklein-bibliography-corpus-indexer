# CLI Package

The commands live in `packages/cli`, published on npm as
`@stephane-klein/sklein-bibliography-corpus-indexer-cli` with the binary
`sklein-bibliography-corpus-indexer`. The corpus commands are:

- `generate-sidecars`
- `generate-embeddings`
- `migrate-corpus`
- `assign-nanoids`
- `upgrade-timecodes`
- `reindex-bm25`
- `import-single-documents`
- `import-books`

`import-collections` imports collection pages, and `delete-collection` removes
one; see [Import collections](#import-collections) and
[Delete a collection](#delete-a-collection). `print-collection-skill` prints the collection writing skill, and
`print-page-skill` prints the page and slideshow writing skill; both need no
webapp and no path. `beta pricing refresh` is a temporary admin command; see
[Temporary beta commands](#temporary-beta-commands).

They are no longer scripts under `src/`. The package owns the former
`src/lib/server/` modules `book-loader.js`, `book-tree.js`,
`embedding-import.js` and `embeddings-file.js`; the application only keeps
`logger.js`.

Rules:

- Run a command with `sklein-bibliography-corpus-indexer <command> [path]`.
  The root package depends on the workspace package, so `pnpm install` links the
  command into `node_modules/.bin`, and mise puts that directory on the `PATH`.
  In a shell without mise, use `pnpm exec sklein-bibliography-corpus-indexer`.
  There are no mise tasks for these commands.
- `<path>` is required for every command except `reindex-bm25`, which targets the
  whole database, and `delete-collection`, which takes a nanoid. The path is
  resolved against the current directory. It must land inside a directory named
  `contents`, found by walking up from the path. `--contents-dir` overrides the
  search. Do not reintroduce a default path.
  `import-collections` is the exception: it takes a path to a `collections/`
  directory and does not read `contents/`.
- The anchor for `manifest.source_file` and `markdown_source_file` is the
  `contents/` directory. Changing it invalidates existing sidecars and database
  rows.
- The optional stable `nanoid` of a node lives in the Markdown frontmatter, and
  in `config.yaml` for a book root. `generate-sidecars` copies it into the
  sidecar manifest; the import commands send it to the sync endpoint. No command
  invents a nanoid; a source without one gets a generated value at insert time.
  `assign-nanoids` fills the field from the database and generates one only when
  the node is not imported yet.
- `import-single-documents` must keep refusing paths under `books/`.
- A book directory is a directory with a `config.yaml` and a `markdown/`
  directory. The root node title comes from `config.yaml.title`. `import-books`
  builds the tree from the Markdown file paths and the `00-index.md` pages; it
  never reads `toc.yaml`, which is only input for `epub-to-markdown`.
- `import-books` normalizes `config.yaml` bibliography language to `fr` or `en`
  (regional tags such as `fr-FR` and `en-US` keep their primary subtag) and
  rejects any other language before the sync request. A missing language
  defaults to `en`.
- `import-books` uploads the top-level `.epub` and `.pdf` files of each book
  through the admin API. It never talks to RustFS directly.
  `--skip-source-files` disables the upload. See
  [`storage.md`](storage.md).
- The content-node sync records the admin token's account as the owner of each
  inserted node, or fills a missing owner. The account is the active
  administrator named by `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_EMAIL`; an
  admin token without that account makes the sync fail with a configuration
  error. An import never overwrites an existing owner or a verification.
- `generate-sidecars` marks blockquotes with optional `quote_kind` (`exergue` or
  `citation`) and `quote_attribution` chunk fields. Callout blocks (`> [!TYPE]`)
  are not quotations and receive neither field. Run it with `--force` on an
  existing corpus after that rule changes. `generate-embeddings` uses input
  format `heading_path_quote_text_v2`, and the import commands send both fields
  to the chunk sync endpoint.
- Do not add application code to the CLI package, and do not import
  `$lib/server/...` from it: the package is published without the application.
- There is no build step; `files` publishes `src/` as-is.
- Tests live in `packages/cli/test/` and run with `pnpm test` inside
  `packages/cli`. The root `pnpm test` runs only the application tests.
- Lint and format come from the root configuration; `packages/cli` has no
  ESLint or Prettier config of its own.
- Publish with `mise run publish-to-npmjs` from `packages/cli`, after bumping
  `version` in `packages/cli/package.json`. The task lives in
  `packages/cli/mise.toml`.
- A change under `packages/cli/` requires a version greater than `main@origin`.
  `mise run publish-on-main-branch` checks this, moves `main` to `@-` and pushes
  `main` with `jj git push`. Run `mise run check-cli-version [rev]` to check
  only; the default revision is `@-`. Several unpushed commits can share one
  bump.

## Upgrade video timecodes

`upgrade-timecodes` writes `content_chunks.start_seconds` for an already
imported video transcript. It reads the `[mm:ss]` markers from the Markdown and
sends the chunk index, the start second and the chunk text to
`PUT /api/v1/admin/hierarchical-content-chunks/start-seconds`.

The command requires `has_timecodes: true` in the frontmatter. The endpoint
compares the new text with the imported `content` after removing the marker and
normalizing whitespace. A missing index or a changed text returns `409`.

The write touches only `start_seconds` and `updated_at`. It never changes
`content_chunks.content`, the embedding columns, the sidecar or the embeddings
binary. Use it when a transcript gains markers and a new embedding run is not
wanted.

## Import collections

`import-collections` reads one directory per collection:

```text
collections/
└── democratie/
    ├── config.yaml
    ├── body.html
    └── script.js # optional interactions
```

`config.yaml` holds `title`, `owner_email`, an optional `slug` (the directory
name by default), an optional collection `nanoid` (to rename the slug without
creating a new collection), an optional `draft` boolean (`true` by default), an
optional `visibility` string (`private` by default, or `shared`, or `public`),
an optional `shared_with` list of user emails and an optional `items` list.
`draft: false` publishes the collection; omitting the field makes it a draft and
only its owner can see it. `visibility: public` makes a published collection
visible to every signed-in user; `visibility: shared` makes it visible to the
users listed in `shared_with`. An unknown shared email stops the import. An item
is a content node
slug or a content node nanoid; the sync endpoint resolves it and stores the
nanoid. `body.html` is required and limited to 262144 bytes.

The body is a semantic HTML fragment: no image, no inline style, no iframe, no
form and no script. The command warns when the file contains one of those
constructs. It also warns for a class that is neither in the utility library nor
defined in the scoped `<style>` block. It extracts the `/documents/<nanoid>/`
links and warns when a link does not match a corpus nanoid; a dead link does not
stop the import.

The command sends one batch to `PUT /api/v1/admin/collections/sync` and prints
the collection URL of each imported page. The endpoint upserts by owner email and
slug, or by nanoid, and replaces the item list with the payload set.

## Delete a collection

`delete-collection <nanoid>` deletes one collection page. The nanoid is the
stable reference printed by `import-collections`, for example `0obqvfa4xy`. The
command takes no path and never edits the local `collections/` directory.

```sh
$ sklein-bibliography-corpus-indexer delete-collection 0obqvfa4xy --dry-run
$ sklein-bibliography-corpus-indexer delete-collection 0obqvfa4xy
```

`--dry-run` reports the delete without writing. The command sends one target in
the `delete` array of `PUT /api/v1/admin/collections/sync`. The collection items
cascade with the page.

The command exits with `1` when no collection matched the nanoid, so a typo does
not pass for a success. The endpoint is idempotent and reports `deleted: 0` in
that case.

## Temporary beta commands

`beta pricing refresh` queues the `pricing.refresh` job through
`POST /api/v1/admin/model-prices/refresh` and prints the job id.

`beta import create <file>` streams an EPUB or PDF file to
`POST /api/v1/admin/imports`. The options `--no-toc-review`,
`--no-markdown-clean`, `--pause-at <stage>` and `--batch` / `--no-batch` set the
per-import options; `--batch` makes the TOC review use the Mistral batch API
with the batch price basis. The `markdown_clean` stage cleans the prose
paragraphs with Mistral in synchronous mode; `--no-markdown-clean` disables it.
`--test-mode` creates a partial administrator test import limited to the first
4 Markdown content documents and 2 chunks per document. `--max-documents <n>`
and `--max-chunks-per-document <n>` set or override each positive integer
limit; they also work without `--test-mode`. `--watch` follows the import until
it stops.
`beta import list` prints the imports page and adds a `[partial: ...]` suffix
for imports with test limits. `beta import show <id> [--watch]` prints the
import, a `partial import: ...` line when limits are set, its stages, artifacts
and cost. With `--watch`, Listr2
renders the import as a task list updated in place until it stops: one parent
task shows the import state, source, root and cost, and one child task per stage
shows its status, artifacts and error. Paused or waiting-confirmation imports
mark the remaining stages as skipped with the stop reason.
`beta import confirm <id>` confirms a readable slug conflict and continues the
import.
`beta import pause <id> --at <stage>` requests a pause before a stage that has
not started; `beta import pause <id> --now` requests an immediate pause of the
running stage at its next checkpoint; `beta import resume <id>` cancels the
request or resumes a paused import. `beta import cancel <id>` cancels an active
import permanently, cancels waiting jobs and keeps cache, costs and history.
`resume` restarts the paused or interrupted stage with the cache.
`beta import rerun <id> [--from <stage>]` resets the chosen stage (default
`metadata`) and later stages to pending and enqueues the next handled stage;
past costs and cache artifacts stay.
`beta import cache-clear <id> --stage <stage> [--file <chemin>] [--llm] [--dry-run]`
deletes the cached stage artifacts and the later chunks and embeddings
outputs. `--all` deletes every recorded stage prefix of the import, including
the embeddings batches and the index summary. For `markdown_clean`, `--file`
targets one Markdown file and `--llm` also deletes the shared LLM responses
of the affected batches. The command does not change the import state. Run
`beta import rerun` after it to enqueue the stage again. `beta book delete <nanoid>`
deletes an imported book, its nodes, chunks, final folder and source copy; the
import history and cache stay.

They use the usual `--url` and `--token` options, which need the admin token.
The `beta` namespace is temporary and will be removed with the
`import-books` command.

Architecture decision: see
[`docs/decisions/2026-11_002-cli-package.md`](../decisions/2026-11_002-cli-package.md).
