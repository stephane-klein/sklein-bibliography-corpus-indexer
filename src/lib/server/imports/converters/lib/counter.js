// Counts values. Two counters can be added and subtracted.
export class Counter {
    #counts = new Map();

    constructor(values = []) {
        this.update(values);
    }

    get(value) {
        return this.#counts.get(value) ?? 0;
    }

    add(value, count = 1) {
        this.#counts.set(value, this.get(value) + count);
    }

    update(values) {
        for (const value of values) this.add(value);
    }

    addAll(other) {
        for (const [value, count] of other.entries()) this.add(value, count);
    }

    subtractAll(other) {
        for (const [value, count] of other.entries()) this.add(value, -count);
    }

    entries() {
        return this.#counts.entries();
    }

    keys() {
        return this.#counts.keys();
    }

    get size() {
        return this.#counts.size;
    }

    total() {
        let total = 0;
        for (const count of this.#counts.values()) total += count;
        return total;
    }

    // Returns the values that this counter has more often than the other one.
    minus(other) {
        const result = new Counter();

        for (const [value, count] of this.#counts) {
            const left = count - other.get(value);
            if (left > 0) result.add(value, left);
        }

        // A counter can hold a negative count after subtractAll().
        for (const [value, count] of other.entries()) {
            if (count < 0 && !this.#counts.has(value)) result.add(value, -count);
        }

        return result;
    }

    // Returns the most frequent value. The first one wins when two are equal.
    mostCommon() {
        let best;
        let bestCount = -Infinity;

        for (const [value, count] of this.#counts) {
            if (count > bestCount) [best, bestCount] = [value, count];
        }

        return best;
    }

    toObject() {
        return Object.fromEntries(this.#counts);
    }
}
