// Compares two sequences. This is the algorithm of Python's difflib, because the
// thresholds of this pipeline were measured with it.
export class SequenceMatcher {
    #a;
    #b;
    #positions = new Map();

    constructor(a, b, { autojunk = true } = {}) {
        this.#a = typeof a === "string" ? Array.from(a) : a;
        this.#b = typeof b === "string" ? Array.from(b) : b;

        this.#b.forEach((item, index) => {
            const found = this.#positions.get(item);
            if (found) found.push(index);
            else this.#positions.set(item, [index]);
        });

        const length = this.#b.length;

        if (autojunk && length >= 200) {
            const limit = Math.floor(length / 100) + 1;
            for (const [item, found] of this.#positions) {
                if (found.length > limit) this.#positions.delete(item);
            }
        }
    }

    #longestMatch(aLow, aHigh, bLow, bHigh) {
        const a = this.#a;
        const b = this.#b;
        let [bestA, bestB, bestSize] = [aLow, bLow, 0];
        let lengths = new Map();

        for (let i = aLow; i < aHigh; i += 1) {
            const next = new Map();

            for (const j of this.#positions.get(a[i]) ?? []) {
                if (j < bLow) continue;
                if (j >= bHigh) break;

                const size = (lengths.get(j - 1) ?? 0) + 1;
                next.set(j, size);
                if (size > bestSize) [bestA, bestB, bestSize] = [i - size + 1, j - size + 1, size];
            }

            lengths = next;
        }

        while (bestA > aLow && bestB > bLow && a[bestA - 1] === b[bestB - 1]) {
            bestA -= 1;
            bestB -= 1;
            bestSize += 1;
        }

        while (bestA + bestSize < aHigh && bestB + bestSize < bHigh && a[bestA + bestSize] === b[bestB + bestSize]) {
            bestSize += 1;
        }

        return [bestA, bestB, bestSize];
    }

    matchingBlocks() {
        const queue = [[0, this.#a.length, 0, this.#b.length]];
        const blocks = [];

        while (queue.length > 0) {
            const [aLow, aHigh, bLow, bHigh] = queue.pop();
            const [i, j, size] = this.#longestMatch(aLow, aHigh, bLow, bHigh);

            if (size === 0) continue;

            blocks.push([i, j, size]);
            if (aLow < i && bLow < j) queue.push([aLow, i, bLow, j]);
            if (i + size < aHigh && j + size < bHigh) queue.push([i + size, aHigh, j + size, bHigh]);
        }

        blocks.sort((x, y) => x[0] - y[0] || x[1] - y[1]);

        const merged = [];

        for (const [i, j, size] of blocks) {
            const last = merged.at(-1);
            if (last && last[0] + last[2] === i && last[1] + last[2] === j) last[2] += size;
            else merged.push([i, j, size]);
        }

        merged.push([this.#a.length, this.#b.length, 0]);

        return merged;
    }

    // Returns only the places that differ, as [aStart, aEnd, bStart, bEnd].
    differences() {
        const result = [];
        let i = 0;
        let j = 0;

        for (const [aStart, bStart, size] of this.matchingBlocks()) {
            if (i < aStart || j < bStart) result.push([i, aStart, j, bStart]);
            i = aStart + size;
            j = bStart + size;
        }

        return result;
    }

    ratio() {
        const length = this.#a.length + this.#b.length;
        const matches = this.matchingBlocks().reduce((sum, block) => sum + block[2], 0);

        return length ? (2 * matches) / length : 1;
    }
}
