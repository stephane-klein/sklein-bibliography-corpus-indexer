// Rewrites the titles that are in capital letters. Only a model knows that "SIMONE WEIL" is
// a name and that "BFMTV" stays in capitals. The code refuses an answer that changes a letter.

import { createHash } from "node:crypto";

import { logger } from "#lib/server/logger.js";
import { isLlmConfigured } from "#lib/server/llm.js";

import { stableStringify } from "./cache.js";
import { createImportModel } from "./import-model.js";
import { createImportLlmCache } from "./llm-cache.js";
import { dumpYaml, parseYaml } from "./metadata.js";

export const TITLE_CASE_PROMPT_VERSION = "title-case-v1";
const TITLES_PER_CALL = 30;
const MIN_ANSWER_TOKENS = 500;
const MIN_CAPITALS = 4;
const ROMAN_NUMERAL = /^M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/;
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;
const YAML_TITLE = /^(\s*(?:- )?)title: (.+)$/gm;
const HEADING = /^(#{1,6}\s+)(.+?)(\s*)$/;
const FENCE = /^\s*(?:```|~~~)/;

const SYSTEM_PROMPT = `You receive titles of books, chapters and videos. Some words are in capital letters only for decoration. Rewrite each title with the normal capital letters of its language.

- Change only capital letters, small letters and missing accents. Keep every word, every letter, every number, all the punctuation, the symbols and the Markdown marks.
- A French title has a capital letter on its first word and on proper nouns only. After a separator such as " : ", " - ", " | " or ". ", the words that were in capital letters start with a capital letter: "JEAN DUPONT : QUI A PEUR DU LOUP ?" becomes "Jean Dupont : Qui a peur du loup ?".
- Write the names of people, places, works and organizations with their usual capital letters: "SIMONE WEIL" becomes "Simone Weil".
- Keep the acronyms and the Roman numerals in capital letters: "BFMTV", "URSS", "IA", "XXL", "XIX".
- Add the accents that capital letters often lose: "L'ETAT" becomes "L'État".
- A word in capital letters for emphasis becomes a normal word: "Le PRINCE de MACHIAVEL" becomes "Le Prince de Machiavel".

Return JSON only, with the same keys as the titles: {"1": "First title", "2": "Second title"}.`;

// Two words in capitals ("LE FN"), a long one ("PIRE") or a whole title ("FIN").
export function hasCapitalWords(title) {
    const words = title.match(/[\p{L}\p{M}]+/gu) ?? [];
    const isCapital = words.map((word) => /^\p{Lu}{2,}$/u.test(word) && !ROMAN_NUMERAL.test(word));
    const letters = words.join("");

    return (
        words.some((word, index) => isCapital[index] && word.length >= MIN_CAPITALS) ||
        isCapital.some((value, index) => value && isCapital[index + 1]) ||
        (isCapital.includes(true) && letters === letters.toUpperCase())
    );
}

const withoutCase = (text) =>
    text
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .replaceAll("œ", "oe")
        .replaceAll("æ", "ae")
        .replaceAll("’", "'")
        .replace(/\s+/g, " ")
        .trim();

export const isSameTitle = (before, after) => typeof after === "string" && withoutCase(before) === withoutCase(after);

const chunksOf = (items, size) =>
    Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

async function askTitles({ titles, documentTitle, llm, cache }) {
    const user = {
        document_title: documentTitle,
        titles: Object.fromEntries(titles.map((title, index) => [String(index + 1), title])),
    };
    const key = `title-case-${createHash("sha256")
        .update(
            stableStringify({
                prompt_version: TITLE_CASE_PROMPT_VERSION,
                provider: llm.provider,
                model: llm.model,
                reasoning_effort: llm.reasoning_effort,
                user,
            }),
        )
        .digest("hex")}`;
    const cached = await cache.get(key);

    if (cached) return cached.titles;

    llm.checkBudget();

    const answer = await llm.askJson({
        system: SYSTEM_PROMPT,
        user,
        maxTokens: Math.max(MIN_ANSWER_TOKENS, titles.join("").length * 2),
    });

    if (!answer.data) throw new Error("The model gave no titles");

    const answers = titles.map((_title, index) => answer.data[String(index + 1)] ?? null);
    await cache.set(key, { titles: answers, cost_usd: answer.cost });

    return answers;
}

// Returns a Map from each title in capitals to its new form. A title that the model changed
// in another way is not in the Map, so it stays as it is.
export async function findTitleCases({ titles, documentTitle, llm, cache }) {
    const fixed = new Map();

    for (const group of chunksOf(titles, TITLES_PER_CALL)) {
        const answers = await askTitles({ titles: group, documentTitle, llm, cache });

        for (const [index, title] of group.entries()) {
            if (isSameTitle(title, answers[index])) fixed.set(title, answers[index].trim());
            else logger.warn({ title, answer: answers[index] }, "The model changed the words of a title");
        }
    }

    return fixed;
}

// Gives each title of a YAML text or each heading of a Markdown text to replaceTitle.
const mapYamlTitles = (text, replaceTitle) =>
    text.replace(YAML_TITLE, (line, indent, value) => {
        const title = parseYaml(value);
        const replaced = typeof title === "string" ? replaceTitle(title) : title;

        return replaced === title ? line : `${indent}${dumpYaml({ title: replaced }).trimEnd()}`;
    });

export function mapMarkdownTitles(text, replaceTitle) {
    const frontmatter = FRONTMATTER.exec(text)?.[0] ?? "";
    let isCode = false;
    const body = text
        .slice(frontmatter.length)
        .split("\n")
        .map((line) => {
            if (FENCE.test(line)) isCode = !isCode;

            const heading = isCode ? null : HEADING.exec(line);

            return heading ? `${heading[1]}${replaceTitle(heading[2])}${heading[3]}` : line;
        })
        .join("\n");

    return mapYamlTitles(frontmatter, replaceTitle) + body;
}

function mapFileTitles({ toc, markdown, ...others }, replaceTitle) {
    return {
        ...others,
        toc: toc === null ? null : mapYamlTitles(toc, replaceTitle),
        markdown: markdown.map((file) => ({ ...file, content: mapMarkdownTitles(file.content, replaceTitle) })),
    };
}

async function findImportTitleCases({ titles, documentTitle, importRecord, stageRecord, signal }) {
    const capitals = [...new Set(titles)].filter((title) => hasCapitalWords(title));

    if (capitals.length === 0 || !isLlmConfigured()) return new Map();

    return await findTitleCases({
        titles: capitals,
        documentTitle,
        llm: await createImportModel({ importRecord, stageRecord, signal, operation: "title_case" }),
        cache: createImportLlmCache({ sourceSha256: importRecord.source_sha256 }),
    });
}

export async function fixDocumentTitle(title, context) {
    const fixed = await findImportTitleCases({ titles: [title], documentTitle: title, ...context });

    return fixed.get(title) ?? title;
}

// Fixes the files of the markdown stage: chapter titles, headings and table of contents.
export async function fixFileTitles(files, context) {
    const titles = [];

    mapFileTitles(files, (title) => {
        titles.push(title);
        return title;
    });

    const fixed = await findImportTitleCases({ titles, ...context });

    return fixed.size === 0 ? files : mapFileTitles(files, (title) => fixed.get(title) ?? title);
}

// The stage cache keys contain this value. Without a model, the titles do not change.
export const titleCaseOptions = () => (isLlmConfigured() ? { title_case: TITLE_CASE_PROMPT_VERSION } : {});
