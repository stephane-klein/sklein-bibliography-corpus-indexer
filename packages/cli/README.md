# Sklein Bibliography Corpus Indexer CLI

`sklein-bibliography-corpus-indexer` prepares and imports a Markdown corpus
into the [Sklein Bibliography Corpus Indexer](https://github.com/stephane-klein/sklein-bibliography-corpus-indexer)
webapp.

The corpus lives in a `contents/` directory. `books/` is the only special
source folder; every other folder holds standalone Markdown documents.

```
contents/
├── single-document-texts/   # canonical folder for standalone documents
├── books/                   # one directory per book, with config.yaml and markdown/
└── derived/                 # convention for generated documents; any other folder works
```

`derived/` is a convention, not a rule. The CLI accepts any folder outside
`books/` as a set of standalone documents.

The subcommands work on that tree, and `reindex-bm25` rebuilds the search
index:

| Command                   | What it does                                                                            | Needs the webapp |
| ------------------------- | --------------------------------------------------------------------------------------- | ---------------- |
| `generate-sidecars`       | Splits each Markdown file into chunks and writes a `.md.yaml` sidecar next to it        | no               |
| `generate-embeddings`     | Asks the webapp for vectors and writes a `.md.embeddings.bin` file next to each sidecar | yes              |
| `migrate-corpus`          | Rewrites sidecars and headers to schema 2, without re-chunking or re-embedding          | no               |
| `assign-nanoids`          | Writes the stable nanoid of each source, reusing the values of the database             | yes              |
| `upgrade-timecodes`       | Writes `content_chunks.start_seconds` without touching content or embeddings            | yes              |
| `reindex-bm25`            | Rebuilds the BM25 index used by document search                                         | yes              |
| `import-single-documents` | Imports standalone documents and their chunk embeddings                                 | yes              |
| `import-books`            | Imports books, their hierarchy, source files and chunk embeddings                       | yes              |
| `import-collections`      | Imports collection pages and their document list                                        | yes              |
| `delete-collection`       | Deletes one collection page by its nanoid                                               | yes              |
| `beta pricing refresh`    | Queues the model price refresh job (temporary admin command)                            | yes              |
| `beta import create`      | Uploads an EPUB or PDF file and creates an import (temporary admin command)             | yes              |
| `beta import list`        | Lists recent imports (temporary admin command)                                          | yes              |
| `beta import show`        | Shows one import, its stages, artifacts and cost; `--watch` renders live progress       | yes              |
| `beta import confirm`     | Confirms a readable slug conflict and continues the import (temporary admin command)    | yes              |
| `beta import pause`       | Requests a pause before a pending stage (temporary admin command)                       | yes              |
| `beta import resume`      | Resumes a paused import or cancels a pause request (temporary admin command)            | yes              |
| `beta import break`       | Stops a running stage at its next checkpoint (temporary admin command)                  | yes              |
| `beta import rerun`       | Resets an import from a stage and enqueues it again (temporary admin command)           | yes              |
| `beta import cache-clear` | Deletes cached stage artifacts, all stages or shared LLM responses (temporary command)  | yes              |
| `beta book delete`        | Deletes an imported book, its nodes, chunks and files (temporary admin command)         | yes              |
| `print-collection-skill`  | Prints the collection writing skill                                                     | no               |
| `print-page-skill`        | Prints the instance page and slideshow skill                                            | no               |

A typical run is `generate-sidecars`, `generate-embeddings`, then one of the two
import commands. On an existing corpus, run `assign-nanoids` once before
`generate-sidecars`, so the database values land in the sources. When you upgrade
from version 0.1.x, run `migrate-corpus` once before the others. The import
commands rebuild the BM25 index automatically after a change; `reindex-bm25`
forces that rebuild when it did not run.

`import-collections` and `delete-collection` manage collection pages. They work
outside the `contents/` tree; see [`import-collections`](#import-collections-path)
and [`delete-collection`](#delete-collection-nanoid).

## Requirements

- Node.js `^22.24.0`, `^24.24.0`, or `>=26.15.0`.

## Install

The package is published on npmjs as `@stephane-klein/sklein-bibliography-corpus-indexer-cli`.
Install it globally to get the `sklein-bibliography-corpus-indexer` command
on your `PATH`:

```sh
$ npm install -g @stephane-klein/sklein-bibliography-corpus-indexer-cli
```

With pnpm:

```sh
$ pnpm add -g @stephane-klein/sklein-bibliography-corpus-indexer-cli
```

Or run it without installing it:

```sh
$ npx @stephane-klein/sklein-bibliography-corpus-indexer-cli generate-sidecars ./contents/books
$ pnpx @stephane-klein/sklein-bibliography-corpus-indexer-cli generate-sidecars ./contents/books
```

Run `sklein-bibliography-corpus-indexer --help` to list the commands.

## The path argument

Every subcommand except `reindex-bm25` and `delete-collection` takes a required
`<path>`. The path is resolved against the current directory, and it must point
inside a directory named `contents`. The CLI walks up from the path to find that
directory, so the same path works from any subdirectory of the corpus.

```sh
# From the corpus root: the path is contents/ itself
$ sklein-bibliography-corpus-indexer generate-sidecars ./contents
$ sklein-bibliography-corpus-indexer generate-sidecars ./contents/books
$ sklein-bibliography-corpus-indexer generate-sidecars ./contents/single-document-texts/mr-phi
$ sklein-bibliography-corpus-indexer generate-sidecars ./contents/books/wealth-of-nations/markdown/01-introduction.md
```

When the corpus directory is not named `contents`, pass `--contents-dir`:

```sh
$ sklein-bibliography-corpus-indexer generate-sidecars ./corpus/books --contents-dir ./corpus
```

Each command applies its own rule:

| Command                   | Accepted path                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| `generate-sidecars`       | any folder outside `books/` or `contents/` for the canonical source folders                      |
| `generate-embeddings`     | same                                                                                             |
| `migrate-corpus`          | same                                                                                             |
| `assign-nanoids`          | same                                                                                             |
| `reindex-bm25`            | no path                                                                                          |
| `import-books`            | `books/`, or `contents/` which means `books/`                                                    |
| `import-single-documents` | anything inside `contents/` except `books/`, or `contents/` which means `single-document-texts/` |
| `import-collections`      | a `collections/` directory or one collection directory                                           |
| `delete-collection`       | no path; the command takes a nanoid                                                              |

`import-single-documents` refuses a path under `books/`, because importing a
book as flat documents would create slugs and `markdown_source_file` values that
differ from the ones `import-books` writes for the same book.

`contents/` remains the shortcut for `single-document-texts/` and `books/`.
Pass a free folder explicitly to process it, for example
`./contents/derived`.

## Document frontmatter

A standalone document reads its metadata from the YAML frontmatter. The fields
that affect the import are:

| Field                     | Meaning                                                   |
| ------------------------- | --------------------------------------------------------- |
| `title`                   | Title of the document                                     |
| `video_title`             | Title of the source video, used when `title` is absent    |
| `slug`                    | Stable identifier of the node                             |
| `nanoid`                  | Stable public identifier, generated at import when absent |
| `language`                | `fr` or `en`                                              |
| `authors`                 | Author display names                                      |
| `original_published_date` | ISO 8601 partial date                                     |
| `video_duration_seconds`  | Length of the source video, in seconds                    |
| `has_timecodes`           | `true` when paragraphs start with a `[mm:ss]` marker      |
| `source_url`              | URL of the original source                                |
| `derivative`              | Derivative metadata and source links                      |

The title is chosen in this order: `title`, `video_title`, the first level-one
heading, then the file name. An explicit `title` always wins.

### Video timecodes

A video transcript may start each paragraph with a `[mm:ss]` or `[h:mm:ss]`
marker. Set `has_timecodes: true` in the frontmatter. The marker stays in the
chunk text. The chunker also writes `start_seconds` in the sidecar, so the
webapp can build a YouTube link at the paragraph start.

`generate-embeddings` removes the leading marker before it sends the text to the
embedding model. The marker is position metadata, not part of the meaning. It
does not change the embedding input of a document without timecodes, so the
existing corpus keeps its vectors.

### Slug

In `single-document-texts/`, `slug` is optional. Without it, the slug is the
file path relative to `single-document-texts/`, with the `.md` or `.fr.md`
suffix removed. In any other folder, `slug` is mandatory.

An explicit `slug` on a source document that differs from the computed slug logs
a warning. The import still uses the explicit slug. A slug change on an existing
file is applied through `markdown_source_file`: the node is updated, not
duplicated.

### Nanoid

`nanoid` is optional. It is the identifier used by `/documents/<nanoid>/` links.
Without it, an import into a live database keeps the nanoid of the existing row,
but a rebuild of the corpus tables from `contents/` generates a new one. Set the
field when a link must survive the rebuild.

The value is 10 lowercase base36 characters, the `nanoid` domain of the
database. A malformed value stops the command and names the source file. Two
sources in one import run must not share a nanoid.

A book root declares its nanoid in `config.yaml`; a chapter declares it in its
Markdown frontmatter. `generate-sidecars` copies the value into the sidecar
manifest, and the import commands send it to the sync endpoint. To fill the
field on the existing corpus, run `assign-nanoids`.

### Derived documents

A document becomes a derived document when it has a `derivative` block:

```yaml
---
title: Résumé du principe de Condorcet
slug: derived/mr-phi/resume-condorcet
language: fr
derivative:
  kind: summary
  variant: executive
  sources:
    - slug: mr-phi/2017-05-24_le-principe-de-condorcet-1-2-une-norme-democratique-grain-de-philo-9
      role: primary
    - nanoid: a1b2c3d4e5
      role: compared
---
```

`kind` is required. The accepted values are `summary`, `synthesis`, `analysis`,
`comparison`, `translation`, `extraction`, `compilation` and `collation`.
`variant` is optional.

`sources` is required and must contain at least one source. Each source has
exactly one of `slug` or `nanoid`. `role` is optional and defaults to `primary`;
the other values are `secondary` and `compared`. The order of the array gives the
source position.

The import sorts the documents of one run so that sources come before their
derivatives. A cycle in the same run is an error. A source must already be
imported or be part of the same run; a missing source fails the import.

The `derivative` block is allowed in any folder. `derived/` is only a convention.
`import-books` rejects `slug` and `derivative` in a book section for now, because
a derived book needs a parallel tree.

## Options

| Option                 | Environment variable                              | Default                  |
| ---------------------- | ------------------------------------------------- | ------------------------ |
| `--url <url>`          | `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_URL`          | `http://localhost:5173`  |
| `--token <token>`      | `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_TOKEN`        | none                     |
| `--contents-dir <dir>` | `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_CONTENTS_DIR` | discovered from `<path>` |
| `--verbose`            | —                                                 | `false`                  |

An option wins over its environment variable, which wins over the default.

`--token` and the environment variable take the super-admin token: the value the
webapp reads from `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN`. User API
tokens created in the webapp are not accepted by the `/api/v1/admin/*` routes.

Prefer the environment variable in scripts. A token passed with `--token` appears
in the shell history and in the output of `ps`.

`generate-sidecars` accepts `--url` and `--token` and ignores them, because it
never calls the webapp. `reindex-bm25` and `delete-collection` use only `--url`
and `--token`; they take no path and ignore `--contents-dir`.

## Command reference

### `generate-sidecars <path>`

Writes one `.md.yaml` sidecar next to each Markdown file. The sidecar holds a
`manifest` and a `chunks` list; each chunk has a heading path, a token count and
the exact paragraph text. A chunk that starts with a timecode also has
`start_seconds`; the field is omitted when the paragraph has no marker. The
splitter counts tokens with the `cl100k_base` tokenizer and keeps chunks under
1000 tokens. For a book section, the heading path starts with the breadcrumb
built from `config.yaml.title` and the `00-index.md` pages.

```sh
$ sklein-bibliography-corpus-indexer generate-sidecars ./contents/single-document-texts --dry-run
$ sklein-bibliography-corpus-indexer generate-sidecars ./contents/books --force
```

`--dry-run` reports what would be written. `--force` regenerates every sidecar.
Without `--force`, a sidecar is skipped when its manifest still matches the
chunking content hash, the schema version, the tokenizer, the threshold, the
splitter and the nanoid.

The manifest stores `source_content_hash`, the sha256 of `rootTitle + "\n" + body`.
It does not hash the file bytes, so editing the frontmatter does not re-chunk the
document. The manifest also records `nanoid` when the source declares one. A
renamed folder or a nanoid edit only refreshes the manifest: the chunks and the
embedding fields are kept, and `generate-embeddings` has nothing to do.

A sidecar written with `schema_version: 1` is refused, because regenerating it
would drop its embedding fields and force a paid re-embedding. Run
`migrate-corpus` first, or pass `--force` when you really want to re-chunk and
re-embed it.

### `generate-embeddings <path>`

Reads the sidecars, asks the webapp for vectors, and writes one
`.md.embeddings.bin` next to each sidecar. The binary starts with a JSON header
line, followed by Float32LE vectors for each chunk. The sidecar manifest records
the provider, the model, the dimension and the embedding file name.

```sh
$ sklein-bibliography-corpus-indexer generate-embeddings ./contents/single-document-texts --dry-run
$ sklein-bibliography-corpus-indexer generate-embeddings ./contents/books --force
```

The command calls `GET /api/v1/admin/embeddings` to read the document model and
dimension, then `POST /api/v1/admin/embeddings` once per batch of chunks. The
Voyage or OpenAI API key stays on the server. The final log line reports the
number of tokens and the total list-price cost.

Without `--force`, a document is skipped when its manifest and binary header
match the chunks hash, the provider, the model, the dimension and the embedding
strategy. The chunks hash is the sha256 of the embedding inputs, so a log with
`skipped` means no vector was requested from the webapp.

### `upgrade-timecodes <path>`

Writes `content_chunks.start_seconds` for an already imported video transcript.
The command reads the Markdown, keeps the chunks that start with a timecode, and
sends only `{chunk_index, start_seconds, text}` to the webapp.

```sh
$ sklein-bibliography-corpus-indexer upgrade-timecodes ./contents/single-document-texts/video.fr.md --dry-run
$ sklein-bibliography-corpus-indexer upgrade-timecodes ./contents/single-document-texts/video.fr.md
```

The frontmatter must set `has_timecodes: true`. For each chunk, the webapp
compares the new text with the imported `content`, after removing the marker and
normalizing whitespace. A missing index or a changed text stops the request with
`409`, so a shifted chunk index cannot attach a wrong timecode.

The command writes only `start_seconds` and `updated_at`. It does not change
`content`, the embedding columns, the sidecar or the embeddings file. Use it
when a transcript gains markers and you do not want to pay for a new embedding
run. A later full import still replaces the chunks and may re-embed the document.

### `migrate-corpus <path>`

Rewrites the `.md.yaml` manifests and the `.md.embeddings.bin` headers from
schema 1 to schema 2. The chunks and the vectors are copied as they are: the
command never calls the webapp and never spends an embedding token.

```sh
$ sklein-bibliography-corpus-indexer migrate-corpus ./contents --dry-run
$ sklein-bibliography-corpus-indexer migrate-corpus ./contents
```

The manifest replaces `source_file_hash` with `source_content_hash` and bumps
`schema_version` to 2. It keeps an existing `nanoid` field. The binary header
replaces `source_file_hash` with `source_content_chunks_hash` and bumps
`format_version` to 2. The vectors are copied byte for byte, so the migration
cannot change a query result.

A schema 1 sidecar is migrated only when its `source_file_hash` still matches
the Markdown file. Otherwise the sidecar was already stale before the migration,
and the command reports it and exits with `1`: run `generate-sidecars --force`
on that file, then `generate-embeddings`.

Running the command twice is safe: the second run reports `already` and writes
nothing. This command is unrelated to the `pnpm migrate` of the webapp, which
migrates the PostgreSQL schema.

### `assign-nanoids <path>`

Writes the stable `nanoid` of each source when it is missing. The value comes
from `GET /api/v1/admin/hierarchical-content-nodes/nanoids`, so the
`/documents/<nanoid>/` links already served keep working. A source that the
database does not know yet receives a generated value.

```sh
$ sklein-bibliography-corpus-indexer assign-nanoids ./contents --dry-run
$ sklein-bibliography-corpus-indexer assign-nanoids ./contents
```

The command reads the same source folders as `generate-sidecars`: standalone
documents, book chapters and `config.yaml` book roots. It inserts one line after
the opening `---` of the frontmatter, or at the top of `config.yaml`, and writes
the value between quotes. A file that already has a `nanoid` is never changed;
when the database gives a different value, the command logs a warning and keeps
the source. Two sources that end up with the same value stop the command.

It needs `--url` and `--token` or the matching environment variables. Run
`generate-sidecars` after it, so the sidecar manifests carry the new value.

### `reindex-bm25`

Rebuilds the BM25 index used by the `/documents/` search. The command sends
`POST /api/v1/admin/hierarchical-content-nodes/reindex` and logs the index state
returned by the webapp.

```sh
$ sklein-bibliography-corpus-indexer reindex-bm25
$ sklein-bibliography-corpus-indexer reindex-bm25 --url https://example.test --token ...
```

The webapp rebuilds the index with `REINDEX INDEX CONCURRENTLY`, so reads and
writes continue during the operation. The call may take several minutes on a
large corpus.

The two import commands call the same endpoint after they insert, update or
delete rows. Run `reindex-bm25` manually when that call did not happen, for
example when an import reported `reindexed=false`. The command takes no path:
the index covers the whole database. If the response still reports a mutable
segment, the command logs a warning.

### `import-single-documents <path>`

Imports each Markdown file as a row of `hierarchical_content_nodes`, then its
chunks as rows of `content_chunks`. The command sends
`PUT /api/v1/admin/hierarchical-content-nodes/sync` and
`PUT /api/v1/admin/hierarchical-content-chunks/sync`, then asks the webapp to
reindex the BM25 index when something changed.

```sh
$ sklein-bibliography-corpus-indexer import-single-documents ./contents/single-document-texts --dry-run
$ sklein-bibliography-corpus-indexer import-single-documents ./contents/single-document-texts/mr-phi
$ sklein-bibliography-corpus-indexer import-single-documents ./contents/single-document-texts --prune
```

`--prune` deletes rows whose `markdown_source_file` is no longer in the imported
directory. It only works with a directory. `--skip-embeddings` imports documents
only. `--require-embeddings` fails when a document has no sidecar. By default, a
document without a sidecar is imported and its embeddings are reported as
missing.

The command also imports any folder outside `books/`. A document in `derived/`
needs an explicit `slug` and a `derivative` block; see
[Document frontmatter](#document-frontmatter).

### `import-books <path>`

Reads each book's `config.yaml` (title, slug, nanoid, bibliography, excluded files) and
the Markdown files under `markdown/`, builds the work/part/chapter tree from
their `path` and their `00-index.md` pages, and sends it to the same sync
endpoint. A chapter can declare its own `nanoid` in its frontmatter. Sections with a sidecar and its binary also get their chunks. The
command also uploads the book's top-level `.epub` and `.pdf` source files to
the object storage through the admin API.

`toc.yaml` is input for `epub-to-markdown` only. `import-books` never reads it:
the Markdown file paths give the hierarchy, and every directory stores its title
and content in `00-index.md`. The importer supports only the latest
`epub_to_markdown_schema`; run `epub-to-markdown migrate` on an older corpus.
Every Markdown file that is not listed in `config.exclude` becomes a node.

```sh
$ sklein-bibliography-corpus-indexer import-books ./contents/books
$ sklein-bibliography-corpus-indexer import-books ./contents/books/wealth-of-nations --dry-run
$ sklein-bibliography-corpus-indexer import-books ./contents/books --prune --require-embeddings
$ sklein-bibliography-corpus-indexer import-books ./contents/books --skip-source-files
```

`--prune` deletes book nodes whose slug is no longer in the imported tree. It
is scoped to the book slug, so it never touches the other books.

Each source file is hashed with SHA-256 and streamed to
`PUT /api/v1/admin/hierarchical-content-nodes/<slug>/source-files/<file-name>`.
An unchanged file is not uploaded again. `--skip-source-files` keeps the files
off the object storage; the Markdown import still runs. When a book's
`bibliography.source_kind` is `epub` or `pdf` and no local file exists, the
command logs a warning and continues.

`import-books` currently rejects an explicit `slug` or a `derivative` block in a
book section. A derived book needs a parallel tree and is not supported yet.

### `import-collections <path>`

Imports collection pages. The path is a `collections/` directory or one
collection directory; it does not need to be inside `contents/`.

```text
collections/
└── democratie/
    ├── config.yaml
    ├── body.html
    └── script.js # optional interactions
```

`config.yaml`:

```yaml
title: Démocratie et mathématiques
owner_email: owner@example.com
slug: democratie # optional, the directory name by default
nanoid: "a1b2c3d4e5" # optional, the collection reference
draft: false # optional, true (draft) by default
visibility: public # optional, private (default), shared or public
shared_with: # optional, emails of the users when visibility is shared
  - bob@example.com
items:
  - wealth-of-nations
  - a-philosophy-of-software-design
```

An entry of `items` is a content node slug or a content node nanoid. The sync
endpoint stores the nanoid, because a slug follows the source path and changes
on a rename. An unknown reference, or two references to the same node, stops the
import with an error.

A collection is a draft by default: only its owner can see it. Set `draft: false`
to publish it. A published collection stays private to its owner by default.
Set `visibility: public` to make it visible to every user, or `visibility: shared`
with `shared_with` to share it with existing users by email. The sync replaces
the values on every import, so an existing `config.yaml` without `draft: false`
turns its collection into a draft at the next import.

`body.html` is required and limited to 262144 bytes. It is a semantic HTML
fragment: no image, no inline style, no iframe, no form and no script. The
command warns when the file contains one of those constructs.

The command extracts the `/documents/<nanoid>/` links from the body and warns
when a nanoid is not in the corpus. A dead link does not stop the import. Run
`assign-nanoids` first when the body must cite stable document links.

```sh
$ sklein-bibliography-corpus-indexer import-collections ./collections --dry-run
$ sklein-bibliography-corpus-indexer import-collections ./collections
$ sklein-bibliography-corpus-indexer import-collections ./collections/democratie
```

The command sends one batch to `PUT /api/v1/admin/collections/sync` and prints
the URL of each collection page.

### `delete-collection <nanoid>`

Deletes one collection page by its nanoid. The nanoid is the stable reference
printed by `import-collections`, for example `0obqvfa4xy`. The command takes no
path and never edits the local `collections/` directory. The collection items
cascade with the page.

```sh
$ sklein-bibliography-corpus-indexer delete-collection 0obqvfa4xy --dry-run
$ sklein-bibliography-corpus-indexer delete-collection 0obqvfa4xy
```

`--dry-run` reports the delete without writing. The command sends one target in
the `delete` array of `PUT /api/v1/admin/collections/sync`.

The command exits with `1` when no collection matched the nanoid, so a typo does
not pass for a success. The endpoint stays idempotent and reports `deleted: 0`.

### `print-collection-skill`

Prints the `collection-content` skill. It explains how to write
`collections/<slug>/config.yaml`, the page `body.html`, its utility classes,
custom CSS and the optional `script.js` interactions. The output is the
Markdown file as-is, so a redirect gives a usable skill file:

```sh
$ sklein-bibliography-corpus-indexer print-collection-skill > collection-content.md
```

The command needs no webapp, no token and no path. It writes nothing else on
standard output; the logs go to standard error.

### `print-page-skill`

Prints the `page-content` skill. It explains how to write and edit instance
pages and slideshows: bucket keys, frontmatter fields, Markdown rules, slide
separators and the footer manifest. Publishing the files is the project's own
step. The output is the Markdown file as-is:

```sh
$ sklein-bibliography-corpus-indexer print-page-skill > page-content.md
```

The command needs no webapp, no token and no path. It writes nothing else on
standard output; the logs go to standard error.

## Output and exit codes

Log lines go to stderr, so stdout stays free. Each line carries a time, a level
and the relevant fields; `--verbose` adds debug lines and the stack trace of an
error.

The command exits with `0` on success and `1` on failure.

## Shell completion

```sh
$ sklein-bibliography-corpus-indexer completion >> ~/.zshrc
```

## Install the development version globally on your workstation

To run the CLI from other projects while working on its source, link the checkout
into `~/.local/bin` instead of installing the published package:

```sh
$ cd packages/cli
$ mise run install-cli-to-local-bin
```

Run `pnpm install` at the workspace root first, because the linked script resolves
its dependencies from `packages/cli/node_modules`.

The task symlinks `src/cli.js`, so the command runs the working tree and every edit
is active on the next call. It creates no global package state. Remove the link
with `mise run uninstall-cli-from-local-bin`.

## Publishing

The package is published by hand, by the maintainer. Bump `version` in
`package.json`, then run the mise task from the package directory:

```sh
$ cd packages/cli
$ pnpm login          # once, with an account allowed to publish the package
$ mise run publish-to-npmjs
```

The task checks the npm session with `npm whoami`, then runs `npm publish`. It
publishes the version written in `package.json`, so bump it first.

Run `mise trust` once in `packages/cli`: mise ignores a configuration file it has
not trusted yet, and the task stays invisible until then.

The tarball is built from the `files` field of `package.json`: it contains
`src/`, `README.md`, `LICENSE` and `package.json`. The `mise.toml` file of the
package is not published.

To read the tarball contents without publishing:

```sh
$ cd packages/cli
$ npm pack --dry-run
```

## License

MIT.
