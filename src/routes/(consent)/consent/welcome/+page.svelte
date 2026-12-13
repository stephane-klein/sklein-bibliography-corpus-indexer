<script>
    import { m } from "#lib/paraglide/messages.js";
    import ConsentQuestion from "../../_components/ConsentQuestion.svelte";

    let { data, form } = $props();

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
    <title>{m.consent_welcome_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-9 pb-24">
    <h1 class="text-xl font-bold mb-4 tracking-tight">{m.consent_welcome_title()}</h1>

    <p class="mb-2 max-w-2xl text-sm text-gray-700">{m.consent_welcome_created()}</p>
    <p class="mb-3 max-w-2xl text-sm text-gray-700">{m.consent_welcome_intro()}</p>
    <p class="mb-7 max-w-2xl text-sm text-gray-500">{m.consent_welcome_change()}</p>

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

    <form
        method="POST"
        class="max-w-2xl"
    >
        {#each data.consents as consent (consent.id)}
            <ConsentQuestion
                {consent}
                submitted={form?.values?.[consent.id]}
                mode="welcome"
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
                {m.consent_welcome_submit()}
            </button>
            <a
                href="/logout"
                class="text-sm text-gray-500 hover:text-blue-600 hover:underline"
            >
                {m.consent_sign_out()}
            </a>
        </div>

        <p class="mt-3 text-sm text-gray-500">{m.consent_welcome_later()}</p>
    </form>
</main>
