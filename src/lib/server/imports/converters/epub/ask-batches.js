// Sends groups of blocks to the model, several at a time, and keeps each answer in the cache.

const WORKERS = 5;

// Returns one answer for each batch, in the same order. A batch has a request. ask(batch)
// returns { answer, cost, error }. An answer with an error is not kept in the cache.
// onAnswer(batch) runs after each answer.
export async function askBatches(
    batches,
    { directory, promptVersion, ask, llm, cache, checkpoint = async () => {}, onAnswer = () => {}, report },
) {
    const results = new Map();
    const waiting = [...batches.entries()];
    let failure = null;

    const readBatch = async ([index, batch]) => {
        const key = `${directory}/${String(index + 1).padStart(4, "0")}`;
        const signature = JSON.stringify(batch.request);
        const cached = await cache.get(key);

        if (cached?.signature === signature && cached.prompt_version === promptVersion && cached.model === llm.model) {
            return cached;
        }

        await checkpoint();
        llm.checkBudget();

        const { answer, cost, error } = await ask(batch);
        const result = { prompt_version: promptVersion, model: llm.model, signature, ...answer, cost_usd: cost };

        if (error) report.role_errors.push(error);
        else await cache.set(key, result);

        return result;
    };

    const work = async () => {
        while (waiting.length > 0 && !failure) {
            const entry = waiting.shift();

            try {
                const result = await readBatch(entry);

                results.set(entry[0], result);
                report.cost_usd += result.cost_usd;
                onAnswer(entry[1]);
            } catch (error) {
                failure ??= error;
            }
        }
    };

    await Promise.all(Array.from({ length: WORKERS }, work));

    if (failure) throw failure;

    return batches.map((_, index) => results.get(index));
}
