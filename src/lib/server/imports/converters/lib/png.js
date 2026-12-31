import { crc32, deflateSync } from "node:zlib";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type, data) {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const result = Buffer.alloc(body.length + 8);

    result.writeUInt32BE(data.length, 0);
    body.copy(result, 4);
    result.writeUInt32BE(crc32(body), body.length + 4);

    return result;
}

// Writes an image as PNG. channels is 1 for gray and 3 for RGB.
export function encodePng({ width, height, channels, data }) {
    const stride = width * channels;
    const rows = Buffer.alloc((stride + 1) * height);

    // Each row takes the "Up" filter: it stores the difference with the row above.
    for (let y = 0; y < height; y += 1) {
        const target = y * (stride + 1);
        rows[target] = 2;
        for (let x = 0; x < stride; x += 1) {
            const above = y > 0 ? data[(y - 1) * stride + x] : 0;
            rows[target + 1 + x] = data[y * stride + x] - above;
        }
    }

    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8;
    header[9] = channels === 3 ? 2 : 0;

    return Buffer.concat([
        SIGNATURE,
        chunk("IHDR", header),
        chunk("IDAT", deflateSync(rows)),
        chunk("IEND", Buffer.alloc(0)),
    ]);
}

export function toGray({ width, height, data }) {
    const gray = new Uint8Array(width * height);

    for (let index = 0; index < gray.length; index += 1) {
        const at = index * 3;
        gray[index] = (data[at] * 19595 + data[at + 1] * 38470 + data[at + 2] * 7471 + 0x8000) >> 16;
    }

    return { width, height, channels: 1, data: gray };
}

export function crop({ width, channels, data }, left, top, right, bottom) {
    const size = (right - left) * channels;
    const result = new Uint8Array(size * (bottom - top));

    for (let y = top; y < bottom; y += 1) {
        const start = (y * width + left) * channels;
        result.set(data.subarray(start, start + size), (y - top) * size);
    }

    return { width: right - left, height: bottom - top, channels, data: result };
}
