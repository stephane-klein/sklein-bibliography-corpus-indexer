// Finds the figures of a page and cuts them from the page image.

import { round } from "../lib/numbers.js";
import { crop } from "../lib/png.js";
import { FIGURE_MARK, markdownToText, words } from "./page-text.js";
import { OBJECT } from "./pdfium.js";

const GAP = 6;
const FIGURE_DPI = 200;

const widthOf = (box) => box[2] - box[0];
const heightOf = (box) => box[3] - box[1];
const areaOf = (box) => widthOf(box) * heightOf(box);

// Returns the smallest box that holds all these boxes.
const around = (boxes) => [
    Math.min(...boxes.map((box) => box[0])),
    Math.min(...boxes.map((box) => box[1])),
    Math.max(...boxes.map((box) => box[2])),
    Math.max(...boxes.map((box) => box[3])),
];

function findBoxes(page, types, depth) {
    // PDFium gives positions from the media box, but the image starts at the crop box.
    const [x0, y0, x3, y3] = page.cropBox;
    const [width, height] = [x3 - x0, y3 - y0];

    return page
        .objectBoxes(types, depth)
        .map(([left, bottom, right, top]) => [
            Math.max(left - x0, 0),
            Math.max(bottom - y0, 0),
            Math.min(right - x0, width),
            Math.min(top - y0, height),
        ])
        .filter((box) => widthOf(box) > 0 && heightOf(box) > 0 && areaOf(box) <= 0.65 * width * height);
}

const touches = (a, b) => a[0] - GAP <= b[2] && b[0] - GAP <= a[2] && a[1] - GAP <= b[3] && b[1] - GAP <= a[3];

function mergeBoxes(boxes) {
    const merged = [];

    for (let box of boxes) {
        for (;;) {
            const other = merged.findIndex((item) => touches(item, box));
            if (other < 0) break;
            box = around([box, ...merged.splice(other, 1)]);
        }
        merged.push(box);
    }

    return merged;
}

// A drawing is a table when the model wrote most of its words.
function isTable(page, box, written) {
    const [x0, y0] = page.cropBox;
    const inside = words(
        page.withText((text) => text.textInside([box[0] + x0, box[1] + y0, box[2] + x0, box[3] + y0])),
    );

    return inside.length > 0 && inside.filter((word) => written.has(word)).length > inside.length / 2;
}

// Returns the boxes of the figures of the page, from top to bottom.
//
// Returns an empty list when the boxes are not sure. Then keep the image of the whole
// page. This is always the case in a scan.
export function figureBoxes(page, markdown) {
    const wanted = markdown.split(FIGURE_MARK).length - 1;

    if (wanted === 0) return [];

    const area = page.width * page.height;
    const images = mergeBoxes(findBoxes(page, [OBJECT.image], 1)).filter((box) => areaOf(box) >= 0.02 * area);
    const written = new Set(words(markdownToText(markdown)));
    const drawings = mergeBoxes(findBoxes(page, [OBJECT.path, OBJECT.shading], 4)).filter(
        (box) =>
            areaOf(box) >= 0.03 * area &&
            heightOf(box) > 30 &&
            !images.some((image) => touches(box, image)) &&
            !isTable(page, box, written),
    );
    let found = [...images, ...drawings];

    if (found.length > 1 && wanted === 1) found = [around(found)];
    if (found.length !== wanted) return [];

    return found.sort((a, b) => round(b[3] / 20) - round(a[3] / 20) || a[0] - b[0]);
}

// Returns the image of a box, or of the whole page without a box.
export function cutFigure(page, box) {
    const scale = FIGURE_DPI / 72;
    const image = page.render(scale);

    if (!box) return image;

    const [left, bottom, right, top] = box;

    return crop(
        image,
        Math.max(0, Math.trunc((left - 2) * scale)),
        Math.max(0, Math.trunc((page.height - top - 2) * scale)),
        Math.min(image.width, Math.trunc((right + 2) * scale)),
        Math.min(image.height, Math.trunc((page.height - bottom + 2) * scale)),
    );
}
