#!/usr/bin/env node
// Writes the collection-body stylesheet. Run it after changing the allowed
// utility list in src/lib/shared/collection-body-classes.js. The output lives
// next to the private collections layout, which is its only importer.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCollectionCss, COLLECTION_CSS_PATH } from "./collection-css.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const target = join(root, COLLECTION_CSS_PATH);
const css = await buildCollectionCss();

await mkdir(dirname(target), { recursive: true });
await writeFile(target, css, "utf8");

console.log(`Wrote ${COLLECTION_CSS_PATH} (${Buffer.byteLength(css, "utf8")} bytes)`);
