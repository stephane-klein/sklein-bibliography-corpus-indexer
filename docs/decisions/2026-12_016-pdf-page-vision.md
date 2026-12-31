---
status: accepted
date: 2026-12-31
decision-makers: Stéphane Klein
ai-assistants: Claude Opus 5.6 (OpenRouter), DeepSeek V4.1 Flash (OpenCode Go)
---

# ADR 016 — Convert PDF books with one vision call per page

## Context and Problem Statement

The first PDF reader used the text layer, the fonts and the bookmarks of the file.
It guessed the headings, the notes and the quotations from positions and sizes. A
scan has no reliable fonts, and each publisher uses other sizes. The rules grew
with each new book, and the Markdown still needed a paid cleanup by a model.

How can the import produce Markdown that is good enough for search and reading,
for digital books and for scans, at a low cost?

## Decision Drivers

- The words of the author must not change.
- Scans and digital books use the same path.
- The cost of a book stays under one dollar.
- An import that stops can continue without paying twice.

## Considered Options

- **A. Rules on the text layer** — keep the first reader and add rules.
- **B. Rules, then a cleanup by a model** — the model corrects the Markdown of the
  rules, without the image of the page.
- **C. One vision call per page** — the model reads the image and the text layer of
  each page. Code checks the answer and assembles the book.

## Decision Outcome

Chosen option: **C. One vision call per page**, because only the image shows the
structure of a page, and the text layer lets the code check the words.

### The code checks each answer

The code compares each answer with the text layer. It also checks the notes, the
quotations and the order of the text. A page with a problem gets a second call.
The report lists the pages that keep a problem. No model rewrites the whole book.

### The model is `tencent/hy4-flash`

Five complete books, at the normal price of 0.07 USD for one million input tokens
and 0.281 USD for one million output tokens:

| Book            | Pages | Flagged pages | Cost     |
| --------------- | ----- | ------------- | -------- |
| Graeber         | 354   | 21            | 19 cents |
| Economy Studies | 465   | 41            | 12 cents |
| Gladwell, scan  | 254   | 145           | 11 cents |
| Jorion, scan    | 401   | 18            | 10 cents |
| Rueff, scan     | 125   | 29            | 3 cents  |

Test of 2026-12-31 on 19 pages:

| Measure                               | hy4-flash | hy4.1-flash | Mistral 5 Nano |
| ------------------------------------- | --------- | ----------- | -------------- |
| Pages with an error in the final text | 3         | 2           | 5              |
| Of these, pages flagged by the code   | 1         | 0           | 0              |
| Price paid                            | 0.35 cent | 0.34 cent   | 1.4 cent       |
| Mean time per page                    | 3.1 s     | 4.7 s       | 6.4 s          |

These 19 pages are a small advantage for `hy4-flash`: they come from the pages that
it had read without a problem. It was chosen because it had already read five
complete books. OpenRouter also says that its hosts do not keep the requests. The
tested host of `hy4.1-flash`, Tencent, keeps them.

### One PDF is open at a time

PDFium runs in the memory of the Node.js process. The converter opens the PDF for
20 pages, closes it, then calls the model. One lock covers the process. A scan of
288 pages reaches about 730 MiB, so the worker limit is 1.5 GiB.

### Each page has its own cache entry

The answer of each page is stored under `cache/<source-sha256>/llm/pages/`. A new
run pays only the missing pages.

### Strengths and weaknesses of the chosen option

**The words of the author**

- Good, because the text layer shows a lost or invented word.
- Bad, because the text layer of a scan has its own errors. The checks then flag
  many correct pages, and they can miss a wrong word.

**Scans and digital books**

- Good, because one path covers both.
- Bad, because a figure of a scan is saved as the image of the whole page.

**Cost**

- Good, because the five books cost 3 to 19 cents each.
- Bad, because a PDF cannot be imported without a model, and a test import with
  `max_documents` still reads every page.

**Continuation**

- Good, because the cache keeps each page.

## Pros and Cons of the Other Options

### A. Rules on the text layer

**Strengths**

- It costs nothing and gives the same result each time.

**Weaknesses**

- It fails on scans, and each new layout needs new rules.

### B. Rules, then a cleanup by a model

**Strengths**

- It costs less than an image for each page.

**Weaknesses**

- The model does not see the page, so it cannot find a structure that the rules
  lost.

## More Information

- [ADR 013](./2026-12_013-import-pipeline.md) describes the import pipeline.
- `docs/agents/imports.md` describes the current behavior.
