# Book Imports

## Purpose

The import pipeline accepts an uploaded EPUB or PDF file and turns it into a
book in the corpus. The admin CLI and the private admin API drive it. This page
describes the data, the stages, the cache and the state transitions.

The rationale lives in [ADR 013](../decisions/2026-12_013-import-pipeline.md).

## Tables

- `imports`: one uploaded source file. It stores the source metadata and object
  key, `root_nanoid`, readable and final slugs, state, stage options, pause and
  pause now requests, slug conflict confirmation and dates. `requested_at` is the
  time the latest request was received, including upload; a rerun sets it to
  `now()`. Pause, pause now, resume and retries keep it unchanged. The displayed
  total duration runs from `requested_at` to `finished_at`, or to the current
  time while the import is unfinished; it counts upload, queue time, pauses,
  retries and waiting for confirmation. A cancelled import is terminal and
  cannot resume; a rerun from a stage can restart it once running jobs stopped. `max_documents` and
  `max_chunks_per_document` store optional administrator test limits; `NULL`
  keeps the full import for that dimension.
- `import_stages`: seven rows per import created with it, in fixed order:
  `metadata` (1), `toc_review` (2), `markdown` (3), `markdown_clean` (4),
  `chunks` (5), `embeddings` (6), `index` (7). A disabled stage is `skipped`
  with `result.reason = option_disabled`. `batch_id` points to the last job
  batch of a parallel stage; the planner also stores `cache_key` and
  `artifact_prefix` while the stage is still `running`.
- `import_tasks`: child tasks created by a stage for its units of work. Each
  row belongs to one `import_stages` row and carries a stable zero-based
  position, title, state, cache key, result and dates. A planner writes all
  rows as `pending` (or `succeeded` for cache hits) before creating the job
  batch. A rerun deletes the tasks of the reset stages; deleting a stage
  cascades to its tasks.
- A successful `index` stage inserts a `bm25.reindex` job in the same
  transaction that marks the import `succeeded`. Each import has its own job;
  the job retries after 60 seconds when `REINDEX CONCURRENTLY` fails.
- `cost_entries.import_id` and `cost_entries.stage_id`: link a paid call to its
  import and stage when it belongs to one.

The DDL and `COMMENT ON` text live in
[`sqls/migrations/00058_imports.sql`](../../sqls/migrations/00058_imports.sql),
[`sqls/migrations/00065_import_test_limits.sql`](../../sqls/migrations/00065_import_test_limits.sql)
and [`sqls/schema.sql`](../../sqls/schema.sql).

## Stored functions

All functions live in [`sqls/functions.sql`](../../sqls/functions.sql), are
reloaded on every `pnpm migrate` and use named arguments at call sites.

- `create_import_with_stages(...)`: inserts the import with a reserved id, its
  seven stages, `requested_at` (the supplied timestamp, default `now()`) and
  the optional limits `max_documents` and `max_chunks_per_document`; skips
  disabled stages; starts paused when `pause_at_stage` is `metadata`. The
  upload routes pass the time captured at the start of the POST, so upload
  streaming counts in the duration.
- `create_import_with_stages_and_first_job(...)`: calls the creation function
  and inserts the first `import.stage` metadata job in the same transaction,
  except when the import starts paused before metadata.
- `start_import_stage(_import_id, _stage)`: claims a stage for the worker and
  returns `running`, `paused`, `waiting_confirmation` or `already_completed`.
  The stage JSON carries `batch_id`.
- `plan_import_tasks(_stage_id, _tasks)`: inserts or updates the planned task
  rows of one stage from an ordered JSON array. It resolves `parent_position`
  to the parent task id and keeps an already succeeded task when the plan sends
  it as pending again.
- `pause_import_task(_stage_id, _position)`: marks one pending or running task
  `paused` without failing it; an already succeeded task is left unchanged.
- `start_import_stage_batch(...)`: locks a running stage, calls
  `enqueue_job_batch` and stores `batch_id`, `cache_key` and `artifact_prefix`
  on the stage in the same transaction.
- `complete_import_stage_and_enqueue_next(...)`: marks the stage succeeded,
  stores metadata fields on `imports`, stops in `waiting_confirmation` on a
  slug conflict, or schedules the next handled pending stage in the same
  transaction.
- `schedule_next_import_stage(_import_id, _after_position, _handled_stages)`:
  pending stages without a handler before the next handled stage become
  `skipped` with `reason = handler_not_available`; no later handled stage leaves
  the chain stopped; a pause_at_stage request stops before the target. It
  inserts the `import.stage` job and sets the import `pending`.
- `fail_import_stage(_import_id, _stage, _error)`: marks the stage and import
  `failed` with the truncated error. The job queue handles retries and calls
  `start_import_stage` again on the same attempt.
- `confirm_import_slug(_import_id, _handled_stages)`: confirms a readable slug
  conflict in `waiting_confirmation`, sets `slug_confirmed_at`, clears the
  error and schedules the next handled stage after metadata.
- `pause_import_before_stage(_import_id, _stage)`: stores
  `pause_at_stage` when the target stage is still pending; a running or
  finished stage is refused. The pipeline stops before that stage.
- `resume_import_stage(_import_id, _handled_stages)`: clears `pause_at_stage`
  and `pause_now_requested_at`; a paused import resets a pause-now-paused stage
  to pending and schedules the next handled stage. On a running import it
  cancels a pending scheduled pause or pause now request.
- `request_import_pause_now(_import_id)`: sets `pause_now_requested_at`; pauses
  immediately when no stage is running, otherwise the running stage stops at
  its next checkpoint. `pause_import_stage_now(_import_id, _stage)` marks the
  paused stage without failing it so resume reuses its cache.
- `cancel_import(_import_id)`: cancels an active import permanently. It sets
  `state = cancelled` and `finished_at`, clears the pause fields, marks active
  batches cancelled, marks pending jobs failed with `import cancelled`, and
  marks pending, running or paused stages and tasks skipped with
  `result.reason = import_cancelled`. Running jobs stop at their next
  checkpoint; cache, costs and history stay. Refuses finished imports.
- `rerun_import_from_stage(_import_id, _from_stage, _handled_stages)`:
  resets the chosen stage and later non-disabled stages to pending, clears
  their cache key, artifact prefix, result and error, sets `requested_at` to
  `now()`, keeps `batch_id` as the previous batch reference, keeps
  `cost_entries`, cached artifacts and the test limits, and schedules the next
  handled stage. Refuses any active job whose payload carries the import id
  (stage, batch child or finalizer) and a disabled skipped stage as the start
  stage.
- `import_stage_position(_stage)`: returns the fixed stage order.

## Administrator test imports

The admin import creation route accepts optional `max_documents` and
`max_chunks_per_document` parameters. The CLI exposes them as
`--max-documents` and `--max-chunks-per-document`, and `--test-mode` sets the
defaults 4 and 2. The admin upload form offers a test mode box with the same
defaults. These limits are stored on `imports`; they are not part of end-user
import flows.

- `max_documents` limits the `markdown` stage to the first N Markdown content
  documents in reading order. Parent `00-index.md` pages required by the book
  tree are kept and do not count toward N. Later stages read the Markdown files
  in the stage cache, so `markdown_clean`, `chunks`, `embeddings` and `index`
  work on this subset.
- `max_chunks_per_document` limits the `chunks` stage to the first N chunks of
  each document before it writes the sidecar and manifest `chunk_count`.
  `embeddings` and `index` receive only these chunks. `markdown_clean` still
  processes every paragraph of the selected documents.
- The stage cache keys include a limit only when it is set, so full imports
  keep their existing cache keys. A rerun keeps the limits of its import. To
  run a complete import after a test import, delete the book and create a new
  import from the source file.

Stage transitions ack the job `import.stage` with payload
`{ "importId": "<id>", "stage": "<stage>" }`. The worker touches one job at a
time. The `markdown_clean` and `embeddings` stage handlers can return a
`deferred` outcome after starting a job batch; `runImportStage` then leaves the
stage `running` without calling `complete_import_stage_and_enqueue_next`. The
batch finalizer completes the stage on success or marks it failed when a child
job failed for good.

`cancel_import` marks the import `cancelled` before the worker reaches its next
checkpoint. The checkpoint throws `ImportCancelledError`; the stage runner and
batch handlers return a `cancelled` result without failing the stage, retrying
the job or finishing the batch. Pending jobs and active batches were already
stopped by `cancel_import`. A rerun from a stage can restart the import once
no running job remains.

## Cache layout

The imports bucket is `sklein-bibliography-corpus-imports` by default
(`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_IMPORTS_BUCKET`). `cache/README.md` is
uploaded there by `src/ensure-bucket.js` on every startup.

- Source object: `imports/<import-id>/source/<file-name>`.
- Stage artifacts: `cache/<source-sha256-hex>/<stage>/<cache-hash>/`.
  - The cache hash is `sha256` of the canonical JSON of source hash, stage,
    stage options and the pipeline code version. The metadata stage includes
    `root_nanoid` in its options, so a deleted source imported again gets its
    own config and root slug. It also includes the published root slug when
    that node exists, so a rerun keeps the slug.
  - `metadata` writes `config.yaml`, `toc.raw.yaml` and `openlibrary.json`.
- `toc_review` writes `toc.yaml`, and `batch-job.json` while a Mistral batch
  job is pending.
- `markdown` writes `toc.yaml` and `markdown/<file>.md`, with extracted images
  under `markdown/images/`. One `import_tasks` row tracks each Markdown file.
- `markdown_clean` writes cleaned `markdown/<file>.md` files,
  `clean-report.yaml` and one per-file statistics JSON under
  `files/<parent-position>.json`. Each Markdown file is a parent task and each
  LLM batch is a child task in `import_tasks`.
- `chunks` writes one `markdown/<file>.md.yaml` sidecar per included Markdown
  file. Each sidecar follows the CLI schema 2 and one `import_tasks` row tracks
  it.
- `embeddings` writes one `markdown/<file>.md.embeddings.bin` and the completed
  sidecar with its embedding fields. One `import_tasks` row tracks each batch.
  Each batch cache entry is stored as `batches/<cache-hash>.json` under the
  stage prefix before the finalizer assembles the files.
- LLM responses: `cache/llm/<provider>-<model>/<prompt-version>/<request-hash>.json`.
  The request hash includes the model, prompt, schema and `reasoning_effort`.
- Final book: `books/<root-nanoid>-<title-slug>/`.

Completed cache entries are reused by retries, reruns and resumes. Deleting a
stage prefix forces the stage to run again.

## Admin API and CLI

- `POST /api/v1/admin/imports?file_name=<name>` streams the raw EPUB or PDF
  body into `imports/<id>/source/<file-name>` with `Content-Length` and
  `X-Content-SHA256`. Options: `toc_review=0|1`, `markdown_clean=0|1`,
  `batch=0|1`, `pause_at=<stage>`. `batch=1` submits the TOC review to the
  Mistral batch API with the batch price basis. A duplicate active SHA-256
  returns `409`.
- `GET /api/v1/admin/imports` lists imports (`page_size`, `offset`).
- `GET /api/v1/admin/imports/<id>` returns the import, stages, cost totals and
  `has_active_job`.
- `POST /api/v1/admin/imports/<id>/confirm` confirms a readable slug conflict
  and continues the pipeline.
- `POST /api/v1/admin/imports/<id>/pause` with `{ stage }` requests a pause
  before a stage that has not started; `/pause-now` pauses the running stage at
  its next checkpoint; `/resume` clears the request or resumes a paused import;
  `/cancel` cancels the import permanently; `/rerun` with `{ from_stage }`
  resets from a stage and enqueues it again.
- `POST /api/v1/admin/imports/<id>/cache/clear` with
  `{ stage, file?, llm?, dry_run? }` or `{ all: true, llm?, dry_run? }`
  deletes the cache without changing the import state. The stage mode removes
  the chosen stage cache prefix and the later cached outputs: the `chunks`
  sidecars and the `embeddings` sidecars and binaries, while keeping the
  content-addressed `embeddings/batches/`. The `all` mode removes every
  recorded stage prefix of the import, including `embeddings/batches/` and
  the `index` summary. `file` is only accepted for `markdown_clean` and
  removes one Markdown file from `markdown_clean`, `chunks` and `embeddings`.
  `llm=true` removes the shared `cache/llm/...` entries of the affected
  `markdown_clean` batches. The import must have no active job. The admin
  import page offers both a per-stage action that clears and reruns, and a
  clear-all button that only deletes the cache.
- `DELETE /api/v1/admin/imports/books/<nanoid>` deletes one imported book by
  its root nanoid. `src/lib/server/imports/delete-book.js` deletes the final
  folder and source copy from RustFS, then calls `delete_imported_book` to
  delete the root node, its descendants, their chunks and the
  `content_node_source_files` rows, and sets `imports.root_deleted_at`. The
  import, stages, tasks, cache and cost entries stay. An active import job
  returns `409`. The admin detail page delete form calls the same module.
- CLI commands: `beta import create <file>`, `beta import list`,
  `beta import show <id> [--watch]`, `beta import confirm <id>`,
  `beta import pause <id> --at <stage>`, `beta import pause <id> --now`,
  `beta import resume <id>`, `beta import cancel <id>`,
  `beta import rerun <id> [--from <stage>]`,
  `beta import cache-clear <id> --stage <stage> [--file <chemin>] [--llm] [--dry-run]`
  or `beta import cache-clear <id> --all [--llm] [--dry-run]`,
  `beta book delete <nanoid>`.

## Slug conflict

After metadata, `findSlugConflictRootNanoid` looks for another active import
with the same `title_slug` and a different SHA-256, or a root content node with
the same slug. When found, the metadata completion stores
`slug_conflict_root_nanoid` and sets the import `waiting_confirmation` without
a next job. `confirm` records `slug_confirmed_at` and schedules the next
handled stage.

## Metadata stage

The `metadata` stage is handled by
`src/lib/server/imports/metadata-stage.js`. It reads the source object from the
imports bucket, extracts metadata and the raw TOC with the reader for the
source type, and writes `config.yaml`, `toc.raw.yaml` and `openlibrary.json` to
the stage cache. When a root content node with `root_nanoid` is already
published, the stage keeps its slug for `config.yaml` and derives `title_slug`
from that slug, so only the displayed title changes on a rerun. The EPUB reader
(`readers/epub.js`, using `fflate` and `fast-xml-parser`) and the PDF reader
(`readers/pdf/`, using `unpdf`, the outline or the typography fallback) produce
the same artifact shape, including `publisher` and `isbn` when the source
carries them. TOC nodes without a non-empty title are dropped before
annotation; children of an untitled node move up one level. The stage result
lists title, authors, contributors, language, publisher, ISBN, dates,
`title_slug`, `root_slug`, `toc_entries`, `artifacts`, `cache_hit` and the Open
Library summary. A cache hit reads the three artifacts without re-extracting
the source or calling Open Library again.

Before writing `config.yaml`, the stage looks up the book on Open Library. It
uses the ISBN edition endpoint first, then the title and author search
endpoint. Author names are normalized so `Stiegler, Bernard` matches `Bernard
Stiegler`. A title and author match requires the normalized title to equal the
candidate title, at least one matching author when the source lists authors,
and a compatible edition language. A title-only search is accepted only when
Open Library reports one result. When no ISBN and no title are available, the
lookup is skipped.

When the strict title and author match fails, the stage retries with the base
title (the part before a colon and before a comma followed by a volume word
such as `Tome`). When exactly one work matches the base title, authors and
language, the stage uses it without calling the LLM. When several works match,
the stage keeps them as ambiguous candidates.

If the book still has no single match and the source lists an author, the stage
runs an LLM fallback when an LLM API key and import attribution are available.
It searches Open Library by author only, filters and ranks the works by author,
language and title tokens, and keeps up to 30 candidates. Mistral 5 Nano
receives the local title, authors, language and the candidate list with a
strict JSON schema. The response must select only candidate ids from the list
and return `matched`, `ambiguous` or `not_found`. The stage validates the
selected ids locally; an invalid response, an LLM error or a missing API key
never fails the import. Each LLM call records its cost with `origin = import`
and `operation = openlibrary_match` on the metadata stage.

The lookup result is written to `openlibrary.json` with status `matched`,
`ambiguous`, `not_found`, `skipped` or `unavailable`. It contains the query,
the selected match, ambiguous candidates and the LLM details when the fallback
ran. A network failure is logged and never fails the import. The request sends
the `User-Agent` built from
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_OPENLIBRARY_CONTACT`, which defaults to
`contact@stephane-klein.info`.

Author names are written in first name then last name order. The readers, the
Open Library merge and `normalizeAuthors` turn `Doe, Jane` into `Jane Doe`.

Open Library fills only missing fields. Authors and
`original_published_date` may come from any match. When the match comes from an
ISBN lookup, `publisher`, `edition_date` and `isbn` are also filled when absent.
A title and author match keeps edition-specific fields (`publisher`,
`edition_date`, `isbn`, `edition_key`) in `openlibrary.json` as suggestions but
does not merge them into `config.yaml`, because the selected edition may not be
the file's edition. Dates are normalized to partial ISO dates (`YYYY`, `YYYY-MM`
or `YYYY-MM-DD`). The `publisher` and `isbn` fields written to `bibliography` in
`config.yaml` travel in the node metadata.

The source language is normalized to `fr` or `en`; regional tags such as
`fr-FR` and `en-US` keep their primary subtag. When the source language is
missing or unsupported, the normalized Open Library language may supply `fr` or
`en`. Any other language fails the `metadata` stage before `config.yaml` is
written and before the paid stages run. The CLI `import-books` command applies
the same language normalization before its sync request.

The worker handler is `runImportStage` in
`src/lib/server/imports/stage-runner.js`; `handledImportStages()` lists the
stages that have a handler.

## TOC review stage

The `toc_review` stage is handled by
`src/lib/server/imports/toc-review-stage.js`. It reads `config.yaml` and
`toc.raw.yaml` from the completed `metadata` stage cache and writes the reviewed
`toc.yaml` to its own cache. The review uses the Mistral Chat Completions API
with `mistral-5-nano` by default, strict JSON schema output and
`reasoning_effort` (`high` by default; `low`, `high` or `max` for this model).
The prompt lists entries in flat pre-order with ids `e0`, `e1`, and so on.
Raw TOC entries without a title are ignored before the prompt and validation;
children of an untitled container keep their place at the container's depth.
The model can change only each entry's title and hierarchy depth. The output
token limit is the larger of 16 384 tokens and 300 tokens per entry, capped at
65 536 tokens, so the reasoning budget does not consume the whole JSON output
allowance. A truncated response (`finish_reason = length`) or an empty text is
rejected with the finish reason, output tokens and token limit in the error.
The error is non-retryable, so the worker marks the stage and job failed
without repeating the paid call.
The code
keeps the raw entry order and the original `slug`, `path` and `href` values,
and rejects missing, duplicate, unknown or empty entries. Titles are whitespace
normalized; every top-level entry gets depth 1 and a depth jump is capped at one
level more than the previous entry.

Each API response is cached under `cache/llm/...` after the TOC output passes
validation. The cache key includes the provider, model, prompt version, prompt
messages, schema, optional temperature, token limit and reasoning effort. A
cache hit makes no provider call and writes no `cost_entries` row. A new call
records one `cost_entries` row with `origin = import`, `operation = toc_review`,
the import and stage ids, input and output tokens, cached input tokens from
`prompt_tokens_details.cached_tokens`, and the `list_price` or `batch` basis.
The response parser accepts `message.content` as a string or as a Mistral chunk
list; only `text` chunks are concatenated and `thinking` chunks are ignored.

With `llm_batch_enabled`, the stage submits one inline Mistral batch job with
`POST /v1/batch/jobs` and polls `GET /v1/batch/jobs/<id>` at each checkpoint.
The job id and request hash are written to `batch-job.json` in the stage cache
before polling, so a retry resumes the same batch job instead of submitting a
second one. When the job succeeds, the stage downloads the output file, reads
the line with `custom_id = toc_review` and records the cost with the `batch`
price basis. A batch job that does not finish before the configured timeout
fails the stage; a retry reuses the stored batch job id.

The stage result lists the provider, model, reasoning effort, prompt version,
batch flag and batch job id, raw and reviewed entry counts, changed title and
depth counts, `cache_hit`, `llm_cache_hit`, tokens, cost and the `toc.yaml`
artifact. One `import_tasks` row tracks the stage. An empty TOC writes an empty
`toc.yaml` without an API call. The stage requires
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY` and uses the provider, model,
reasoning effort, base URL and timeout settings documented in the README.

## Markdown stage

The `markdown` stage is handled by
`src/lib/server/imports/markdown-stage.js`. It reads `config.yaml` and
`toc.raw.yaml` from the completed `metadata` stage cache. When the `toc_review`
stage succeeded, it reads the reviewed `toc.yaml` from the `toc_review` cache;
otherwise (a disabled or skipped review) it falls back to `toc.raw.yaml`. It
splits the EPUB spine or rendered PDF pages into Markdown files with the ported
`epub-to-markdown` algorithm, writes a deterministic `toc.yaml` copy of the
selected TOC, and extracts referenced images to `markdown/images/`. EPUB images
are read from the archive. The PDF reader extracts visible images as PNG with
their page bounds and uses the embedded font names to keep italic and bold text.
It also reads stroked rectangles drawn around text to turn boxed passages into
callouts. Headings are placed at their real position on the page, including
wrapped headings below the top of the page. An outline entry that targets a
blank page searches the next pages for its heading. Internal link annotations
pair footnote markers with small-font note blocks such as `[1] ↑ ...`
or `1. ...`. The PDF reader
emits the references and definitions for the shared footnote collector, which
turns them into Markdown footnotes. Each output file is cached and tracked by
one `import_tasks` row. A cached file is reused without being rewritten.

The markdown stage runs the deterministic EPUB structure analysis described
below. When ambiguous blocks remain, it may call the LLM fallback. The stage
result stores the structure counts under `structure` and the fallback summary
under `structure.llm`.

### Callouts

A callout uses the blockquote alert syntax. The marker is the first line of the
blockquote:

```markdown
> [!ENCADRÉ]
>
> Texte de l'encadré.
```

The renderer supports `NOTE`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION` and
`ENCADRÉ`. A title can follow the marker on the same line. An unknown marker
stays a normal blockquote. The renderer emits an `<aside class="callout">`
block with a title paragraph. Callouts do not receive `quote_kind` or
`quote_attribution`, and `markdown_clean` leaves their lines unchanged because
they start with `>`. The PDF reader emits `ENCADRÉ` for text inside a stroked
box. Other indented PDF blocks become standard blockquotes.

### EPUB semantic conversion

The EPUB converter keeps the document structure in standard Markdown. It uses
no custom container or raw HTML.

Before conversion, the stage reads the EPUB stylesheets, the `<style>` blocks
and the inline `style` attributes. It computes the style of each block and
finds the most common paragraph style in the book. It then compares each block
with that baseline.

- Standard `h1` to `h6` elements become headings, including when no TOC anchor
  points to them. The shallowest native heading level in a section maps to
  `##`, the next level to `###`, and so on.
- Elements whose class, id, role or `epub:type` contains a structural word such
  as `quote`, `citation`, `cita`, `exer`, `exergue`, `epigraph`, `author` or
  `auteur` receive the matching role. Word matching splits `div-cita` into
  `div` and `cita`.
- A container with large left and right margins or padding, or with indentation
  and a smaller font, becomes a blockquote. A right-aligned smaller block also
  becomes a blockquote. The converter ignores first-line `text-indent`,
  centered blocks, tables, figures, notes and boxes with a background or
  border.
- Consecutive visually indented paragraphs become one blockquote.
- Inside a blockquote, the last paragraph becomes an attribution line starting
  with `— ` when it has an attribution class, starts with `— `, or has a
  different right-aligned or smaller style.
- A paragraph whose class contains `pre-tit` or a `pre` plus title word becomes
  a pre-title heading. Classes with a level word such as `niv1` or `level-2`
  become headings unless they also carry a body-text word such as `txt`. A
  `pre-title` shifts the numbered headings one level deeper.
- A verse container class and its verse line paragraphs become a blockquote
  with one verse line per line and a Markdown hard line break.
- A footnote definition drops the leading period left after removing the note
  marker in the source.

### Structure LLM fallback

When a block looks like a quote or a heading but the deterministic rules cannot
decide, it becomes a candidate. Examples are a block with one small indent, a
right-aligned block, or a short bold paragraph. The stage sends candidates to
the configured Mistral model in batches of at most 40. Each candidate carries
its tag, class names, text excerpt, computed style features and nearby text.

The prompt `markdown-structure-v1` asks for strict JSON schema output with a
`blocks` list. Each entry carries the candidate `id` and one role: `quote`,
`attribution`, `pre_title`, `heading_1` to `heading_4`, or `normal`. The
validator rejects missing, duplicate or unknown ids and invalid roles.

The fallback uses the shared LLM cache under `cache/llm/`. A cached response
makes no provider call and records no cost. A new call records one
`cost_entries` row with `origin = import`, `operation = markdown_structure`,
the import and stage ids and the `list_price` basis. The LLM configuration and
prompt version are part of the markdown stage cache options.

A missing API key, an invalid configuration, a network error or an invalid
response never fails the markdown stage. The stage logs a warning and keeps all
ambiguous blocks as ordinary paragraphs. The stage result reports the fallback
status, cache hits, tokens and cost under `structure.llm`.

### Structure diagnostics

The stage result contains a `structure` object with the counts
`semantic_quotes`, `style_quotes`, `attributions`, `semantic_headings`,
`style_headings`, `ambiguous_quotes`, `ambiguous_headings`, `verse_blocks`,
`llm_quotes`, `llm_headings`, `llm_normal` and `candidates`. The `llm` entry
holds the status (`resolved`, `skipped` or `error`), the reason when skipped,
the prompt version, cache hits, tokens and cost.

## Markdown clean stage

The `markdown_clean` stage is handled by
`src/lib/server/imports/markdown-clean-stage.js`. It reads the Markdown files
from the completed `markdown` stage cache and writes cleaned copies under
`markdown/` in its own cache, plus `clean-report.yaml`. Only plain prose
paragraphs are sent to the LLM. Headings, lists, blockquotes, tables, fenced
code, footnote definitions, images and paragraphs with hard line breaks stay
unchanged. Soft-wrapped lines are joined with spaces for the model, and a
changed paragraph is wrapped again with `max_line_length`.

The prompt `markdown-clean-v1` asks for strict JSON schema output with an
`edits` list. Each edit carries a 1-based batch paragraph number, an exact
`before` substring and an `after` replacement. The local validator rejects an
edit when the paragraph is out of range, the replacement is empty or
multiline, the length delta exceeds 12 characters, `before` does not occur
exactly once, digits or sentence count change without an accepted OCR context,
or the Markdown syntax structure changes. Rejected edits stay unchanged and
are recorded in the report; an invalid overall LLM response fails the stage.
Applied and rejected examples are capped in the report.

The output token cap scales with the prompt size: eight tokens per estimated
input token (three input characters per token), with a minimum of 8192 and a
maximum of 65536 tokens. When Mistral returns `finish_reason = length` or no
text chunk, the stage retries once with the cap doubled (up to 65536). Each
provider call records its cost. If the second response is still truncated or
empty, the stage fails with an explicit error showing the finish reason,
output tokens and cap. That error is non-retryable at the job level, so the
worker does not repeat the paid call.

LLM responses use the shared `cache/llm/...` cache and the same Mistral
provider, model, `reasoning_effort` and JSON chunk parser as `toc_review`. The
cache key omits `max_tokens`, so changing the output cap reuses valid cached
responses; the stage also looks up the legacy key with `max_tokens = 8192` for
responses cached before that change. Each provider call records one
`cost_entries` row with `origin = import`, `operation = markdown_clean`, the
import and stage ids and the `list_price` basis. A cached response records no
new cost. The stage uses the synchronous Mistral API for now; batch mode for
`markdown_clean` is left for iteration 8. Its cache key includes the `markdown`
stage key, provider, model, `reasoning_effort` and prompt version.

The `markdown_clean` stage job first plans every Markdown file and every LLM
batch. It writes all `import_tasks` rows, stores the stage cache key and
artifact prefix on `import_stages`, and starts a job batch with one
`import.markdown_clean.file` job per Markdown file. The plan is reused when the
planner is retried; completed tasks keep their state on resume.

Each file job reconstructs its batch requests from the input file, uses the
shared LLM cache, writes the cleaned file and a per-file statistics file, and
marks its `import_tasks` parent and child rows succeeded. When it hits a pause
now request at a checkpoint, it marks its tasks paused, pauses the stage and
cancels the batch; resume starts a new batch for unfinished files. When the last file
job is terminal, the batch enqueues one `import.markdown_clean.finalize` job.
The finalizer aggregates the per-file statistics, writes `clean-report.yaml`,
and completes the stage through `complete_import_stage_and_enqueue_next`. It
marks the stage failed when a child job failed for good.

Each Markdown file has one parent `import_tasks` row; each LLM batch is a child
row with its paragraph count, applied and rejected edits, input tokens, output
tokens and cost. The parent row stores the same input tokens, output tokens and
cost for the file. A stage cache hit reuses the cleaned files and report without
a provider call, marks all tasks succeeded and copies the per-file statistics
into the parent task results. The result lists the provider, model, reasoning
effort, prompt version, files, paragraphs, batches, edits applied and rejected,
LLM cache hits, `cache_hit`, tokens, cost and the `markdown/` and
`clean-report.yaml` artifacts.

## Chunks stage

The `chunks` stage is handled by `src/lib/server/imports/chunks-stage.js`. It
loads `config.yaml` from the metadata cache and reads the Markdown files from
the `markdown_clean` cache when that stage succeeded, otherwise from the
`markdown` cache. It includes the selected `markdown_clean` cache key in its
own options. It builds the same book tree as the CLI and skips `config.exclude`
files. It chunks each included file with the ported CLI algorithm and writes
one `.md.yaml` sidecar with manifest schema version 2. The sidecar manifest
contains the source file, content hash, tokenizer, chunk limit, splitter and
chunk count. Each included file is one cached, tracked task; a cached sidecar
is reused without being rewritten.

The chunker recognizes standard blockquotes. A quote before the first body
paragraph gets `quote_kind: exergue`; a later quote gets `quote_kind: citation`.
A final paragraph starting with `— ` gives `quote_attribution`, stored without
the dash. A quote without attribution has only `quote_kind`. Every chunk from a
long quote keeps both fields. Ordinary chunks omit them. These optional fields
travel through the sync API into `content_chunks.quote_kind` and
`content_chunks.quote_attribution`.

## Embeddings stage

The `embeddings` stage reads the chunk sidecars from the `chunks` cache and
groups their embedding inputs into batches of at most 128 texts or 200,000
characters, matching the CLI. The input format is `heading_path_quote_text_v2`.
A quote chunk receives a prefix naming its type, its attribution and the fact
that the words are not the document author's own.

The stage job plans one batch per `import_tasks` row, marks tasks of already
completed files succeeded, stores the stage cache key and artifact prefix, and
starts a job batch with one `import.embeddings.batch` job per remaining batch.
A child job reconstructs its texts from the chunk sidecar, reads or computes
the batch cache JSON and updates its task. The batch result is cached under the
stage prefix, so a retry, resume or pause now reuses completed batches without a
new provider call. A cached batch records no new `cost_entries` row; every
provider call records one row with `origin = import` and the import and stage
ids. The last terminal child enqueues one `import.embeddings.finalize` job; the
finalizer reads the batch caches in plan order, verifies counts, writes each
`.embeddings.bin` file in CLI format version 2 and completed sidecar with its
embedding fields, including empty documents, and completes the stage. A
replayed finalizer rewrites the same files without calling the provider. A
child pause now pauses its task, pauses the stage and cancels the batch; resume
creates a new batch for unfinished tasks.

One `import_tasks` row tracks each batch. Provider calls become concurrent
between batch jobs, so the import queue concurrency per worker controls the
provider load; a global cap across pods remains a separate concern.

## Index stage

The `index` stage is handled by `src/lib/server/imports/index-stage.js`. It
reads the metadata, markdown, chunks and embeddings caches, builds the root and
child nodes with the shared book tree rules, and validates every chunk sync
request before changing the application data. It reads the cleaned Markdown
files when `markdown_clean` succeeded, otherwise the raw Markdown files. It
streams the uploaded source file into the sources bucket under
`books/<root_slug>/<file>` (skipping the copy when the target already has the
same checksum and size), replaces the final folder `books/<root_slug>/` in the
imports bucket from the stage caches, then syncs nodes, chunks and the
`content_node_source_files` row in one PostgreSQL transaction through the
shared modules used by the admin sync routes. The published folder takes
`toc.yaml` and `markdown/images/` from the `markdown` cache, Markdown files
from `markdown_clean` when it succeeded or from `markdown` otherwise, and
embedding files from the `embeddings` cache. All nodes, chunks and vectors are written together;
the stage only succeeds after that commit. The SQL completion transition then
marks the import succeeded and enqueues one `bm25.reindex` job for this import.
The job handler calls the same `reindexBm25()` function as the synchronous
admin reindex route and uses a fixed 60 second retry delay. A failed reindex
does not fail the import; the job keeps its error and retries until its
attempts are exhausted.

## Book images

Book images live under `books/<root_slug>/markdown/images/` in the imports
bucket. The authenticated route
`GET /documents/<nanoid>/images/<path>` resolves the root book of the document
nanoid, checks the path against the allowed raster extensions and streams the
object from RustFS. Document Markdown rendering rewrites local `images/...`
references to that route; external URLs and data URLs stay unchanged.

## Deleting an imported book

`beta book delete <nanoid>` calls `DELETE /api/v1/admin/imports/books/<nanoid>`.
The route requires the admin token and configured imports and sources buckets.
After checking that no import job or stage is active, it removes every object
under `books/<root_slug>/` from the imports bucket and the rows' source copies
from the sources bucket. It then calls the stored function
`delete_imported_book(_nanoid)`. The function locks the root node and import
row, walks the rooted subtree, deletes the subtree nodes (cascading chunks and
source links), deletes the `content_node_source_files` rows and stores
`imports.root_deleted_at`. Import history, stages, tasks, cost entries and cache
prefixes remain, and the same source SHA-256 can be imported again. When the
index stage succeeds again after a rerun, `complete_import_stage_and_enqueue_next`
clears `root_deleted_at` so the import stops showing as deleted.

## Admin web interface

The private admin pages live under `/admin/imports/` and inherit the admin
layout guard. Remote functions live in each page's `_components/*.remote.js`
and also check `locals.user.is_admin === true`.

- `/admin/imports/` uses `getImports` with `query.live` (five-second poll) over
  `get_imports_page_data`. It lists one page of 50 imports ordered by latest
  activity first, with `?page=N` pagination and a `Nouvel import` button that
  links to `/admin/imports/new/`. The activity date is the latest of the import,
  its stages and its tasks `updated_at`. Each row shows state, stage progress,
  total duration from `requested_at` to `finished_at` (or now while unfinished),
  the last activity as a relative time with the full date and time in its title,
  and an amber partial import label when a test limit is set.
- `/admin/imports/new/` holds the upload form. It sends the raw EPUB or PDF with
  `XMLHttpRequest` to `POST /admin/imports/upload`, so the browser reports upload
  progress. The route requires a signed-in administrator session and calls the
  same streaming upload helper as the admin API. The server computes the SHA-256
  while writing the object. Duplicate SHA-256 content returns a structured `409`
  and the temporary object is deleted. The signed-in administrator becomes the
  import owner. The form has an amber administrator-only test mode box; enabling
  it sends editable limits prefilled with 4 content documents and 2 chunks per
  document.
- `/admin/imports/<id>/` uses `getImport` with `query.live` (five-second poll).
  Each tick calls `get_import_page_signature`; `get_import_page_data` runs and
  yields a new value only when the signature changed. The page shows the import identity, global error,
  a partial import badge and limits when test limits are set, the seven stages
  with nested task trees, cost totals and cost lines, and artifact download
  links. `get_import_page_data` returns `tasks` per stage,
  `cost.lines`, `has_book` and the existing fields in one JSONB document. The
  page shows the total import duration from `requested_at` to `finished_at`
  (or the current time while unfinished), the request date from
  `requested_at`, each stage duration from `started_at` to `finished_at` (or
  the current time while running), and task durations when their timestamps
  exist. The total duration measures elapsed wait for the latest request; it
  counts upload, queue time, pauses, retries and confirmation waits and does
  not sum overlapping stage or task durations.
- `GET /admin/imports/<id>/artifacts/<stage>/<path>` streams a stage cache file
  or serves a directory as a ZIP archive generated with `fflate` (256 MiB
  limit). For the `index` stage, paths under `books/<root_slug>` resolve to the
  published final book folder. The route requires a signed-in administrator.
- `GET /admin/imports/<id>/artifacts/<stage>/preview/<path>` renders YAML and
  JSON artifacts in the browser. It uses the same administrator check and
  object-key resolution, limits the preview to 1 MiB, formats valid JSON and
  keeps a download link. Other files and directories use the download route.
- The detail page exposes remote forms for the admin actions: confirm a slug
  conflict, pause before a pending stage, pause now for a pending or running
  import, resume, cancel the import permanently, rerun from a non-disabled
  stage, and delete the book after an inline confirmation. The pause now form
  requests a pause of the running stage at its next checkpoint; the button
  hides while the request is pending and the page shows "Pause now requested".
  The cancel form asks for an inline confirmation, sets the import to
  `cancelled`, hides resume, and keeps the rerun action. Every form checks the
  admin session, validates its arguments with Valibot and calls the shared
  server action functions. A successful action reconnects the live detail
  query. Deleting calls the same `deleteImportedBook` module as the admin API
  route and redirects to the imports list.
- The admin nav shows the Imports link only in the admin area; non-admin users
  do not see it and receive `403` from the admin routes and remote functions.

## Local checks

- `pnpm migrate` twice applies all migrations and reloads the functions
  without notices.
- `test/imports/db.js` (in `pnpm test:db`) tests creation, stage transitions,
  idempotence and failures in rolled-back transactions.
- `mise run ensure-bucket` creates the imports bucket and syncs
  `cache/README.md`.
