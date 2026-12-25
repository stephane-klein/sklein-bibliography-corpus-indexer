# Import pipeline cache

This private bucket holds work files for the import pipeline. The application
reads and writes every object; the browser never reaches this bucket.

## Layout

```text
cache/
├── README.md
├── <source-sha256-hex>/
│   └── <stage>/
│       └── <cache-hash>/
│           ├── config.yaml
│           └── toc.raw.yaml
└── llm/
    └── <provider>-<model>/<prompt-version>/<request-hash>.json

imports/
└── <import-id>/
    └── source/
        └── <file>

books/
└── <root-nanoid>-<title-slug>/
    ├── config.yaml
    ├── toc.raw.yaml
    ├── toc.yaml
    └── markdown/
        ├── ...
        ├── <file>.md.yaml
        ├── <file>.md.embeddings.bin
        └── images/
```

- `imports/<import-id>/source/<file>` is the uploaded EPUB or PDF source file.
- `cache/<source-sha256-hex>/<stage>/<cache-hash>/` holds the cached artifacts
  of one stage. The `metadata` stage writes `config.yaml` and `toc.raw.yaml`.
- The `toc_review` stage writes the reviewed `toc.yaml`. While a Mistral batch
  job is pending it also stores `batch-job.json` with the job id and request
  hash.
- The `markdown` stage reads `toc.yaml` from `toc_review` when that stage
  succeeded, otherwise reads `toc.raw.yaml` from `metadata`. It writes its own
  `toc.yaml` copy, the Markdown files under `markdown/`, and their images under
  `markdown/images/`.
- The `markdown_clean` stage writes cleaned `markdown/<file>.md` files and
  `clean-report.yaml`.
- The `chunks` stage reads the cleaned Markdown files when `markdown_clean`
  succeeded, otherwise the raw `markdown` files. It writes one `.md.yaml`
  sidecar next to each included Markdown file.
- The `embeddings` stage writes the `.md.embeddings.bin` files, completed
  sidecars and one cached JSON result per embedding batch under `batches/`.
- `cache/llm/` caches each LLM response by provider, model, prompt version and
  request hash. The hash includes the reasoning effort.
- `books/<root-nanoid>-<title-slug>/` is assembled by the `index` stage from
  the metadata, markdown and embeddings caches and published before the nodes
  and chunks are committed. The old folder is replaced on each index run.

## Cache keys and invalidation

A stage cache key hashes the source file SHA-256, the stage name, the options
that affect the stage and the pipeline code version. The metadata stage
includes the import `root_nanoid` in its options; later stages include the
cache keys of their upstream stages. An LLM cache key also includes the
provider, model and prompt version. Changing any component creates a new key,
so the old artifacts stay untouched and the stage runs again.

A cache hit skips the stage work and reuses the existing artifacts. Rerunning
an import from a stage reuses every cached stage whose key did not change. To
force a stage to run again, change an input option or delete its
`cache/<source-sha256-hex>/<stage>/<cache-hash>/` prefix in this bucket. The
admin import page and `beta import cache-clear` delete the stage prefix and
the later output caches: the `chunks` sidecars and the `embeddings` sidecars
and binaries. They keep the content-addressed `embeddings/batches/` entries
and, unless `--llm` is passed for `markdown_clean`, the shared LLM responses.
The import page also offers a clear-all action, and `beta import cache-clear`
accepts `--all`: both delete every recorded stage prefix of the import,
including the `embeddings/batches/` entries and the `index` summary, without
changing the import state. A failed or interrupted stage never deletes cache
entries, so a retry resumes from the work already done.
