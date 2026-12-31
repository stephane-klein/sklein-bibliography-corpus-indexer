// Asks the model for the role of the blocks that the style sheet does not explain.

export const ROLES_PROMPT_VERSION = "epub-roles-v1";
const BATCH_SIZE = 40;
const MAX_TOKENS = 4000;
const ROLES = new Set([
    "quote",
    "attribution",
    "pre_title",
    "heading_1",
    "heading_2",
    "heading_3",
    "heading_4",
    "normal",
]);

const SYSTEM_PROMPT = `You classify blocks of an EPUB book to recover its structure. The blocks come from an analysis of the HTML and of the style sheet. Their role is not clear.

Give one role to every block:
- quote: a quotation or an epigraph, set apart from the text of the author.
- attribution: the author or the source of a quotation.
- pre_title: a label above a title, such as "Chapter" or "Book I".
- heading_1, heading_2, heading_3, heading_4: a heading. heading_1 is the most important.
- normal: any other block, such as a paragraph, a dedication or a copyright line.

Use the text, the text around it, the class names and the style. Choose normal when you are not sure.

Return JSON only, with the id of each block: {"roles": {"c1": "normal"}}.`;

function checkRoles(roles, batch) {
    for (const { id } of batch) {
        if (!ROLES.has(roles?.[id])) throw new Error(`invalid role for block ${id}: ${roles?.[id]}`);
    }

    return Object.fromEntries(batch.map(({ id }) => [id, roles[id]]));
}

// Returns a Map: block id -> role. Without a model, or when an answer is not usable, the
// blocks stay normal paragraphs.
export async function findRoles(candidates, { title, llm, cache, onProgress, report }) {
    const roles = new Map();

    report.unclear_blocks = candidates.length;

    if (!llm) return roles;

    for (let start = 0; start < candidates.length; start += BATCH_SIZE) {
        const batch = candidates.slice(start, start + BATCH_SIZE);
        const key = `roles/${String(start / BATCH_SIZE + 1).padStart(4, "0")}`;
        const signature = JSON.stringify(batch);
        let result = await cache.get(key);

        if (
            result?.signature !== signature ||
            result.prompt_version !== ROLES_PROMPT_VERSION ||
            result.model !== llm.model
        ) {
            llm.checkBudget();

            const answer = await llm.askJson({
                system: SYSTEM_PROMPT,
                user: { book_title: title, blocks: batch },
                maxTokens: MAX_TOKENS,
            });

            report.cost_usd += answer.cost;

            try {
                result = {
                    prompt_version: ROLES_PROMPT_VERSION,
                    model: llm.model,
                    signature,
                    roles: checkRoles(answer.data?.roles, batch),
                    cost_usd: answer.cost,
                };
            } catch (error) {
                report.role_errors.push(error.message);
                continue;
            }

            await cache.set(key, result);
        } else {
            report.cost_usd += result.cost_usd;
        }

        for (const [id, role] of Object.entries(result.roles)) roles.set(id, role);
        onProgress({ stage: "roles", message: `${roles.size}/${candidates.length} unclear blocks` });
    }

    return roles;
}
