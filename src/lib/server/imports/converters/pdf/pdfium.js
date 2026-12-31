import { setImmediate as nextTurn } from "node:timers/promises";

import { PDFiumLibrary } from "@hyzyla/pdfium";

import { ConversionError } from "../lib/errors.js";
import { range } from "../lib/numbers.js";

// The package has no public access to the raw PDFium functions, but this pipeline
// needs them: character boxes, links and drawings. So this file reads the private
// field `module`. Keep every raw call here, and check it when the package changes.

export const OBJECT = { path: 2, image: 3, shading: 4, form: 5 };

const RENDER_ANNOTATIONS = 1;
const BITMAP_BGR = 2;
const MAX_BOOKMARK_DEPTH = 15;

class Memory {
    constructor(module) {
        this.module = module;
    }

    // Gives a temporary zone to a function, then frees it.
    use(size, callback) {
        const pointer = this.module.wasmExports.malloc(size);
        // The memory can grow during a call, so never keep a view.
        const view = () => new DataView(this.module.HEAPU8.buffer, pointer, size);

        try {
            view();
            this.module.HEAPU8.fill(0, pointer, pointer + size);
            return callback(pointer, view);
        } finally {
            this.module.wasmExports.free(pointer);
        }
    }

    // Reads UTF-16 text. Half of a character is ignored.
    text(view, length) {
        let result = "";

        for (let index = 0; index < length; index += 1) {
            const code = view.getUint16(index * 2, true);

            if (code >= 0xd800 && code <= 0xdfff) {
                const next = index + 1 < length ? view.getUint16((index + 1) * 2, true) : 0;
                if (code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
                    result += String.fromCharCode(code, next);
                    index += 1;
                }
                continue;
            }

            result += String.fromCharCode(code);
        }

        return result;
    }
}

class TextPage {
    #module;
    #memory;
    #pointer;

    constructor(memory, pagePointer) {
        this.#memory = memory;
        this.#module = memory.module;
        this.#pointer = this.#module._FPDFText_LoadPage(pagePointer);
    }

    get length() {
        return Math.max(0, this.#module._FPDFText_CountChars(this.#pointer));
    }

    // Returns the text of some characters. PDFium can skip or add characters.
    text(start = 0, count = this.length - start) {
        const textIndex = (index) => this.#module._FPDFText_GetTextIndexFromCharIndex(this.#pointer, index);
        let first = start;
        let last = start + count - 1;

        while (first <= last && textIndex(first) === -1) first += 1;
        while (first <= last && textIndex(last) === -1) last -= 1;
        if (first > last) return "";

        const size = textIndex(last) - textIndex(first) + 2;

        return this.#memory.use(size * 2, (pointer, view) => {
            const written = this.#module._FPDFText_GetText(this.#pointer, first, last - first + 1, pointer);
            return this.#memory.text(view(), Math.max(0, written - 1));
        });
    }

    // Returns one string per character of PDFium.
    characters() {
        const count = this.length;
        const whole = Array.from(this.text());

        if (whole.length === count) return whole;

        return Array.from({ length: count }, (_, index) => Array.from(this.text(index, 1))[0] ?? " ");
    }

    // Returns [left, bottom, right, top].
    box(index) {
        return this.#memory.use(32, (pointer, view) => {
            this.#module._FPDFText_GetCharBox(this.#pointer, index, pointer, pointer + 8, pointer + 16, pointer + 24);
            const values = view();
            const [left, right, bottom, top] = [0, 8, 16, 24].map((offset) => values.getFloat64(offset, true));
            return [left, bottom, right, top];
        });
    }

    textInside([left, bottom, right, top]) {
        const read = (pointer, size) =>
            this.#module._FPDFText_GetBoundedText(this.#pointer, left, top, right, bottom, pointer, size);
        const length = read(0, 0);

        if (length <= 0) return "";

        return this.#memory.use(length * 2, (pointer, view) => {
            read(pointer, length);
            return this.#memory.text(view(), length);
        });
    }

    close() {
        this.#module._FPDFText_ClosePage(this.#pointer);
    }
}

class PdfPage {
    #module;
    #memory;
    #pointer;
    #document;

    constructor(memory, documentPointer, index) {
        this.#memory = memory;
        this.#module = memory.module;
        this.#document = documentPointer;
        this.#pointer = this.#module._FPDF_LoadPage(documentPointer, index);

        if (!this.#pointer) throw new ConversionError(`PDFium cannot open page ${index + 1}`);
    }

    get width() {
        return this.#module._FPDF_GetPageWidthF(this.#pointer);
    }

    get height() {
        return this.#module._FPDF_GetPageHeightF(this.#pointer);
    }

    #floats(call) {
        return this.#memory.use(16, (pointer, view) => {
            if (!call(pointer, pointer + 4, pointer + 8, pointer + 12)) return null;
            const values = view();
            return [0, 4, 8, 12].map((offset) => values.getFloat32(offset, true));
        });
    }

    // Returns [left, bottom, right, top].
    get cropBox() {
        return (
            this.#floats((...box) => this.#module._FPDFPage_GetCropBox(this.#pointer, ...box)) ??
            this.#floats((...box) => this.#module._FPDFPage_GetMediaBox(this.#pointer, ...box)) ?? [0, 0, 612, 792]
        );
    }

    // Runs a function with the text of the page, then frees this text.
    withText(callback) {
        const text = new TextPage(this.#memory, this.#pointer);

        try {
            return callback(text);
        } finally {
            text.close();
        }
    }

    // Returns the boxes of some objects, as [left, bottom, right, top].
    objectBoxes(types, maxDepth) {
        const boxes = [];
        const visit = (count, get, level) => {
            for (let index = 0; index < count; index += 1) {
                const object = get(index);
                const type = this.#module._FPDFPageObj_GetType(object);

                if (types.includes(type)) {
                    const box = this.#floats((...values) => this.#module._FPDFPageObj_GetBounds(object, ...values));
                    if (!box) throw new ConversionError("PDFium cannot locate a page object");
                    boxes.push(box);
                }

                if (type === OBJECT.form && level < maxDepth - 1) {
                    visit(
                        this.#module._FPDFFormObj_CountObjects(object),
                        (child) => this.#module._FPDFFormObj_GetObject(object, child),
                        level + 1,
                    );
                }
            }
        };

        visit(
            this.#module._FPDFPage_CountObjects(this.#pointer),
            (index) => this.#module._FPDFPage_GetObject(this.#pointer, index),
            0,
        );

        return boxes;
    }

    // Returns the links that go to a place of the book. page is an index from 0.
    links() {
        const links = [];

        this.#memory.use(8, (pointer, view) => {
            while (this.#module._FPDFLink_Enumerate(this.#pointer, pointer, pointer + 4)) {
                const link = view().getInt32(4, true);
                const target = this.#target(link);
                // The rectangle of PDFium is left, top, right, bottom.
                const box = this.#memory.use(16, (rectangle, values) =>
                    this.#module._FPDFLink_GetAnnotRect(link, rectangle)
                        ? [0, 12, 8, 4].map((offset) => values().getFloat32(offset, true))
                        : null,
                );

                if (target && box) links.push({ box, ...target });
            }
        });

        return links;
    }

    #target(link) {
        const destination = this.#module._FPDFLink_GetDest(this.#document, link);

        if (!destination) return null;

        const page = this.#module._FPDFDest_GetDestPageIndex(this.#document, destination);

        return this.#memory.use(24, (pointer, view) => {
            const parts = [0, 4, 8, 12, 16, 20].map((offset) => pointer + offset);
            this.#module._FPDFDest_GetLocationInPage(destination, ...parts);
            const values = view();
            const hasHeight = values.getInt32(4, true) !== 0;
            return page >= 0 && hasHeight ? { page, height: values.getFloat32(16, true) } : null;
        });
    }

    // Draws the page and returns an RGB image.
    render(scale) {
        const width = Math.ceil(this.width * scale);
        const height = Math.ceil(this.height * scale);
        const bitmap = this.#module._FPDFBitmap_CreateEx(width, height, BITMAP_BGR, 0, 0);

        if (!bitmap) throw new ConversionError("PDFium cannot create an image");

        try {
            this.#module._FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
            this.#module._FPDF_RenderPageBitmap(bitmap, this.#pointer, 0, 0, width, height, 0, RENDER_ANNOTATIONS);
            const stride = this.#module._FPDFBitmap_GetStride(bitmap);
            const buffer = this.#module._FPDFBitmap_GetBuffer(bitmap);
            const source = this.#module.HEAPU8.subarray(buffer, buffer + stride * height);
            const data = new Uint8Array(width * height * 3);

            for (let y = 0; y < height; y += 1) {
                for (let x = 0; x < width; x += 1) {
                    const from = y * stride + x * 3;
                    const to = (y * width + x) * 3;
                    data[to] = source[from + 2];
                    data[to + 1] = source[from + 1];
                    data[to + 2] = source[from];
                }
            }

            return { width, height, channels: 3, data };
        } finally {
            this.#module._FPDFBitmap_Destroy(bitmap);
        }
    }

    close() {
        this.#module._FPDF_ClosePage(this.#pointer);
    }
}

export class PdfDocument {
    #library;
    #document;
    #memory;

    static async open(bytes) {
        const library = await PDFiumLibrary.init();

        try {
            return new PdfDocument(library, await library.loadDocument(bytes));
        } catch (error) {
            library.destroy();
            throw new ConversionError(`PDFium cannot read this PDF: ${error.message}`, { cause: error });
        }
    }

    constructor(library, document) {
        this.#library = library;
        this.#document = document;
        this.#memory = new Memory(library.module);
        this.pageCount = document.getPageCount();
    }

    // Runs a function with one page, then frees this page. The index starts at 0.
    withPage(index, callback) {
        const page = new PdfPage(this.#memory, this.#document.documentIdx, index);

        try {
            return callback(page);
        } finally {
            page.close();
        }
    }

    // Returns the bookmarks in reading order. level starts at 0.
    bookmarks() {
        const { module } = this.#memory;
        const pointer = this.#document.documentIdx;
        const seen = new Set();
        const result = [];
        const visit = (parent, level) => {
            let bookmark = module._FPDFBookmark_GetFirstChild(pointer, parent);

            while (bookmark && !seen.has(bookmark)) {
                seen.add(bookmark);

                const size = module._FPDFBookmark_GetTitle(bookmark, 0, 0);
                const title = this.#memory.use(Math.max(size, 2), (buffer, view) => {
                    module._FPDFBookmark_GetTitle(bookmark, buffer, size);
                    return this.#memory.text(view(), Math.max(0, size / 2 - 1));
                });

                result.push({ level, title });
                if (level < MAX_BOOKMARK_DEPTH - 1) visit(bookmark, level + 1);
                bookmark = module._FPDFBookmark_GetNextSibling(pointer, bookmark);
            }
        };

        visit(0, 0);

        return result;
    }

    close() {
        this.#document.destroy();
        this.#library.destroy();
    }
}

let lastUse = Promise.resolve();

// Opens the PDF for one function, then frees it. PDFium keeps a whole PDF in memory, so
// this process never opens two of them: the next caller waits. Do not call a model in
// this function.
export function withPdf(bytes, callback) {
    const result = lastUse.then(async () => {
        const pdf = await PdfDocument.open(bytes);

        try {
            return await callback(pdf);
        } finally {
            pdf.close();
        }
    });

    lastUse = result.catch(() => {});

    return result;
}

const PAGES_PER_OPENING = 20;

// Cuts a list of pages into parts. Each part has its own opening of the PDF, because
// PDFium frees the memory of the images only when the PDF closes.
export const sliceItems = (items) =>
    range(0, items.length, PAGES_PER_OPENING).map((start) => items.slice(start, start + PAGES_PER_OPENING));

// Runs a function with each page. The process can do other work between two pages.
export async function readPages(pdf, pageNumbers, callback) {
    const results = [];

    for (const pageNumber of pageNumbers) {
        results.push(pdf.withPage(pageNumber - 1, (page) => callback(page, pageNumber)));
        await nextTurn();
    }

    return results;
}
