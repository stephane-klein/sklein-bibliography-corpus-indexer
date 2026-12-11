<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatDate } from "#lib/shared/format-date.js";
    import ConsentCard from "./_components/ConsentCard.svelte";

    let { data, form } = $props();

    function consentFor(consentId) {
        return data.consents.find((consent) => consent.id === consentId) ?? null;
    }

    function historyTitle(entry) {
        return consentFor(entry.statementId)?.title ?? entry.statementId;
    }

    function historyAnswer(entry) {
        if (entry.kind === "boolean") {
            return entry.accepted ? m.consent_accept() : m.consent_refuse();
        }

        const consent = consentFor(entry.statementId);

        return consent?.options.find((option) => option.id === entry.optionId)?.label ?? entry.optionId;
    }
</script>

<svelte:head>
    <title>{m.my_consents_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-9 pb-24">
    <h1 class="text-xl font-bold mb-4 tracking-tight">{m.my_consents_title()}</h1>

    {#if form?.saved}
        <p class="mb-3.5 text-sm text-green-700">{m.my_consents_saved()}</p>
    {/if}

    <p class="mb-7 max-w-2xl text-sm text-gray-700">{m.my_consents_intro()}</p>

    <section class="mb-9">
        <h2 class="mb-3 border-b border-gray-300 pb-1.5 text-sm font-bold uppercase tracking-wider text-gray-500">
            {m.my_consents_current()}
        </h2>

        {#if data.consents.length === 0}
            <p class="text-sm text-gray-500">{m.consent_empty()}</p>
        {:else}
            <div class="max-w-3xl space-y-3">
                {#each data.consents as consent (consent.id)}
                    <ConsentCard
                        {consent}
                        fingerprint={data.consentsFingerprint}
                        submitted={form?.consentId === consent.id ? form.answer : null}
                        error={form?.consentId === consent.id && form?.errorKey ? form.errorKey : null}
                    />
                {/each}
            </div>
        {/if}
    </section>

    <section>
        <h2 class="mb-3 border-b border-gray-300 pb-1.5 text-sm font-bold uppercase tracking-wider text-gray-500">
            {m.my_consents_history()}
        </h2>

        {#if data.history.length === 0}
            <p class="text-sm text-gray-500">{m.my_consents_empty()}</p>
        {:else}
            <div class="overflow-x-auto">
                <table class="w-full max-w-3xl border-collapse text-left text-sm">
                    <thead>
                        <tr class="border-b border-gray-300 text-xs uppercase tracking-wider text-gray-500">
                            <th class="py-2 pr-4 font-semibold">{m.my_consents_column_question()}</th>
                            <th class="py-2 pr-4 font-semibold">{m.my_consents_column_answer()}</th>
                            <th class="py-2 pr-4 font-semibold">{m.my_consents_column_version()}</th>
                            <th class="py-2 font-semibold">{m.my_consents_column_date()}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each data.history as entry (entry.statementId + entry.answeredAt)}
                            <tr class="border-b border-gray-200 align-top">
                                <td class="py-2 pr-4">{historyTitle(entry)}</td>
                                <td class="py-2 pr-4">{historyAnswer(entry)}</td>
                                <td class="py-2 pr-4">{entry.statementVersion}</td>
                                <td class="py-2 whitespace-nowrap">
                                    {formatDate(entry.answeredAt, getLocale())}
                                </td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>
        {/if}
    </section>
</main>
