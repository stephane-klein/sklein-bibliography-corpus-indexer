const IDENTITY = [1, 0, 0, 1, 0, 0];
const STROKE_OPS = new Set(["stroke", "closeStroke", "fillStroke"]);

const multiply = (left, right) => [
    left[0] * right[0] + left[2] * right[1],
    left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3],
    left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4],
    left[1] * right[4] + left[3] * right[5] + left[5],
];

const transformPoint = (matrix, x, y) => [
    matrix[0] * x + matrix[2] * y + matrix[4],
    matrix[1] * x + matrix[3] * y + matrix[5],
];

const transformedBounds = (matrix, minMax) => {
    const corners = [
        transformPoint(matrix, minMax[0], minMax[1]),
        transformPoint(matrix, minMax[2], minMax[1]),
        transformPoint(matrix, minMax[0], minMax[3]),
        transformPoint(matrix, minMax[2], minMax[3]),
    ];
    const xs = corners.map((point) => point[0]);
    const ys = corners.map((point) => point[1]);

    return {
        x0: Math.min(...xs),
        x1: Math.max(...xs),
        y0: Math.min(...ys),
        y1: Math.max(...ys),
    };
};

const isRectanglePath = (segments) =>
    segments.length > 0 &&
    segments.every((segment) => {
        const values = Array.from(segment);
        return (
            values.length === 13 &&
            values[0] === 0 &&
            values[3] === 1 &&
            values[6] === 1 &&
            values[9] === 1 &&
            values[12] === 4
        );
    });

// Finds stroked rectangles in page coordinates. A book box can span several
// pages: the same tall rectangle is painted on each page with the page matrix.
export const findStrokedBoxes = (operatorList, pdfjs) => {
    const { OPS } = pdfjs;
    const drawNames = new Map(Object.entries(OPS).map(([name, value]) => [value, name]));
    const stack = [];
    let matrix = IDENTITY;
    const boxes = [];

    for (let index = 0; index < operatorList.fnArray.length; index++) {
        const operator = operatorList.fnArray[index];
        const args = operatorList.argsArray[index];

        if (operator === OPS.save) {
            stack.push(matrix);
            continue;
        }

        if (operator === OPS.restore) {
            matrix = stack.pop() ?? IDENTITY;
            continue;
        }

        if (operator === OPS.transform) {
            matrix = multiply(matrix, args);
            continue;
        }

        if (operator !== OPS.constructPath) continue;

        const draw = drawNames.get(args[0]);
        if (!STROKE_OPS.has(draw)) continue;
        if (!isRectanglePath(args[1])) continue;

        const bounds = transformedBounds(matrix, args[2]);
        if (bounds.x1 - bounds.x0 < 50 || bounds.y1 - bounds.y0 < 40) continue;

        boxes.push(bounds);
    }

    return boxes;
};
