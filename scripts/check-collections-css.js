#!/usr/bin/env node
// Fails when the committed collection-body stylesheet is older than the allowed
// class list. Without this check a stale file renders classes with no effect,
// which is silent.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCollectionCss, COLLECTION_CSS_PATH } from "./collection-css.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const expected = await buildCollectionCss();

const actual = await readFile(join(root, COLLECTION_CSS_PATH), "utf8").catch(() => null);

if (actual === null) {
    console.error(`${COLLECTION_CSS_PATH} is missing. Run \`pnpm generate:collections-css\`.`);
    process.exit(1);
}

if (actual !== expected) {
    console.error(`${COLLECTION_CSS_PATH} is out of date. Run \`pnpm generate:collections-css\`.`);
    process.exit(1);
}

console.log("Collection stylesheet is up to date.");
