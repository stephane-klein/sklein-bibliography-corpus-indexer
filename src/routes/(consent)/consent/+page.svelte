<script>
    import { m } from "#lib/paraglide/messages.js";
    import ConsentQuestion from "../_components/ConsentQuestion.svelte";

    let { data, form } = $props();

    const mandatoryCount = $derived(data.consents.filter((consent) => consent.state === "mandatory").length);

    function titleFor(consentId) {
        return data.consents.find((consent) => consent.id === consentId)?.title ?? consentId;
    }

    function errorText(reason) {
        if (reason === "required_missing") return m.consent_error_required_missing();
        if (reason === "invalid_option") return m.consent_error_invalid_option();
        return m.consent_error_invalid_answer();
    }
</script>

<svelte:head>
    <title>{m.consent_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-9 pb-24">
    <h1 class="text-xl font-bold mb-4 tracking-tight">{m.consent_title()}</h1>

    {#if mandatoryCount > 0}
        <p class="mb-5 max-w-2xl text-sm font-semibold text-amber-700">{m.consent_gate_notice()}</p>
    {/if}

    {#if data.changed}
        <p class="mb-5 max-w-2xl text-sm text-amber-700">{m.consent_config_changed()}</p>
    {/if}

    {#if form?.errorKey === "invalid_answers"}
        <div class="mb-5 max-w-2xl border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
            <p class="mb-1 font-semibold">{m.consent_invalid_answers()}</p>
            <ul class="list-disc pl-5">
                {#each form.errors as error (error.consentId)}
                    <li>{titleFor(error.consentId)} — {errorText(error.reason)}</li>
                {/each}
            </ul>
        </div>
    {/if}

    {#if data.consents.length === 0}
        <p class="text-sm text-gray-500">{m.consent_empty()}</p>
    {:else}
        <form
            method="POST"
            class="max-w-2xl"
        >
            {#each data.consents as consent (consent.id)}
                <ConsentQuestion
                    {consent}
                    submitted={form?.values?.[consent.id]}
                />
            {/each}

            <input
                type="hidden"
                name="consents_fingerprint"
                value={data.consentsFingerprint}
            />
            <input
                type="hidden"
                name="return_to"
                value={data.returnTo}
            />

            <div class="flex items-center gap-3">
                <button
                    type="submit"
                    class="cursor-pointer rounded-sm border border-blue-600 bg-blue-600 px-4 py-1.5 text-sm font-semibold text-white hover:border-blue-700 hover:bg-blue-700"
                >
                    {m.consent_save()}
                </button>
                <a
                    href="/logout"
                    class="text-sm text-gray-500 hover:text-blue-600 hover:underline"
                >
                    {m.consent_sign_out()}
                </a>
            </div>
        </form>
    {/if}
</main>
