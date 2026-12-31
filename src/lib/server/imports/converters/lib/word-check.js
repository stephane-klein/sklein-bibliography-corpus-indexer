// Compares the words before and after a step of the conversion.

import { ConversionError } from "./errors.js";

// The model makes small mistakes. They must not lose a whole book. But a large difference
// means that a part of the book is wrong.
const MAX_SHARE = 0.01;

// Returns the words that differ, or an empty object. Throws when too many words differ.
export function compareWordCounts(before, after, step) {
    const missing = before.minus(after);
    const added = after.minus(before);

    if (missing.size === 0 && added.size === 0) return {};

    const difference = { missing: missing.toObject(), added: added.toObject() };

    if (Math.max(missing.total(), added.total()) > before.total() * MAX_SHARE) {
        throw new ConversionError(
            `${step}: too many words differ: ${missing.total()} missing and ${added.total()} added of ${before.total()}`,
        );
    }

    return difference;
}
