// Asks the model for the role of each block of an EPUB book. The model reads the text and
// the style of the blocks, and it answers only with labels. It never writes the text.

export const ROLES_PROMPT_VERSION = "epub-roles-v2";

const BATCH_SIZE = 100;
const WORKERS = 5;
const MAX_TOKENS = 4000;
const PREVIOUS_TEXTS = 2;
const ROLES = new Set([
    "quote",
    "attribution",
    "pre_title",
    "heading_1",
    "heading_2",
    "heading_3",
    "heading_4",
    "callout",
    "list_item",
    "page_number",
    "normal",
]);

const SYSTEM_PROMPT = `You label the blocks of one chapter of an EPUB book to recover its structure. The blocks are in reading order. A long text is cut with "…".

"style" tells how a block differs from the ordinary paragraphs of the book. A block without "style" looks like an ordinary paragraph. "class" is the class name of the block. Blocks with the same class and the same style often have the same role. An entry with "heading" is a heading that is already known: use it as context and give it no role.

Give one role to every block that has an "id":
- normal: an ordinary paragraph, and any block that fits no other role, such as a dedication, a copyright line, a bibliography entry or a caption. Most blocks are normal.
- heading_1, heading_2, heading_3, heading_4: the title of the part of the text that follows. heading_1 is the most important inside the chapter. A title is short and is not a sentence of the paragraph before or after it.
- pre_title: a label above a title, such as "Chapter" or "Book I".
- callout: a short statement of the author that the layout sets apart from the paragraphs, such as a law, a maxim, an axiom, a rule or a key idea. It is often centered, in capitals or in a box. The text before it often announces it. It is not a title: the text after it does not develop it as a new part.
- quote: words of another person, or an epigraph, set apart from the text of the author.
- attribution: the author or the source of the quote just before it.
- list_item: one item of a list, such as a block that starts with a bullet, a dash or a number, among similar blocks.
- page_number: the number of a page of the paper book, alone in its block.

A margin alone does not make a quote. Choose normal when you are not sure.

Return JSON only, with the id of every block: {"roles": {"1": "normal", "2": "callout"}}.`;

// Cuts the blocks of each chapter into batches. The ids start at 1 in each batch, so a change
// in one chapter does not change the cached answers of the others.
export function planBatches(chapters) {
    return chapters.flatMap(({ title, blocks }) =>
        Array.from({ length: Math.ceil(blocks.length / BATCH_SIZE) }, (_, index) => {
            const start = index * BATCH_SIZE;
            const items = blocks.slice(start, start + BATCH_SIZE);

            return {
                blocks: new Map(
                    items.flatMap((block, position) => (block.element ? [[String(position + 1), block]] : [])),
                ),
                request: {
                    chapter: title,
                    previous: blocks.slice(Math.max(0, start - PREVIOUS_TEXTS), start).map(({ text }) => text),
                    blocks: items.map(({ element, text, style, className }, position) =>
                        element
                            ? {
                                  id: String(position + 1),
                                  text,
                                  ...(style ? { style } : {}),
                                  ...(className ? { class: className } : {}),
                              }
                            : { heading: text },
                    ),
                },
            };
        }).filter(({ blocks: labelled }) => labelled.size > 0),
    );
}

const validRoles = (answer, ids) =>
    Object.fromEntries(ids.filter((id) => ROLES.has(answer?.roles?.[id])).map((id) => [id, answer.roles[id]]));

// Asks once, then asks once more for the blocks that have no usable role.
async function askRoles({ blocks, request }, { title, llm }) {
    const ids = [...blocks.keys()];
    const ask = (extra) =>
        llm.askJson({
            system: SYSTEM_PROMPT,
            user: { book_title: title, ...request, ...extra },
            maxTokens: MAX_TOKENS,
        });
    const first = await ask({});
    const roles = validRoles(first.data, ids);
    const missing = ids.filter((id) => !roles[id]);

    if (missing.length === 0) return { roles, missing, cost: first.cost };

    llm.checkBudget();

    const second = await ask({ answer_only_for_ids: missing });
    const completed = { ...roles, ...validRoles(second.data, missing) };

    return {
        roles: completed,
        missing: ids.filter((id) => !completed[id]),
        cost: first.cost + second.cost,
    };
}

// Returns a Map: block -> role. chapters is a list of { title, blocks }. Without a model, or
// when an answer is not usable, the blocks are not in the Map, and the rules on the style
// decide for them.
export async function findRoles(chapters, { title, llm, cache, onProgress, checkpoint = async () => {}, report }) {
    const batches = planBatches(chapters);
    const total = batches.reduce((sum, { blocks }) => sum + blocks.size, 0);
    const answers = new Map();
    const waiting = [...batches.entries()];
    let failure = null;
    let done = 0;

    if (!llm) return new Map();

    const readBatch = async ([index, batch]) => {
        const key = `roles/${String(index + 1).padStart(4, "0")}`;
        const signature = JSON.stringify(batch.request);
        const cached = await cache.get(key);

        if (
            cached?.signature === signature &&
            cached.prompt_version === ROLES_PROMPT_VERSION &&
            cached.model === llm.model
        ) {
            return cached;
        }

        await checkpoint();
        llm.checkBudget();

        const { roles, missing, cost } = await askRoles(batch, { title, llm });
        const result = {
            prompt_version: ROLES_PROMPT_VERSION,
            model: llm.model,
            signature,
            roles,
            cost_usd: cost,
        };

        if (missing.length > 0) {
            report.role_errors.push(`${batch.request.chapter}: no usable role for ${missing.length} blocks`);

            return { ...result, roles: {} };
        }

        await cache.set(key, result);

        return result;
    };

    const work = async () => {
        while (waiting.length > 0 && !failure) {
            const entry = waiting.shift();

            try {
                const result = await readBatch(entry);

                answers.set(entry[0], result);
                report.cost_usd += result.cost_usd;
                done += entry[1].blocks.size;
                onProgress({ stage: "roles", done, total });
            } catch (error) {
                failure ??= error;
            }
        }
    };

    await Promise.all(Array.from({ length: WORKERS }, work));

    if (failure) throw failure;

    return new Map(
        batches.flatMap(({ blocks }, index) =>
            Object.entries(answers.get(index).roles).map(([id, role]) => [blocks.get(id), role]),
        ),
    );
}
