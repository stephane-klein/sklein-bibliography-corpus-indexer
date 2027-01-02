// Proposes the authors of a video. YouTube only gives the name of the channel.

import { normalizeAuthors } from "../markdown-files.js";
import { captionsText } from "./captions.js";

export const AUTHORS_PROMPT_VERSION = "video-authors-v1";
const CACHE_KEY = "video-authors";
const MAX_DESCRIPTION = 3000;
const MAX_TRANSCRIPT = 6000;
const MAX_TOKENS = 500;

const SYSTEM_PROMPT = `You find who speaks in a YouTube video. You receive the title, the name of the channel, the description, the beginning of the transcript, and the authors that the library already knows.

- The authors are the people who speak in the video: the host and the guests.
- Give the real name of a person, not the name of the channel or a pseudonym, when you know it.
- When a known author is the same person, copy the name exactly as it is in known_authors.
- A person that the speakers only talk about, quote or thank is not an author.
- Do not guess a name. Use [] when nothing names the speakers.
- likely_dialogue is true when at least two people speak, false when one person speaks, null when you cannot tell.

Return JSON only: {"authors": ["First Last"], "likely_dialogue": false}.`;

const isCurrent = (cached, llm) =>
    cached?.prompt_version === AUTHORS_PROMPT_VERSION &&
    cached.model === llm.model &&
    cached.reasoning_effort === llm.reasoning_effort;

// Returns { authors, likely_dialogue }.
export async function proposeAuthors({ video, lines, knownAuthors, llm, cache }) {
    const cached = await cache.get(CACHE_KEY);

    if (isCurrent(cached, llm)) return cached.proposal;

    const answer = await llm.askJson({
        system: SYSTEM_PROMPT,
        user: {
            title: video.title,
            channel: video.channel,
            description: video.description.slice(0, MAX_DESCRIPTION),
            transcript_start: captionsText(lines).slice(0, MAX_TRANSCRIPT),
            known_authors: knownAuthors,
        },
        maxTokens: MAX_TOKENS,
    });

    if (!answer.data) throw new Error("The model gave no authors");

    const { authors, likely_dialogue: likelyDialogue } = answer.data;
    const proposal = {
        authors: [...new Set(normalizeAuthors(authors))],
        likely_dialogue: typeof likelyDialogue === "boolean" ? likelyDialogue : null,
    };

    await cache.set(CACHE_KEY, {
        prompt_version: AUTHORS_PROMPT_VERSION,
        model: llm.model,
        reasoning_effort: llm.reasoning_effort,
        proposal,
        cost_usd: answer.cost,
    });

    return proposal;
}
