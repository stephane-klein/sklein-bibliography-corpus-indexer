import assert from "node:assert/strict";

import { assemblePages } from "../../../src/lib/server/imports/converters/pdf/assembly.js";

export const includes = (text, part) => assert.ok(text.includes(part), `${JSON.stringify(part)} is not in:\n${text}`);
export const excludes = (text, part) => assert.ok(!text.includes(part), `${JSON.stringify(part)} is in:\n${text}`);

export const page = (number, markdown, kind = "body") => ({
    page: number,
    markdown,
    kind: typeof kind === "string" ? kind : kind.kind,
});

// bookLines is an object: page number -> printed lines. Returns [markdown, report].
export function assemble(pages, { bookLines = {}, ...options } = {}) {
    const lines = [];

    for (const [number, items] of Object.entries(bookLines)) lines[number - 1] = items;

    const { markdown, report } = assemblePages(pages, {
        ...options,
        bookLines: Array.from(lines, (items) => items ?? []),
    });

    return [markdown, report];
}
