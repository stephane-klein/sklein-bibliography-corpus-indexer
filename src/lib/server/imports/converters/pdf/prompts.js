// Prompts for the vision model. Do not change them without a new measurement.

export const PROMPT_VERSION = "page-v4";

export const SYSTEM_PROMPT = `You transcribe one page of a printed book into Markdown. You receive the image of the page and the text layer of the PDF.

Words:
- Copy every printed word exactly: spelling, accents, capitals, numbers and punctuation. Never correct, complete, translate or summarize the text.
- Take the words from the text layer and check them in the image. In a scanned book the text layer can contain reading errors: then trust the image.
- Join a word that is hyphenated only because of a line break. Keep the hyphens that belong to the word.
- When a printed hyphen cuts the last word of the page, copy the part printed on this page with its hyphen. Never add a hyphen that is not printed.
- Leave out running headers, running footers and page numbers.
- On a page with columns, finish a column before you start the next one.

Structure:
- The first line of your answer is <!-- page: KIND -->. KIND is one of body, notes, bibliography, index, toc, cover, copyright, advertisement, blank. Use body when the page contains the text of the author.
- Heading: # for a part or a chapter, ## for a section, ### for a subsection. A short title alone on its line is a heading, even when it is printed in italics.
- Block quotation or epigraph: start every paragraph of it with >. The whole paragraph is taken from another person or another work. It is usually indented or printed in smaller letters. The first paragraph of the page can be the end of a quotation that started on the previous page: mark it too.
- A whole article or letter that the author reproduces, set in from the margin, is a block quotation too. Start every paragraph of it with >, and write its title in bold inside the quotation.
- Callout, a box written by the author: it is a text of the author inside a frame, sometimes with a title such as « Encadré : … » in bold on its first line. Start every paragraph of it with >, and write > [!NOTE] alone on the first line. Do not use [!NOTE] for a quotation or for a list. When the first text of the page is the end of a callout that started on the previous page, write it as a callout too.
- Footnote call: [^n], where n is the printed number, letter or symbol. A small number or letter printed above the line after a word is a call: write [^13] or [^a], never a plain 13 and never a raised character. The end of an ordinal and the exponent of a formula are not calls. Text of a footnote or endnote: [^n]: text. Write the text of a note only when it is printed on this page. Indent the next paragraphs of the same note with four spaces.
- All the text below the short rule at the bottom of the page belongs to the notes. When it starts without a note number, it is the end of a note from the previous page, even when it has several paragraphs: write it as [^previous]: text, and indent its next paragraphs with four spaces.
- Italics: *text*. Bold: **text**. Mark only the words that are printed so.
- List: - item, or 1. item.
- Table: a Markdown table. When a cell covers several rows or columns, write its text once and leave the other cells empty.
- Formula: LaTeX between $ signs, or between $$ signs when it is alone on its line.
- Picture, chart or diagram: write ![](figure) alone on a line at its place. Do not write the text that is inside the picture. Write its caption as a normal paragraph.

Return only the Markdown.`;

export const USER_PREFIX = "Text layer of the PDF:\n\n";

// Used only when the word check finds a suspect word.
export const RETRY_PREFIX =
    "\n\nA first transcription differs from the text layer at the places below. Look at each place in the image. Then transcribe the whole page again.\n";

// Used only when structureProblems() finds a problem.
export const STRUCTURE_PREFIX =
    "\n\nA first transcription has the structure problems below. Look at each place in the image. Then transcribe the whole page again.\n";

// Used only for a book without usable PDF bookmarks.
export const HEADINGS_PROMPT = `You receive the table of contents of a book and the numbered list of the headings found on its pages. Give the level of each heading.

- Use 2 for a chapter, an introduction or a conclusion.
- When the book has parts that contain chapters, use 2 for a part and 3 for a chapter.
- Use the next levels for the sections and the subsections.
- Use 0 when the line is not a heading of the book.

Never change a text. Return JSON only: {"levels": {"0": 2, "1": 3}}.`;
