# CLI Package

The corpus commands live in `packages/cli`, published on npm as
`@stephane-klein/sklein-bibliography-corpus-indexer-cli` with the binary
`sklein-bibliography-corpus-indexer`:

- `generate-sidecars`
- `generate-embeddings`
- `migrate-corpus`
- `assign-nanoids`
- `reindex-bm25`
- `import-single-documents`
- `import-books`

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
  whole database. The path is resolved against the current directory. It must
  land inside a directory named `contents`, found by walking up from the path.
  `--contents-dir` overrides the search. Do not reintroduce a default path.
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
- `import-books` uploads the top-level `.epub` and `.pdf` files of each book
  through the admin API. It never talks to RustFS directly.
  `--skip-source-files` disables the upload. See
  [`storage.md`](storage.md).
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

Architecture decision: see
[`docs/decisions/2026-11_002-cli-package.md`](../decisions/2026-11_002-cli-package.md).
