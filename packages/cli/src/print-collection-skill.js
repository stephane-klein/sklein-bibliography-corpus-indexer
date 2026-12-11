import { readFile } from "node:fs/promises";

const SKILL_PATH = new URL("../skills/collection-body/SKILL.md", import.meta.url);

// Writes the skill as-is, so the caller can redirect it to a file. The CLI logs
// to stderr, so stdout carries only the Markdown.
export async function runPrintCollectionSkill() {
    process.stdout.write(await readFile(SKILL_PATH, "utf8"));
}
