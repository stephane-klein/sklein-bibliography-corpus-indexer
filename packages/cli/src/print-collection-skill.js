import { readFile } from "node:fs/promises";

// Writes the skill as-is, so the caller can redirect it to a file. The CLI logs
// to stderr, so stdout carries only the Markdown.
export async function runPrintCollectionSkill() {
    const path = new URL("../skills/collection-content/SKILL.md", import.meta.url);
    process.stdout.write(await readFile(path, "utf8"));
}
