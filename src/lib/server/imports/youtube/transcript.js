// Turns the captions of a video into a readable Markdown text. The model adds the
// punctuation, the paragraphs and the headings. It must not change the words.

import { createHash } from "node:crypto";

import dedent from "dedent";

import { stableStringify } from "../cache.js";
import { Counter } from "../converters/lib/counter.js";
import { ConversionError } from "../converters/lib/errors.js";
import { roundTo } from "../converters/lib/numbers.js";
import { captionsText, splitCaptionLines } from "./captions.js";
import { labelSpeakers } from "./speakers.js";
import { addTimecodes, comparableWords } from "./timecodes.js";

export const TRANSCRIPT_PROMPT_VERSION = "video-transcript-v1";
const CHARACTERS_PER_TOKEN = 3.5;
const MAX_PART_CHARACTERS = 28_000;
const MIN_ANSWER_TOKENS = 2048;
// The model corrects misheard words, so some words differ. Below this share, it wrote a
// summary or it forgot a part of the text.
const MIN_KEPT_SHARE = 0.85;

const SYSTEM_PROMPT = `You clean up a YouTube video transcript so it can be read, without rewriting it.

- You are not an editor: you do not improve the text and you do not correct the speaker.
- The output is a citable transcript, in the speaker's own words and own word order.
- Write in the same language as the transcript.
- You are transcribing, not summarizing. Preserve the speaker's words and the direct speech.
- Do not summarize and do not add facts that are not in the transcript.
- Never convert direct speech into reported speech: do not write phrases like "the journalist asks", "X says that" or "he explains".
- Keep the repetitions, digressions and examples from the transcript.
- The transcript is spoken language, often improvised. Keep its oral syntax, even when it is loose: repeated words, false starts, unfinished sentences, unusual word order, dropped negations.
- Do not correct, reword, reorder or "improve" the speaker's grammar. Never replace an oral turn of phrase by a more formal or more standard one.
- Only fix what comes from the automatic transcription: broken cues, missing punctuation, capitalisation and obviously misheard words.
- Example: if the transcript says "comment vous caractérisez, comment vous qualifiez la journée", keep "comment vous caractérisez, comment vous qualifiez la journée". Do not write "comment caractérisez-vous, comment qualifiez-vous la journée".
- Merge the fragmented cues into full sentences and paragraphs.
- Do not add speaker labels, speaker names or dialogue formatting.
- Do not write lines like \`**Name :**\` or \`Name:\`, and do not use bold to mark speaker turns.
- If the transcript is a dialogue, keep the original order of the turns but do not label them.
- You may add section headings (##, ###) when the transcript clearly moves between topics.
- Do not add a main title, it is provided separately.
- Do not wrap the output in code fences.
- Output only the Markdown body.
- Before answering, reread your text sentence by sentence and check that no sentence has been turned into a more formal or more standard version of the spoken words.`;

const buildPrompt = ({ title, text, number, total }) =>
    dedent`
    Title: ${title}
    ${total > 1 ? `\nThis is part ${number} of ${total} of the transcript. It can start or end in the middle of a sentence.\n` : ""}
    Keep the speaker's spoken words and word order: do not correct the grammar.

    Transcript:
`.concat("\n", text);

const cleanAnswer = (content) =>
    String(content ?? "")
        .trim()
        .replace(/^```[a-z]*\n/, "")
        .replace(/\n```$/, "")
        .trim();

const withoutHeadings = (markdown) => markdown.replace(/^#{1,6}\s.*$/gm, "");

export function compareTranscriptWords(source, markdown) {
    const before = new Counter(comparableWords(source));
    const after = new Counter(comparableWords(withoutHeadings(markdown)));
    const total = Math.max(1, before.total());

    return {
        words: before.total(),
        missing_words: before.minus(after).total(),
        added_words: after.minus(before).total(),
        kept_share: roundTo(1 - before.minus(after).total() / total, 4),
    };
}

// Throws when the answer is not the whole text of the part.
function checkAnswer({ answer, markdown, text, number, total }) {
    const label = `Part ${number} of ${total} of the transcript`;

    if (answer.finishReason !== "stop") {
        throw new ConversionError(`${label}: the model stopped before the end (${answer.finishReason})`);
    }

    if (markdown === "") throw new ConversionError(`${label}: the model gave no text`);

    const { kept_share: keptShare } = compareTranscriptWords(text, markdown);

    if (keptShare < MIN_KEPT_SHARE) {
        throw new ConversionError(
            `${label}: the model kept only ${Math.round(keptShare * 100)} % of the words, so the text is not a faithful transcript`,
        );
    }
}

async function convertPart({ title, text, number, total, llm, cache }) {
    const user = buildPrompt({ title, text, number, total });
    const key = `video-transcript-${createHash("sha256")
        .update(
            stableStringify({
                prompt_version: TRANSCRIPT_PROMPT_VERSION,
                provider: llm.provider,
                model: llm.model,
                reasoning_effort: llm.reasoning_effort,
                user,
            }),
        )
        .digest("hex")}`;
    const cached = await cache.get(key);

    if (cached) return cached;

    llm.checkBudget();

    const answer = await llm.chat({
        messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: user },
        ],
        maxTokens: Math.max(MIN_ANSWER_TOKENS, Math.ceil((text.length / CHARACTERS_PER_TOKEN) * 2)),
    });
    const markdown = cleanAnswer(answer.content);

    checkAnswer({ answer, markdown, text, number, total });

    const result = { markdown, cost_usd: answer.cost };
    await cache.set(key, result);

    return result;
}

const headingText = (block) => /^#{1,6}\s+(.+)$/.exec(block)?.[1].trim().toLowerCase();

// The title is the only heading of level 1. Two parts can also give the same heading at
// their border.
function joinParts(parts, title) {
    return parts
        .flatMap(({ markdown }) => markdown.split(/\n{2,}/))
        .map((block) => block.trim().replace(/^#\s/, "## "))
        .filter((block) => block !== "" && headingText(block) !== title.toLowerCase())
        .filter(
            (block, index, blocks) =>
                !headingText(block) || headingText(block) !== headingText(blocks[index - 1] ?? ""),
        )
        .join("\n\n");
}

// Returns { body, report }. speakers is null when the text must not have names.
export async function convertTranscript({ title, lines, video, speakers = null, llm, cache, checkpoint, onProgress }) {
    const texts = splitCaptionLines(lines, MAX_PART_CHARACTERS).map((part) => captionsText(part));
    const parts = [];

    for (const [index, text] of texts.entries()) {
        onProgress({ step: "transcript", done: index, total: texts.length });
        await checkpoint();
        parts.push(await convertPart({ title, text, number: index + 1, total: texts.length, llm, cache }));
    }

    const joined = joinParts(parts, title);
    const labelled = speakers
        ? await labelSpeakers({ markdown: joined, video, speakers, llm, cache, checkpoint, onProgress })
        : { markdown: joined, report: { speaker_attribution: "none", cost_usd: 0 } };
    const { markdown, paragraphs, aligned } = addTimecodes(labelled.markdown, lines);

    return {
        body: `# ${title}\n\n${markdown}\n`,
        report: {
            parts: parts.length,
            paragraphs,
            paragraphs_with_timecode: aligned,
            ...compareTranscriptWords(captionsText(lines), joined),
            ...labelled.report,
            model: llm.model,
            cost_usd: parts.reduce((total, part) => total + part.cost_usd, labelled.report.cost_usd),
            cost_basis: "list_price",
        },
    };
}
