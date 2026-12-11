import { readFile } from "node:fs/promises";

const SKILLS = new Map([
    ["body", "collection-body"],
    ["script", "collection-script"],
]);

// Writes the skill as-is, so the caller can redirect it to a file. The CLI logs
// to stderr, so stdout carries only the Markdown.
export async function runPrintCollectionSkill(name) {
    const directory = SKILLS.get(name);

    if (directory === undefined) {
        throw new Error(`unknown skill "${name}"; use body or script`);
    }

    const path = new URL(`../skills/${directory}/SKILL.md`, import.meta.url);
    process.stdout.write(await readFile(path, "utf8"));
}
