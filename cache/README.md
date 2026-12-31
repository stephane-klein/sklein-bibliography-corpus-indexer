# Import pipeline cache

This private bucket holds work files for the import pipeline. The application
reads and writes every object; the browser never reaches this bucket.

## Layout

```text
cache/
├── README.md
└── <source-sha256-hex>/
    ├── llm/
    │   └── <key>.json
    └── <stage>/
        └── <cache-hash>/
            ├── config.yaml
            └── toc.raw.yaml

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
  of one stage. The `metadata` stage writes `config.yaml`, `toc.raw.yaml` and
  `openlibrary.json`.
- The `markdown` stage reads `toc.raw.yaml` from `metadata`. It writes its own
  `toc.yaml` copy, the Markdown files under `markdown/`, and their images under
  `markdown/images/`. For a PDF, it builds `toc.yaml` from the headings of the
  pages, and it writes `report.json` last.
- The `chunks` stage reads the Markdown files from `markdown` and writes one
  `.md.yaml` sidecar next to each included Markdown file.
- The `embeddings` stage writes the `.md.embeddings.bin` files, completed
  sidecars and one cached JSON result per embedding batch under `batches/`.
- `cache/<source-sha256-hex>/llm/<key>.json` caches each LLM response for one
  source file. The EPUB role batches use keys such as `roles/0001.json`. A PDF
  uses one `pages/0001.json` file per page, `metadata.json` and
  `heading-levels.json`. Each record stores the model and the cost. An answer is
  reused only when its model and its input or prompt version still match.
- `books/<root-nanoid>-<title-slug>/` is assembled by the `index` stage from
  the metadata, markdown and embeddings caches and published before the nodes
  and chunks are committed. The old folder is replaced on each index run.

## Cache keys and invalidation

A stage cache key hashes the source file SHA-256, the stage name, the options
that affect the stage and the pipeline code version. The metadata stage
includes the import `root_nanoid` in its options; later stages include the
cache keys of their upstream stages. The markdown stage options also include
the LLM configuration and prompt version. An LLM cache record is reused only
when its model, prompt version and input signature match. Changing a component
computes a new key, so the old artifacts stay untouched and the stage runs
again.

A cache hit skips the stage work and reuses the existing artifacts. Rerunning
an import from a stage reuses every cached stage whose key did not change. To
force a stage to run again, change an input option or delete its
`cache/<source-sha256-hex>/<stage>/<cache-hash>/` prefix in this bucket. The
admin import page and `beta import cache-clear` delete the stage prefix and
the later output caches: the `chunks` sidecars and the `embeddings` sidecars
and binaries. They keep the content-addressed `embeddings/batches/` entries.
Passing `--llm` also deletes `cache/<source-sha256>/llm/` for that import.
Old responses stored under the shared `cache/llm/` folder are not deleted.
The import page also offers a clear-all action, and `beta import cache-clear`
accepts `--all`: both delete every recorded stage prefix of the import,
including the `embeddings/batches/` entries and the `index` summary, without
changing the import state. A failed or interrupted stage never deletes cache
entries, so a retry resumes from the work already done.
