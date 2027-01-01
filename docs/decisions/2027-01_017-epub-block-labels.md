---
status: accepted
date: 2027-01-01
decision-makers: Stéphane Klein
ai-assistants: Claude Opus 5.6 (OpenRouter)
---

# ADR 017 — Label every block of an EPUB with a model

## Context and Problem Statement

The EPUB converter used rules on the style of each block. A model read only the
blocks that looked unclear to these rules.

The book "Systemantics" showed the limit of this design. The maxims of the author,
the titles and the page numbers were ordinary paragraphs in the Markdown. The
lists were quotations. The model saw 87 of about 2,700 blocks, and most of the
wrong blocks were not in these 87.

How can the import find the structure of a book whose tags say nothing, without a
change in the words of the author?

## Decision Drivers

- The words of the author must not change.
- A new book must not need a new rule.
- The cost of a book stays at a few cents.
- An import without an API key must still work.

## Considered Options

- **A. More rules on the style** — add a rule for each new defect.
- **B. A model corrects the Markdown** — the model rewrites the text of each
  chapter.
- **C. A model labels every block** — the model reads the blocks of one chapter and
  returns one role for each block. Code writes the Markdown.

## Decision Outcome

Chosen option: **C. A model labels every block**, because the role of a block
depends on its text and on its neighbours, and a label cannot change a word.

### The code repairs the text, the model gives the roles

The italic and some spaces of a book can exist only in its style sheet. Code writes
them in the HTML before the model reads the blocks. For the roles, the model never returns text.

### The tags of the book have priority

The model gives no role to a heading tag, a `blockquote` or a list. It reads the
headings as context.

### The code checks each role

- A page number must be a lone number. The report lists each removed number.
- A callout must look different from an ordinary paragraph.
- A title must be short.
- Titles with the same style have the same level. Their depth starts below the last
  heading tag.
- The report lists the styles whose blocks have several roles. The code does not
  correct them.

### The rules on the style stay as a fallback

They decide when there is no API key. They also decide for a group of blocks when
the model gives two incomplete answers.

### A title that the model writes is always marked

The callouts get a title in a second request, after the roles. The model first looks
for a name in the texts around the callout, and in the labels above the same statement
in other places of the book. The code checks that the name stands in these texts.

Without a name, the model deduces a title. This is the only text that the model writes.
The Markdown marks it with `[!ENCADRÉ|déduit]`, so the reader, the search and the MCP
tools do not take it for the words of the author.

Trial of 2027-01-01 on 60 callouts of Systemantics: 31 titles come from the book, 28 are
deduced and 1 callout has no title. Some deduced titles change from one run to another.

### Strengths and weaknesses of the chosen option

- Good, because one prompt works for books with very different styles.
- Good, because a change in one chapter does not change the cached request of the
  other chapters.
- Bad, because the model reads one chapter at a time. Two blocks with the same style
  can have different roles in two chapters.
- Bad, because an import now calls the model for each chapter.

### Measures

Test of 2027-01-01 with `tencent/hy4-flash`, without reasoning:

| Book         | Blocks | Calls | Cost      | Lost words | Styles with several roles |
| ------------ | ------ | ----- | --------- | ---------- | ------------------------- |
| Systemantics | 2,517  | 37    | 0.89 cent | 190        | 7                         |
| Smith        | 2,327  | 79    | 0.90 cent | 2          | 1                         |
| Mill         | 1,397  | 58    | 0.60 cent | 0          | 1                         |
| Lahire       | 257    | 10    | 0.13 cent | 0          | 0                         |

The number of lost words is the same without the model. The 190 words of
Systemantics are the Roman numbers of its notes. No answer was refused.

In Systemantics, the 11 checks written from the defects of the first import pass.
The roles were reviewed by reading lists and differences, not block by block. There
is no measure of the share of correct roles.

### Known limits

- Some words stay joined when the style sheet has no sign of the lost space.
- Some of the 7 styles of Systemantics have wrong roles. For example, 4 of 207
  maxims are quotations.

## Pros and Cons of the Options

### A. More rules on the style

- Good, because it costs nothing and always gives the same result.
- Bad, because a maxim, a caption and a title can have the same style.
- Bad, because a rule for one book can break another book.

### B. A model corrects the Markdown

- Good, because the model can correct any defect.
- Bad, because it can change, add or remove words.
- Bad, because it writes the whole book, so it costs more.

### C. A model labels every block

- Good, because the answer is short and the code can check it.
- Bad, because it cannot repair a defect inside the text of a block.
