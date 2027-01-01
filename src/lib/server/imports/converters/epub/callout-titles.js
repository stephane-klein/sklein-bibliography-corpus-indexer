// Gives a title to the callouts of an EPUB book. The title comes from the text around the
// callout, or from another place of the book that has the same statement. Without such a
// title, the model deduces one, and the Markdown says so.

import { askBatches } from "./ask-batches.js";

export const TITLES_PROMPT_VERSION = "epub-callout-titles-v3";

const BATCH_SIZE = 30;
const MAX_TOKENS = 4000;
const MAX_TITLE_LENGTH = 70;
const MAX_LABEL_LENGTH = 90;
const MAX_TEXT_LENGTH = 400;
const MAX_LABELS = 4;
// Two statements with this share of common words are the same statement.
const SAME_STATEMENT = 0.6;
// A title with this share of the words of the callout repeats it.
const REPEATED_TITLE = 0.6;
// A title of this length that stands as it is in the callout repeats it too.
const MIN_COPIED_WORDS = 3;
// A label made only of these words introduces a callout, such as "Or at least:". It is not a
// name. The list has English and French words.
const INTRODUCTION_WORDS = new Set(
    (
        "a also alternatively and as at basically briefly but conversely corollary even fact formally generally hence in " +
        "least more observation or other otherwise precisely put roughly rule say simply so sometimes speak speaking " +
        "stated still strictly technically that the thus to translated words " +
        "ainsi au aussi autre autrement autres bref brièvement c corollaire d dire dit donc du en encore est et fait " +
        "inversement mais moins mots même observation ou parfois parlant parler plus précisément règle " +
        "simplement soit traduit à"
    ).split(" "),
);
const BLOCKS = "h1, h2, h3, h4, h5, h6, p, div, li, aside[data-callout]";
const INNER_BLOCKS = "h1, h2, h3, h4, h5, h6, p, div, li, table";

const SYSTEM_PROMPT = `You give a short title to the callouts of a book. A callout is a statement that the layout sets apart, such as a law, a maxim or a key idea. The callouts are in reading order.

For each callout:
- "text" is the callout.
- "section" is the heading above it.
- "before" and "after" are the texts around it.
- "names" are labels that the book puts above the same statement in other places.
- "refused" is a title that was refused, because it only introduces or repeats the callout. In this case, deduce another title.

Give one answer to every id:
- {"title": "...", "source": "quoted"} when "before", "after" or "names" gives a proper name to this statement, such as "Primal Scenario" or "Law of Inertia". Copy the name exactly, without the words around it. Check that the name is the name of this callout, and not of the callout before or after it.
- {"title": "...", "source": "deduced"} when the book gives no name. Write a title of 2 to 5 words that tells what the callout is about in its context: the subject, the role of the statement in the argument, or the person who says it. Write it in the language of the callout. Use plain words, not a joke. Do not invent a law or a theorem. Do not copy a part of the callout.
- null only when a title would bring nothing to the reader. This is rare: the texts around the callout almost always tell its subject.

Words that only introduce a callout are not names, such as "Alternatively", "More technically stated", "Or at least", "In fact", "More briefly", "To speak precisely", "Corollary", "Rule" or "Alternative Formulations". In this case, deduce a title. Do not use the title of the section as a title. Two different callouts must not have the same deduced title.

Return JSON only: {"titles": {"1": {"title": "Primal Scenario", "source": "quoted"}, "2": null}}.`;

const textOf = (element) => element.textContent.replace(/\s+/gu, " ").trim();
const calloutText = (element) => Array.from(element.children, (child) => textOf(child)).join(" ");
// A note call, such as "[a.]" or "[xii]", tells nothing about the callout.
const aroundText = (element) =>
    element
        ? textOf(element)
              .replace(/\s*\[[^\]]{1,6}\]/gu, "")
              .trim()
        : "";
const wordsOf = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const plain = (text) => wordsOf(text).join(" ");
const isIntroduction = (text) => wordsOf(text).every((word) => INTRODUCTION_WORDS.has(word));

function similarity(first, second) {
    const [a, b] = [new Set(first), new Set(second)];
    const common = [...a].filter((word) => b.has(word)).length;

    return common / Math.max(1, a.size + b.size - common);
}

// Returns the callouts of one section, with the texts around them.
function listSectionCallouts({ root, node }) {
    const blocks = Array.from(root.querySelectorAll(BLOCKS)).filter((element) => {
        const isCallout = element.nodeName === "ASIDE";

        return (
            textOf(element) !== "" &&
            (isCallout || (!element.querySelector(INNER_BLOCKS) && !element.closest("aside[data-callout]")))
        );
    });
    const isHeading = (element) => /^H[1-6]$/u.test(element.nodeName) || element.hasAttribute("data-md-heading-role");

    return blocks.flatMap((element, index) => {
        if (element.nodeName !== "ASIDE" || element.hasAttribute("data-callout-title")) return [];

        const heading = blocks.slice(0, index).findLast((block) => isHeading(block));
        const before = blocks[index - 1];

        return [
            {
                element,
                text: calloutText(element),
                section: heading ? textOf(heading) : node.title,
                before: aroundText(before),
                canHaveLabel: Boolean(before) && before.nodeName !== "ASIDE" && !isHeading(before),
                after: aroundText(blocks[index + 1]),
            },
        ];
    });
}

// A short text that ends with a colon just above a callout can be its name.
const labelOf = ({ before, canHaveLabel }) =>
    canHaveLabel && before.length <= MAX_LABEL_LENGTH && /:\W*$/u.test(before) ? before : null;

// Adds to each callout the labels of the same statement in the other places of the book. A
// label above different statements, such as "Corollary:", is not a name.
function addNames(callouts) {
    const labelled = callouts
        .map((callout) => ({ callout, label: labelOf(callout), words: wordsOf(callout.text) }))
        .filter(({ label }) => label && !isIntroduction(label));
    const isSame = (first, second) => similarity(first.words, second.words) >= SAME_STATEMENT;
    const generic = new Set(
        [...Map.groupBy(labelled, ({ label }) => plain(label))]
            .filter(([, items]) => items.some((item) => !isSame(items[0], item)))
            .map(([label]) => label),
    );

    return callouts.map((callout) => {
        const statement = { words: wordsOf(callout.text) };
        const names = labelled
            .filter(
                (other) => other.callout !== callout && isSame(other, statement) && !generic.has(plain(other.label)),
            )
            .map(({ label }) => label);

        return { ...callout, names: [...new Set(names)].slice(0, MAX_LABELS), generic };
    });
}

function planBatches(sections) {
    const callouts = addNames(sections.flatMap((section) => listSectionCallouts(section)));

    return Array.from({ length: Math.ceil(callouts.length / BATCH_SIZE) }, (_, index) => {
        const items = callouts.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE);

        return {
            callouts: new Map(items.map((callout, position) => [String(position + 1), callout])),
            request: {
                callouts: items.map(({ text, section, before, after, names }, position) => ({
                    id: String(position + 1),
                    text: text.slice(0, MAX_TEXT_LENGTH),
                    section,
                    before: before.slice(-MAX_TEXT_LENGTH),
                    after: after.slice(0, MAX_TEXT_LENGTH),
                    ...(names.length > 0 ? { names } : {}),
                })),
            },
        };
    });
}

// Returns { title, isDeduced }, or null. The code checks that the book has a quoted title.
function checkTitle(answer, { text, before, after, names, generic }) {
    if (typeof answer?.title !== "string") return null;

    const title = answer.title
        .replace(/[\s*_`[\]]+/gu, " ")
        .replace(/[\s:.]+$/u, "")
        .trim();
    const words = wordsOf(title);
    const own = new Set(wordsOf(text));
    const repeated = words.filter((word) => own.has(word)).length;

    if (words.length === 0 || title.length > MAX_TITLE_LENGTH || generic.has(plain(title))) return null;
    if (isIntroduction(title)) return null;
    if (repeated === words.length && repeated >= REPEATED_TITLE * own.size) return null;
    if (words.length >= MIN_COPIED_WORDS && ` ${plain(text)} `.includes(` ${plain(title)} `)) return null;

    const places = [before, after, ...names].map((place) => ` ${plain(place)} `);
    const isInPlaces = places.some((place) => place.includes(` ${plain(title)} `));
    // The model can call "deduced" a name that stands in the texts. One word is not a name.
    const isQuoted = isInPlaces && (answer.source === "quoted" || words.length > 1);

    return { title, isDeduced: !isQuoted };
}

const titlesOf = (data) => (data?.titles !== null && typeof data?.titles === "object" ? data.titles : null);

// Asks once, then asks once more for the callouts whose title is refused.
async function askTitles({ callouts, request }, { title, llm }) {
    const ask = (items) =>
        llm.askJson({
            system: SYSTEM_PROMPT,
            user: { book_title: title, callouts: items },
            maxTokens: MAX_TOKENS,
        });
    const first = await ask(request.callouts);
    const titles = titlesOf(first.data);

    if (!titles) return { titles, cost: first.cost };

    const refused = request.callouts
        .filter(({ id }) => titles[id]?.title && !checkTitle(titles[id], callouts.get(id)))
        .map((item) => ({ ...item, refused: titles[item.id].title }));

    if (refused.length === 0) return { titles, cost: first.cost };

    llm.checkBudget();

    const second = await ask(refused);

    return { titles: { ...titles, ...titlesOf(second.data) }, cost: first.cost + second.cost };
}

// Writes the titles on the callouts of the sections. report.callout_titles lists them.
export async function addCalloutTitles(sections, { title, llm, cache, onProgress, checkpoint, report }) {
    if (!llm) return;

    const batches = planBatches(sections);
    const total = batches.reduce((sum, { callouts }) => sum + callouts.size, 0);
    let done = 0;

    const answers = await askBatches(batches, {
        directory: "callout-titles",
        promptVersion: TITLES_PROMPT_VERSION,
        ask: async (batch) => {
            const { titles, cost } = await askTitles(batch, { title, llm });

            return {
                answer: { titles: titles ?? {} },
                cost,
                error: titles ? null : `no usable titles for ${batch.callouts.size} callouts`,
            };
        },
        onAnswer: ({ callouts }) => {
            done += callouts.size;
            onProgress({ stage: "callout_titles", done, total });
        },
        llm,
        cache,
        checkpoint,
        report,
    });

    report.callout_titles = batches.flatMap(({ callouts }, index) =>
        [...callouts].map(([id, callout]) => {
            const found = checkTitle(answers[index].titles[id], callout);

            if (found) {
                callout.element.setAttribute("data-callout-title", found.title);
                if (found.isDeduced) callout.element.setAttribute("data-callout-deduced", "true");
            }

            return {
                text: callout.text.slice(0, MAX_TEXT_LENGTH),
                title: found?.title ?? null,
                is_deduced: found?.isDeduced ?? false,
            };
        }),
    );
}
