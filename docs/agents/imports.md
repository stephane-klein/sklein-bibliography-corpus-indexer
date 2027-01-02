# Imports

## Purpose

The import pipeline accepts an uploaded EPUB or PDF file and turns it into a
book in the corpus. It also accepts the URL of one YouTube video and turns its
subtitles into one document. The admin CLI and the private admin API drive it. This page
describes the data, the stages, the cache and the state transitions.

The rationale lives in [ADR 013](../decisions/2026-12_013-import-pipeline.md) and, for
the videos, in [ADR 018](../decisions/2027-01_018-youtube-video-imports.md).

## Tables

- `imports`: one source, an uploaded file or a YouTube video. A video has a
  `source_url` and no file columns. It stores the source metadata and object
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
- `import_stages`: five rows per import created with it, in fixed order:
  `metadata` (1), `markdown` (2), `chunks` (3), `embeddings` (4),
  `index` (5). `batch_id` points to the last job batch of a parallel stage;
  the planner also stores `cache_key` and `artifact_prefix` while the stage is
  still `running`.
  `progress` holds the step of the current attempt, with `done` and `total` when the
  step has a known length. `createStageProgress()` in `stage-progress.js` writes it at
  most every two seconds, and at once for a new step. A write that fails never stops
  the import. `start_import_stage` clears it. After a failure or a pause, the import
  page shows where the stage stopped.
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
  five stages, `requested_at` (the supplied timestamp, default `now()`) and
  the optional limits `max_documents` and `max_chunks_per_document`; starts
  paused when `pause_at_stage` is `metadata`. The upload routes pass the time
  captured at the start of the POST, so upload streaming counts in the
  duration.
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
  slug conflict or on authors to confirm, or schedules the next handled pending stage in the same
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
- `confirm_import_authors(_import_id, _authors, _handled_stages)`: stores the
  authors of a video import in `confirmed_authors`. An import that waits for them
  continues, unless a slug conflict also waits. A paused or finished import only
  stores them.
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
  resets the chosen stage and later stages to pending, clears their cache key,
  artifact prefix, result and error, sets `requested_at` to `now()`, keeps
  `batch_id` as the previous batch reference, keeps `cost_entries`, cached
  artifacts and the test limits, and schedules the next handled stage. Refuses
  any active job whose payload carries the import id (stage, batch child or
  finalizer), and refuses a stage when an earlier stage is not `succeeded`
  with a `cache_key` and an `artifact_prefix` (`previous_stage_incomplete`).
- `remove_import_test_limits(_import_id, _handled_stages)`: removes the two test
  limits and calls `rerun_import_from_stage` in the same transaction. It starts
  from `markdown` when `max_documents` was set, otherwise from `chunks`. It starts
  earlier when an earlier stage is not usable. A refused rerun keeps the limits.
  An import without limits returns `import_not_partial`.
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
  in the stage cache, so `chunks`, `embeddings` and `index` work on this
  subset.
- `max_chunks_per_document` limits the `chunks` stage to the first N chunks of
  each document before it writes the sidecar and manifest `chunk_count`.
  `embeddings` and `index` receive only these chunks.
- The stage cache keys include a limit only when it is set, so full imports
  keep their existing cache keys. A rerun keeps the limits of its import.
- The "Switch to full import" button of the detail page removes both limits and
  reruns the import. It calls `remove_import_test_limits`. The root nanoid stays
  the same, and the cached model answers are used again. The embeddings of the
  whole book are computed.

Stage transitions ack the job `import.stage` with payload
`{ "importId": "<id>", "stage": "<stage>" }`. The worker touches one job at a
time. The `embeddings` stage handler can return a `deferred` outcome after
starting a job batch; `runImportStage` then leaves the stage `running` without
calling `complete_import_stage_and_enqueue_next`. The batch finalizer completes
the stage on success or marks it failed when a child job failed for good.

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
  - `metadata` writes `config.yaml` and `openlibrary.json`.
- `markdown` writes `toc.yaml` and `markdown/<file>.md`, with extracted images under `markdown/images/`. One
  `import_tasks` row tracks each Markdown file.
- `chunks` reads the Markdown files from `markdown` and writes one
  `markdown/<file>.md.yaml` sidecar per included Markdown file. Each sidecar
  follows the CLI schema 2 and one `import_tasks` row tracks it.
- `embeddings` writes one `markdown/<file>.md.embeddings.bin` and the completed
  sidecar with its embedding fields. One `import_tasks` row tracks each batch.
  Each batch cache entry is stored as `batches/<cache-hash>.json` under the
  stage prefix before the finalizer assembles the files.
- `markdown` also writes `report.json`. This file is written last, so
  its presence tells that the other files of the stage are complete.
- LLM responses: `cache/<source-sha256-hex>/llm/<key>.json`. A PDF uses
  `pages/0001.json` for each page, `metadata.json` and `heading-levels.json`. The
  `metadata` and `markdown` stages share them. They never go under the prefix of
  the `metadata` stage, because the `index` stage publishes that whole prefix.
  The EPUB converter stores the roles of each group of blocks under
  `roles/0001.json`. The record stores the
  prompt version, model, input signature, roles and cost. A cached answer is
  reused only when all of them match.
- Final files: `books/<root-nanoid>-<title-slug>/` for a book and
  `videos/<root-nanoid>-<title-slug>/` for a video. `publicationFolder()` builds the
  path.

Completed cache entries are reused by retries, reruns and resumes. Deleting a
stage prefix forces the stage to run again.

## Model calls

The import stages call language models through the AI SDK client in
`src/lib/server/llm.js`. The provider is `openrouter` or `mistral`. The model,
the base URL and the API key come from the `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_*`
variables.

One client call retries up to three times after a transient error: HTTP 429,
HTTP 5xx, a network failure, a timeout or an OpenRouter 200 response without a
choice. It makes at most four HTTP attempts. Automatic AI SDK retries are
disabled, so the retries do not add up. The client does not retry another 4xx
error. An abort signal stops the call and its wait between retries.

Each successful provider answer writes one `cost_entries` row with the
`list_price` basis, even when the answer is rejected later or the work fails.
The cost uses the `model_prices` row of the provider and model. When the price is
unknown, `checkBudget()` and `chat()` refuse the call with a clear error instead
of treating the call as free. The budget is one dollar per client and covers
all calls of the current run. The caller checks it before a page or a batch of
blocks, never between two calls of the same page. The default timeout is 300
seconds for one attempt.

The reasoning of a model counts in the length of its answer. When the reasoning
effort is not `none`, the client adds 6000 tokens to the maximum length.

Input token counts exclude the tokens read from the provider cache. The cached
tokens have their own count and use the cached input price, so the cost is
counted once.

## Admin API and CLI

- `POST /api/v1/admin/imports?file_name=<name>` streams the raw EPUB or PDF
  body into `imports/<id>/source/<file-name>` with `Content-Length` and
  `X-Content-SHA256`. Options: `pause_at=<stage>`, `max_documents` and
  `max_chunks_per_document`. A duplicate active SHA-256 returns `409`. A PDF
  returns `503` when no LLM API key is configured. An EPUB is always accepted.
- `POST /api/v1/admin/imports/youtube` with `{ url, pause_at?, speaker_attribution? }` creates the import of
  one video. It does not call YouTube. A video that has an import or a document
  returns `409`.
- `POST /api/v1/admin/imports/<id>/authors` with `{ authors }` confirms or corrects the
  authors of a video import.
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
  `{ stage, llm?, dry_run? }` or `{ all: true, llm?, dry_run? }` deletes the
  cache without changing the import state. The stage mode removes the chosen
  stage cache prefix and the later cached outputs: the `chunks` sidecars and
  the `embeddings` sidecars and binaries, while keeping the content-addressed
  `embeddings/batches/`. The `all` mode removes every recorded stage prefix of
  the import, including `embeddings/batches/` and the `index` summary.
  `llm=true` also deletes `cache/<source-sha256>/llm/` for this import. Old
  responses stored in the shared `cache/llm/` folder are not deleted. The
  import must have no active job. The admin import page offers both a per-stage action that clears and
  reruns, and a clear-all button that only deletes the cache.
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
  `beta import cache-clear <id> --stage <stage> [--llm] [--dry-run]`
  or `beta import cache-clear <id> --all [--llm] [--dry-run]`,
  `beta book delete <nanoid>`.

## Titles in capital letters

A title never stays in capital letters. `title-case.js` corrects the title of the document
in `metadata`, and the chapter titles, the headings and `toc.yaml` in `markdown`. It works
for books and for videos.

`hasCapitalWords()` finds the titles to correct, so most imports make no model call. The
model chooses the capital letters, because it knows names and acronyms. It can also add a
missing accent. `isSameTitle()` refuses an answer that changes a letter or the punctuation;
the title then stays as it is, and the log has a warning. An EPUB import without a model
key keeps its titles. `video_title` keeps the title that YouTube gives.

## YouTube videos

The code lives in `src/lib/server/imports/youtube/`. The stages and the cache are the
same as for a book. These points are different.

- **Identity.** `source_sha256` is the SHA-256 of `youtube:<video id>`. The submission
  also searches the video id in the `source_url` of the corpus.
- **`metadata`.** `yt-dlp.js` runs the `yt-dlp` program, one video at a time in each
  process. One run needs about 350 MB of memory. The stage writes `video.json`,
  `transcript.vtt` and `config.yaml`. The `markdown` stage reads these files and does
  not call YouTube.
- **Language.** YouTube adds dubbed audio tracks, and the `language` field can name one
  of them. `findOriginalLanguage()` uses the audio track with the highest
  `language_preference`. Subtitles that a person wrote come before automatic captions.
  Only French and English are accepted.
- **Authors.** The model proposes them in `metadata`. `matchKnownAuthors()` compares
  them with the authors of the corpus. The import waits in `waiting_confirmation` when
  a name is new or when nobody is proposed. Code takes this decision, not the model.
  `confirmed_authors` replaces the proposal and survives a rerun.
- **`markdown`.** The model adds punctuation, paragraphs and headings. The stage fails
  when an answer keeps less than 85 % of the words or stops before its end.
  `addTimecodes()` finds the time of each paragraph without a model.
- **Speakers.** When `likely_dialogue` is true and `imports.speaker_attribution` is `text`
  (the default), `speakers.js` asks the model at which sentences the speaker changes. The
  model never writes the text. Only the confirmed or known authors can be named; another
  voice, or a doubt, gives "Intervenant non identifié". The frontmatter then has
  `speaker_attribution: text`. The document page, `readDocument` and `semanticSearch` use
  this value to warn that some names can be wrong. When the model gives no usable answer,
  the document has no names and the import report says it.
- **Document.** A video is one root node with a `markdown_source_file`. Its metadata is
  the frontmatter of `transcript.md`. `likely_dialogue` tells that several people speak.
- **Source file.** There is no row in `content_node_source_files`, so OPDS does not
  list the video.

An error that comes back at each try stops the job without a retry: a private video, no
subtitles, or a refused IP address ("confirm you're not a bot").

To correct the authors of a published video, save the authors, then rerun the import
from `markdown`. The model answers are in the cache, so this costs only the embeddings.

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
imports bucket, finds the metadata, and writes `config.yaml` and `openlibrary.json` to the stage
cache. When a root content node with `root_nanoid` is already
published, the stage keeps its slug for `config.yaml` and derives `title_slug`
from that slug, so only the displayed title changes on a rerun. For an EPUB,
`openEpub()` in `converters/epub/source.js` reads the metadata of the file, with
`publisher` and `isbn` when the file has them. It calls no model.

For a PDF, `converters/pdf/metadata.js` asks the model. It reads the first pages
in groups of five. It stops after the second body page with more than 150 words,
or after 12,000 characters. It also reads the last two pages. One more call finds
the metadata in these pages. The `markdown` stage finds the pages in the cache and
does not pay for them again.

The `markdown` stage builds the table of contents for both formats. The stage result
lists title, authors, contributors, language, publisher, ISBN, dates,
`title_slug`, `root_slug`, `artifacts`, `cache_hit` and the Open
Library summary. A cache hit reads the two artifacts without re-extracting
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
language and title tokens, and keeps up to 30 candidates. The configured model
receives the local title, authors, language and the candidate list through the
prompt `openlibrary-match-v1`. The response must select only candidate ids from
the list and return `matched`, `ambiguous` or `not_found`. The stage validates
the selected ids locally; an invalid response, an LLM error or a missing API key
never fails the import. Each successful LLM call records its cost with
`origin = import` and `operation = openlibrary_match` on the metadata stage.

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

The source language is normalized to `fr` or `en`. Regional tags such as
`fr-FR` and `en-US` keep their primary subtag. MARC 21 and ISO 639-2 codes for
the supported languages also normalize: `fre` and `fra` become `fr`, and `eng`
becomes `en`. When the source language is missing or unsupported, the
normalized Open Library language may supply `fr` or `en`. Any other language
fails the `metadata` stage before `config.yaml` is written and before the paid
stages run. The CLI `import-books` command applies the same language
normalization before its sync request.

The worker handler is `runImportStage` in
`src/lib/server/imports/stage-runner.js`; `handledImportStages()` lists the
stages that have a handler.

## Markdown stage

The `markdown` stage is handled by
`src/lib/server/imports/markdown-stage.js`. `convertImportBook()` in
`book-conversion.js` chooses the converter from the content type of the file:
`converters/epub/` or `converters/pdf/`. A converter receives bytes and returns
files. It does not use the database, the object storage, the environment variables
or the logger.

The stage writes `toc.yaml`, the Markdown files, the images and `report.json`.
One `import_tasks` row tracks each Markdown file. When `report.json` is in the
stage cache, the stage reuses all the files and does not convert the book again.
A `ConversionError` comes back at each try, so `book-conversion.js` changes it to
a `NonRetryableJobError`.

### PDF conversion

The converter is in `converters/pdf/`. The rationale lives in
[ADR 016](../decisions/2026-12_016-pdf-page-vision.md).

The model reads each page once, from its image and its text layer. The code then
compares the words of the answer with the text layer, and it checks the notes, the
quotations and the order of the text. When a check finds a problem, the model
reads the page a second time. The better answer stays. Two checks look at the
order and the headings:

- A block of 30 words or more at another place of the page is a problem. The
  longest block on 1433 correct pages has 26 words.
- A line of text directly below a heading, without an empty line, is the end of
  the heading. The code joins them.

The model makes small mistakes, and they must not lose a whole book. The code repairs
the known ones: raised letters written as a note call (`XX[^e]`), a note with the
number of the note before it, and the last page of the notes read as normal text. After the assembly and after the split into sections,
the code compares the words. A small difference goes to `report.json` and to the
import page. The conversion fails only when more than 1 % of the words are missing or
added. A call without a note, or a second call to the same note, becomes a raised
number. `note_problems` lists these calls on the import page.

When the code cannot find each figure of a page, it keeps one image of the whole page.

No model call assembles the book. One call can find the heading levels when the
PDF has no usable bookmarks.

One `import.stage` job converts the whole PDF:

- Five pages are read at the same time.
- PDFium keeps the PDF in memory, so the converter opens it for 20 pages, then
  closes it. `withPdf()` in `converters/pdf/pdfium.js` lets the process open only
  one PDF at a time. The PDF is closed during the model calls. Never call a model
  inside `withPdf()`.
- The stage checks the pause and the cancellation between two groups of 20 pages.
- Each page goes to the cache as soon as it is read. After a failure, a new run
  pays only the missing pages. A page is read again when the model, the reasoning
  effort or the prompt version changes.
- `max_documents` applies after the conversion. A test import still reads all the
  pages.

The cost entries use the operations `pdf_metadata` and `pdf_conversion`. The
stage result contains a `pdf` object with the pages read and kept, the flagged
pages, the number of notes without a call and the cost of the book. The import
page shows it. This cost counts every page, also the pages from the cache. The
cost lines of the import count only the paid calls. `report.json` gives the
details.

`@hyzyla/pdfium` has an exact version, because `pdfium.js` reads a private field
of this package. Check `pdfium.js` before you change the version.

### Callouts

A callout uses the blockquote alert syntax. The marker is the first line of the
blockquote:

```markdown
> [!ENCADRÉ]
>
> Texte de l'encadré.
```

The renderer supports `NOTE`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION` and
`ENCADRÉ`. A title can follow the marker on the same line. The marker
`[!ENCADRÉ|déduit] Title` tells that a model wrote this title. The document page shows
a small `?` next to it, and the chunks keep the marker. An unknown marker
stays a normal blockquote. The renderer emits an `<aside class="callout">`
block with a title paragraph. Callouts do not receive `quote_kind` or
`quote_attribution`. The PDF converter writes them for the boxes that the model marks on a page.

### EPUB conversion

The converter is in `converters/epub/`. `convert.js` runs these steps:

- `toc.js` repairs the table of contents. It adds a chapter that the table of
  contents forgets, and it reports the entries that the book does not have.
- `split.js` cuts the documents into sections. A section starts at the anchor of
  its entry.
- `plain-notes.js` links the notes that have a number in brackets and no HTML
  link. It links them only when the numbers of the calls and of the notes agree.
- The converter removes the cover, the title pages, the printed table of contents
  and the empty lists of notes. `report.json` lists each removed section with its
  number of words.
- `repair-text.js` writes in the HTML the italic and the bold that only the style
  sheet gives. In a book made from a PDF file, a space can also be missing. The
  last letter of the word then has a wide `letter-spacing`. The code adds these
  spaces, and `added_spaces` in `report.json` counts them. The comparison of the
  words cannot see a lost space, because both sides have the same joined words.
- `bullet-lists.js` changes the paragraphs that start with a bullet into a list,
  before the analysis of the styles.
- It compares the words of the EPUB with the words of the sections.
  `report.json` lists the lost and the added words.

The stage result contains an `epub` object with the lost words, the removed
sections, the labelled blocks, the styles with several roles, the removed page
numbers, the added spaces, the rejected answers of the model and the cost. The
import page shows it. A lost word is a word of the EPUB that is in no section,
also when the converter removes that section later. The words of a removed section
are therefore not lost words.

### EPUB structure analysis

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

### Roles from the model

With an API key, the configured model gives one role to each block. The reasons are
in [ADR 017](../decisions/2027-01_017-epub-block-labels.md).

`converters/epub/blocks.js` lists the paragraphs of each section. It describes in
words how the style of a block differs from the ordinary paragraphs. It reads the
style of the letters, because many books put the style on a `<span>`. A heading from
a tag or a class name is only context. A `blockquote`, a list, a table and a note are
not in the list.

`converters/epub/roles.js` sends one request per section, with at most 100 blocks.
The prompt `epub-roles-v2` asks for one of these roles: `normal`, `heading_1` to
`heading_4`, `pre_title`, `callout`, `quote`, `attribution`, `list_item` or
`page_number`. The model returns only the labels. When some blocks have no valid
role, the code asks once more for these blocks. After a second incomplete answer,
`role_errors` gets one entry and the rules on the style decide for the whole group.

`applyRoles()` in `blocks.js` checks the roles and writes them in the HTML:

- It removes a `page_number` only when the block is a lone number.
  `removed_page_numbers` in `report.json` lists them.
- It writes neighbour callouts in one `[!ENCADRÉ]` callout. It refuses a callout that
  looks like an ordinary paragraph, or that starts with the link of a note.
- It changes neighbour list items into one list.
- It gives the same level to the titles with the same style. The italic and the class
  name do not count. The level starts below the last heading tag.
- `style_conflicts` lists the styles whose blocks have several roles.

`converters/epub/callout-titles.js` then gives a title to each callout, with the prompt
`epub-callout-titles-v3` and at most 30 callouts in one request. The model reads the
callout, the heading above it and the texts around it. The code also adds `names`: the
labels that stand above the same statement in other places of the book. A label above
different statements, such as "Corollary:", is not a name. A label that only has words of
`INTRODUCTION_WORDS`, such as "Or at least:", is not a name either.

The code checks each title. A title that stands in these texts is a title of the book.
Another title gets the marker `[!ENCADRÉ|déduit]`. The code refuses a title that only
repeats or introduces the callout, and asks the model once more for it. After a second
refusal, the callout has no title. `callout_titles` in `report.json`
lists the titles. The label stays in the text, also when it becomes a title.

Each answer is stored under `cache/<source-sha256>/llm/roles/` or
`cache/<source-sha256>/llm/callout-titles/`. An answer with the
same request, prompt version and model makes no new call. Each new successful call
records one `cost_entries` row with `origin = import`, `operation = epub_roles`, the
import and stage ids and the `list_price` basis. The LLM configuration and the prompt
version are part of the markdown stage cache options.

Without an API key, the converter calls no model, and the rules on the style decide.
`unclear_blocks` counts the blocks that these rules leave as ordinary paragraphs.

With a key, an error of the model stops the stage. A refused key, a refused model, an
unknown price or a reached budget is not retried. A network error is retried by the
job. The stage cache would otherwise keep an incomplete conversion.

### Structure diagnostics

`report.json` contains a `structure` object with the counts
`semantic_quotes`, `style_quotes`, `attributions`, `semantic_headings`,
`style_headings`, `ambiguous_quotes`, `ambiguous_headings`, `verse_blocks`,
`llm_quotes`, `llm_headings`, `llm_callouts`, `llm_list_items` and `llm_normal`.

## Chunks stage

The `chunks` stage is handled by `src/lib/server/imports/chunks-stage.js`. It
loads `config.yaml` from the metadata cache and reads the Markdown files from
the `markdown` cache. It includes the `markdown` cache key in its own options.
It builds the same book tree as the CLI and skips `config.exclude` files. It chunks each included file with the ported CLI algorithm and writes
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
request before changing the application data. It reads the Markdown files from
the `markdown` cache. It streams the uploaded source file into the sources bucket under
`books/<root_slug>/<file>` (skipping the copy when the target already has the
same checksum and size), replaces the final folder `books/<root_slug>/` in the
imports bucket from the stage caches, then syncs nodes, chunks and the
`content_node_source_files` row in one PostgreSQL transaction through the
shared modules used by the admin sync routes. The published folder takes
`toc.yaml`, `markdown/images/` and the Markdown files from the `markdown`
cache, and embedding files from the `embeddings` cache. All nodes, chunks and vectors are written together;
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
  activity first, with `?page=N` pagination and two buttons: `Importer un
EPUB / PDF` links to `/admin/imports/new/file/` and `Importer une vidéo YouTube` links
  to `/admin/imports/new/youtube/`. The activity date is the latest of the import,
  its stages and its tasks `updated_at`. Each row shows state, stage progress,
  total duration from `requested_at` to `finished_at` (or now while unfinished),
  the last activity as a relative time with the full date and time in its title,
  and an amber partial import label when a test limit is set.
- `/admin/imports/new/youtube/` holds the form for one video: its URL and the optional
  pause. It uses the remote form `submitYoutubeImport`.
- `/admin/imports/new/file/` holds the upload form. It sends the raw EPUB or PDF with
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
  a partial import badge and limits when test limits are set, the five stages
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
  import, resume, cancel the import permanently, rerun from a stage whose
  earlier stages completed, and delete the book after an inline confirmation. The pause now form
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
- `mise run compare-epub` converts the EPUB books of
  `tmp/epub-comparison/books/<name>/` and compares the Markdown with a saved
  baseline. Add `-- --save-baseline` to save the baseline. It makes no paid call
  without `--llm`. `--max-cents` limits the cost of a run with `--llm`. A book
  folder can hold a `checks.yaml` file with `contains`, `not_contains`, `matches`
  and `not_matches` checks. The books and the results are not versioned.
