import { extractImages } from "unpdf";

const MAX_PDF_IMAGES = 500;
const MAX_IMAGE_PIXELS = 16_000_000;

// Extracts the visible images painted on every page as PNG files with their
// bounds in PDF page coordinates. unpdf registers the JBIG2 and JPEG 2000
// decoders itself before it walks the operator lists.
export async function extractPdfImages({ pdf }) {
    const byPage = new Map();
    const all = [];
    let pageNumber = 1;

    for (; pageNumber <= pdf.numPages; pageNumber++) {
        if (all.length >= MAX_PDF_IMAGES) break;

        const images = await extractImages(pdf, pageNumber, { format: "png" });
        const entries = [];

        for (const image of images) {
            if (all.length >= MAX_PDF_IMAGES) break;
            if (image.width * image.height > MAX_IMAGE_PIXELS) continue;

            const sequence = entries.length + 1;
            const name = `page-${String(pageNumber).padStart(4, "0")}-${sequence}.png`;
            const entry = {
                name,
                src: `images/${name}`,
                alt: `Page ${pageNumber} image ${sequence}`,
                bytes: Buffer.from(image.data),
                width: image.width,
                height: image.height,
                bounds: image.bounds,
            };

            entries.push(entry);
            all.push(entry);
        }

        if (entries.length > 0) {
            byPage.set(pageNumber, entries);
        }
    }

    return { byPage, all };
}
