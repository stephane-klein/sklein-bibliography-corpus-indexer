import { deflateSync } from "node:zlib";

const MAX_PDF_IMAGES = 500;
const MAX_IMAGE_PIXELS = 16_000_000;

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);

    for (let index = 0; index < 256; index++) {
        let value = index;

        for (let bit = 0; bit < 8; bit++) {
            value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
        }

        table[index] = value >>> 0;
    }

    return table;
})();

function crc32(buffer) {
    let crc = 0xffffffff;

    for (const byte of buffer) {
        crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    }

    return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
    const typeBuffer = Buffer.from(type, "ascii");
    const length = Buffer.alloc(4);
    const checksum = Buffer.alloc(4);

    length.writeUInt32BE(data.length, 0);
    checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);

    return Buffer.concat([length, typeBuffer, data, checksum]);
}

export function encodePng({ width, height, channels, data }) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
        throw new Error("PNG dimensions must be positive integers");
    }

    if (![1, 3, 4].includes(channels)) {
        throw new Error(`PNG channels must be 1, 3 or 4, got: ${channels}`);
    }

    if (data.length !== width * height * channels) {
        throw new Error("PNG pixel data length does not match its dimensions");
    }

    const colorType = channels === 1 ? 0 : channels === 3 ? 2 : 6;
    const stride = width * channels;
    const raw = Buffer.alloc((stride + 1) * height);
    const pixels =
        data instanceof Uint8Array || data instanceof Uint8ClampedArray
            ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
            : Buffer.from(data);

    for (let row = 0; row < height; row++) {
        const target = row * (stride + 1);
        raw[target] = 0;
        pixels.copy(raw, target + 1, row * stride, (row + 1) * stride);
    }

    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8;
    header[9] = colorType;
    header[10] = 0;
    header[11] = 0;
    header[12] = 0;

    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        pngChunk("IHDR", header),
        pngChunk("IDAT", deflateSync(raw)),
        pngChunk("IEND", Buffer.alloc(0)),
    ]);
}

function pageObject(page, key) {
    const store = key.startsWith("g_") ? page.commonObjs : page.objs;

    return new Promise((resolve) => {
        try {
            store.get(key, (value) => resolve(value ?? null));
        } catch {
            resolve(null);
        }
    });
}

function imageOfObject(value) {
    if (!value || typeof value !== "object") return null;
    if (!value.data || !value.width || !value.height) return null;

    const pixels = value.width * value.height;

    if (pixels > MAX_IMAGE_PIXELS) return null;

    const channels = value.data.length / pixels;

    if (![1, 3, 4].includes(channels) || !Number.isInteger(channels)) return null;

    return { width: value.width, height: value.height, channels, data: value.data };
}

function imageOfArgs(args) {
    if (!Array.isArray(args) || args.length === 0) return null;

    for (const arg of args) {
        if (arg && typeof arg === "object" && arg.data && arg.width && arg.height) {
            return arg;
        }
    }

    return null;
}

async function pageImages(page, pdfjs) {
    const operatorList = await page.getOperatorList();
    const { OPS } = pdfjs;
    const images = [];
    const encodedByObject = new Map();

    for (let index = 0; index < operatorList.fnArray.length; index++) {
        const operator = operatorList.fnArray[index];
        const args = operatorList.argsArray[index];
        let image = null;
        let cacheKey = null;

        if (operator === OPS.paintImageXObject || operator === OPS.paintImageXObjectRepeat) {
            cacheKey = args?.[0] ?? null;
            if (cacheKey) image = imageOfObject(await pageObject(page, cacheKey));
        } else if (operator === OPS.paintInlineImageXObject || operator === OPS.paintImageMaskXObject) {
            image = imageOfObject(imageOfArgs(args));
        }

        if (!image) continue;

        let bytes = cacheKey ? encodedByObject.get(cacheKey) : null;

        if (!bytes) {
            try {
                bytes = encodePng(image);
            } catch {
                continue;
            }

            if (cacheKey) encodedByObject.set(cacheKey, bytes);
        }

        if (images.length + 1 > MAX_PDF_IMAGES) break;

        images.push({
            bytes,
            width: image.width,
            height: image.height,
        });
    }

    return images;
}

// Extracts decoded image XObjects from every page. Only images with plain
// grayscale, RGB or RGBA pixel data are kept; masks and unsupported codecs are
// left out so a malformed image cannot consume unbounded memory.
export async function extractPdfImages({ pdf, pdfjs }) {
    const byPage = new Map();
    const all = [];
    let pageNumber = 1;

    for (; pageNumber <= pdf.numPages; pageNumber++) {
        if (all.length >= MAX_PDF_IMAGES) break;

        const page = await pdf.getPage(pageNumber);
        const images = await pageImages(page, pdfjs);
        const entries = [];

        for (const image of images) {
            if (all.length >= MAX_PDF_IMAGES) break;

            const sequence = entries.length + 1;
            const name = `page-${String(pageNumber).padStart(4, "0")}-${sequence}.png`;
            const entry = {
                name,
                src: `images/${name}`,
                alt: `Page ${pageNumber} image ${sequence}`,
                bytes: image.bytes,
                width: image.width,
                height: image.height,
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
