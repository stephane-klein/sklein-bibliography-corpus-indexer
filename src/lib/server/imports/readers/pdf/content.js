import { getDocumentProxy, registerImageDecoders } from "unpdf";

import { createArtifactFilter, measureBodyColumn, measureBodySize } from "./lines.js";
import { extractPdfFootnotes } from "./footnotes.js";
import { extractPdfImages } from "./images.js";
import { readPdfPagesWithStyles } from "./index.js";
import { renderBookHtml } from "./render.js";
import { outlineToToc, readPdfOutline } from "./toc.js";

registerImageDecoders();

// Builds the in-memory book used by the Markdown stage. Text pages are rendered
// with the ported PDF layout and embedded images are extracted to PNG files
// attached to their position on the page.
export async function readPdfContent({ bytes, toc }) {
    const pdf = await getDocumentProxy(new Uint8Array(bytes), { fontExtraProperties: true });

    try {
        const pages = await readPdfPagesWithStyles(pdf);
        const bodySize = measureBodySize(pages, (line) => line.artifact);
        const isArtifact = createArtifactFilter(pages, bodySize);
        const bodyColumn = measureBodyColumn(pages, isArtifact, bodySize);
        extractPdfFootnotes({ pages, isArtifact, bodySize });
        const images = await extractPdfImages({ pdf });
        const imagesByPage = new Map();
        const entries = {};

        for (const [pageNumber, pageImages] of images.byPage) {
            imagesByPage.set(
                pageNumber,
                pageImages.map((image) => ({ src: image.src, alt: image.alt, bounds: image.bounds })),
            );

            for (const image of pageImages) {
                entries[image.src] = image.bytes;
            }
        }

        const outline = await readPdfOutline(pdf).catch(() => []);
        const outlineResult = outlineToToc({ outline, pages, isArtifact, bodySize });
        const endAnchor = outlineResult.endAnchor ?? null;
        const html = renderBookHtml({
            pages,
            toc,
            isArtifact,
            bodySize,
            endAnchor,
            imagesByPage,
            bodyColumn,
        });

        return {
            kind: "pdf",
            opfDir: "",
            entries,
            spineHrefs: ["book.xhtml"],
            endAnchor,
            readText: () => html,
            readBytes: (src) => entries[src],
        };
    } finally {
        pdf.cleanup();
    }
}
