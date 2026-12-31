// Reads the footnote links of a PDF. They give a free check of the notes.
//
// About one book in three has these links. Never use them to build the Markdown: the
// other books have none.

import { NOT_WORD_CHAR, strip } from "../lib/text.js";
import { textLines } from "./lines.js";

const NUMBER_RE = /^[[({]?\s*(\d{1,4})\s*[\])}]?\.?$/u;

// Returns the notes that a link gives. page and note_page start at 1. number is the
// printed number. text is the first line of the note in the PDF.
export function linkedNotes(pdf) {
    const notes = [];
    const lines = new Map();

    for (let index = 0; index < pdf.pageCount; index += 1) {
        const labels = pdf.withPage(index, (page) => {
            // A link to an earlier place goes back from the note to its call.
            const links = page
                .links()
                .filter((link) => link.page > index || (link.page === index && link.height < link.box[1]));

            if (links.length === 0) return [];

            return page.withText((text) =>
                links.map(({ box: [left, bottom, right, top], ...link }) => ({
                    ...link,
                    label: text.textInside([left - 0.5, bottom - 0.5, right + 0.5, top + 0.5]),
                })),
            );
        });

        for (const { page: notePage, height, label } of labels) {
            const number = NUMBER_RE.exec(strip(label))?.[1];

            if (!number) continue;
            if (!lines.has(notePage)) lines.set(notePage, pdf.withPage(notePage, textLines));

            const start = new RegExp(`^${NOT_WORD_CHAR}*${number}(?!\\d)`, "u");
            const near = lines
                .get(notePage)
                .filter((line) => Math.abs(line.top - height) < 25 && start.test(line.text))
                .sort((a, b) => Math.abs(a.top - height) - Math.abs(b.top - height));

            if (near.length > 0) {
                notes.push({ page: index + 1, number, note_page: notePage + 1, text: strip(near[0].text) });
            }
        }
    }

    return notes;
}
