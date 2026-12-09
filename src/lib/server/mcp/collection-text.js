import { convert } from "html-to-text";

// The body is a semantic HTML fragment. The conversion keeps the text and drops
// the elements the CSP blocks, so the agent never reads script or style text.
// html-to-text upper-cases headings by default; the source case is kept here.
const HEADING_SELECTORS = ["h1", "h2", "h3", "h4", "h5", "h6"].map((selector) => ({
    selector,
    format: "heading",
    options: { uppercase: false },
}));

export function collectionBodyText(html) {
    return convert(html, {
        wordwrap: false,
        selectors: [
            ...HEADING_SELECTORS,
            { selector: "script", format: "skip" },
            { selector: "style", format: "skip" },
            { selector: "noscript", format: "skip" },
            { selector: "img", format: "skip" },
        ],
    });
}
