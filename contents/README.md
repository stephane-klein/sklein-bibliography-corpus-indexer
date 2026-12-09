# Corpus contents

This directory holds the test corpus:

- [`books/`](./books/) — complete books, split into one Markdown file per section.
  Each book directory has a `config.yaml` (title, slug, bibliographic metadata,
  excluded files) and a `markdown/` directory. The `toc.yaml` file is only input
  for `epub-to-markdown`. The top-level `.epub` and `.pdf` files are the source
  files that `import-books` uploads to the RustFS bucket; they stay the local
  input for now.
- [`single-document-texts/`](./single-document-texts/) — standalone texts.

A Markdown file can have a generated `.md.yaml` sidecar and a
`.md.embeddings.bin` file next to it. The `generate-sidecars` and
`generate-embeddings` tasks at the repository root create them for both
source folders.
