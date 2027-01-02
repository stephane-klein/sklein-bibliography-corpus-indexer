// Tells who speaks in a dialogue. The subtitles do not say it, so a model deduces it from
// the text and it can be wrong. The model only gives the sentences where the speaker
// changes. It never writes the text, so it cannot change a word.

import { createHash } from "node:crypto";

import { stableStringify } from "../cache.js";

export const SPEAKERS_PROMPT_VERSION = "video-speakers-v1";
const UNKNOWN = "?";
const SENTENCES_PER_CALL = 200;
const CONTEXT_SENTENCES = 8;
const MAX_DESCRIPTION = 1500;
const MAX_TOKENS = 8000;
const SENTENCES = new Intl.Segmenter("fr", { granularity: "sentence" });
// A heading, or a block that only says "[music]".
const NOT_SPOKEN = /^(?:#{1,6}\s|\[[^\]]*\]$)/;
const UNKNOWN_LABELS = { fr: "Intervenant non identifié", en: "Unidentified speaker" };

export const SPEAKER_LABEL = /^\*\*[^*\n]+ :\*\* /;

const SYSTEM_PROMPT = `You find who speaks in the transcript of a video. You receive the title, the description, the known speakers and numbered sentences. The transcript has no speaker marks.

- Give the number of each sentence where the speaker changes, with the name of the new speaker. The first number is the first sentence of the list.
- Use only the names in "speakers", exactly as they are written. Use "${UNKNOWN}" for any other person, and when you are not sure. A wrong name is worse than "${UNKNOWN}".
- First find the role of each speaker: who receives the other, who asks the questions, who explains. Then keep these roles for the whole video.
- A person who says a name to greet, to thank or to ask a question is not the person with that name. "Merci Jeanne" is not said by Jeanne.
- The person who answers a question is not the person who asked it. A rhetorical question stays with the same speaker.
- A short reaction such as "Oui", "D'accord" or "Bien sûr" in the middle of a long explanation is often the other person.
- Speakers do not always alternate. Do not give a change when the same person continues.

Return JSON only: {"turns": [{"start": 0, "speaker": "First Last"}]}.`;

// A sentence keeps the number of its block, so the paragraphs and the headings stay.
function splitBlocks(markdown) {
    const blocks = markdown.split(/\n{2,}/);
    const sentences = blocks.flatMap((text, block) =>
        NOT_SPOKEN.test(text)
            ? []
            : Array.from(SENTENCES.segment(text), ({ segment }) => ({ block, text: segment })).filter(
                  ({ text: sentence }) => sentence.trim() !== "",
              ),
    );

    return { blocks, sentences };
}

// Returns one speaker for each sentence of the group, or null when the answer is not usable.
function readTurns(answer, { first, count, speakers }) {
    const turns = (Array.isArray(answer?.turns) ? answer.turns : [])
        .filter(({ start } = {}) => Number.isInteger(start) && start >= first && start < first + count)
        .toSorted((left, right) => left.start - right.start);

    if (turns.length === 0) return null;

    return Array.from({ length: count }, (_, index) => {
        const turn = turns.findLast(({ start }) => start <= first + index);

        return speakers.includes(turn?.speaker) ? turn.speaker : UNKNOWN;
    });
}

async function askSpeakers({ video, speakers, sentences, first, previous, llm, cache }) {
    const numbered = (list, start) => list.map(({ text }, index) => `[${start + index}] ${text.trim()}`).join("\n");
    const count = Math.min(SENTENCES_PER_CALL, sentences.length - first);
    const contextStart = Math.max(0, first - CONTEXT_SENTENCES);
    const user = {
        title: video.title,
        channel: video.channel,
        description: String(video.description ?? "").slice(0, MAX_DESCRIPTION),
        speakers,
        ...(first === 0
            ? {}
            : {
                  sentences_before: sentences
                      .slice(contextStart, first)
                      .map(({ text }, index) => `${previous[contextStart + index]}: ${text.trim()}`)
                      .join("\n"),
              }),
        sentences: numbered(sentences.slice(first, first + count), first),
    };
    const key = `video-speakers-${createHash("sha256")
        .update(
            stableStringify({
                prompt_version: SPEAKERS_PROMPT_VERSION,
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

    const answer = await llm.askJson({ system: SYSTEM_PROMPT, user, maxTokens: MAX_TOKENS });
    const result = { speakers: readTurns(answer.data, { first, count, speakers }), cost_usd: answer.cost };
    await cache.set(key, result);

    return result;
}

// Each paragraph starts with its speaker, so a passage that the search finds keeps it.
function writeLabels({ blocks, sentences, found, language }) {
    const unknownLabel = UNKNOWN_LABELS[language] ?? UNKNOWN_LABELS.en;

    return blocks
        .flatMap((text, block) => {
            const own = sentences.flatMap((sentence, index) =>
                sentence.block === block ? [{ text: sentence.text, speaker: found[index] }] : [],
            );

            if (own.length === 0) return [text];

            return own
                .reduce((turns, sentence) => {
                    const last = turns.at(-1);

                    return last?.speaker === sentence.speaker
                        ? [...turns.slice(0, -1), { ...last, text: last.text + sentence.text }]
                        : [...turns, sentence];
                }, [])
                .map(
                    ({ speaker, text: turn }) => `**${speaker === UNKNOWN ? unknownLabel : speaker} :** ${turn.trim()}`,
                );
        })
        .join("\n\n");
}

// Returns { markdown, report }. The text has no names when the model gives no usable answer
// or finds only one voice.
export async function labelSpeakers({ markdown, video, speakers, llm, cache, checkpoint, onProgress }) {
    const { blocks, sentences } = splitBlocks(markdown);
    const found = [];
    let cost = 0;

    while (found.length < sentences.length) {
        onProgress({ step: "speakers", done: found.length, total: sentences.length });
        await checkpoint();

        const answer = await askSpeakers({
            video,
            speakers,
            sentences,
            first: found.length,
            previous: found,
            llm,
            cache,
        });

        cost += answer.cost_usd;
        if (!answer.speakers) return { markdown, report: { speaker_attribution: "failed", cost_usd: cost } };

        found.push(...answer.speakers);
    }

    if (new Set(found).size < 2) return { markdown, report: { speaker_attribution: "single", cost_usd: cost } };

    return {
        markdown: writeLabels({ blocks, sentences, found, language: video.language }),
        report: {
            speaker_attribution: "text",
            turns: found.filter((speaker, index) => speaker !== found[index - 1]).length,
            unidentified_share: found.filter((speaker) => speaker === UNKNOWN).length / found.length,
            cost_usd: cost,
        },
    };
}
