<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatDate } from "#lib/shared/format-date.js";

    let { data, form } = $props();

    const mandatoryCount = $derived(data.consents.filter((consent) => consent.state === "mandatory").length);

    function selected(consent, value) {
        const submitted = form?.values?.[consent.id];

        if (typeof submitted === "string") {
            return submitted === value;
        }

        return consent.source === "answer" && consent.value === value;
    }

    function titleFor(consentId) {
        return data.consents.find((consent) => consent.id === consentId)?.title ?? consentId;
    }

    function errorText(reason) {
        if (reason === "required_missing") return m.consent_error_required_missing();
        if (reason === "invalid_option") return m.consent_error_invalid_option();
        return m.consent_error_invalid_answer();
    }

    function stateText(consent) {
        switch (consent.state) {
            case "answered":
                return m.consent_state_answered();
            case "refused":
                return m.consent_state_refused();
            case "pending":
                return m.consent_state_pending();
            case "mandatory":
                return m.consent_state_mandatory();
            default:
                return m.consent_state_optional();
        }
    }

    function graceText(consent) {
        if (consent.state !== "pending") {
            return null;
        }

        if (consent.grace?.kind === "days" && consent.pendingUntil) {
            return m.consent_pending_until({ date: formatDate(consent.pendingUntil, getLocale()) });
        }

        if (consent.grace?.kind === "connections") {
            return m.consent_pending_connections({ remaining: consent.remainingConnections });
        }

        return null;
    }

    function defaultValue(consent) {
        if (consent.defaultLabel === "accepted") return m.consent_accept();
        if (consent.defaultLabel === "refused") return m.consent_refuse();
        return consent.defaultLabel ?? m.consent_none();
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
                <fieldset class="mb-8 border border-gray-300 rounded-sm px-4 py-3">
                    <legend class="px-1 text-base font-bold">{consent.title}</legend>

                    <p class="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500">
                        {consent.required ? m.consent_required() : m.consent_optional()} · {stateText(consent)}
                    </p>

                    {#if consent.description}
                        <p class="mb-2 text-sm text-gray-700">{consent.description}</p>
                    {/if}

                    {#if consent.document}
                        <p class="mb-3 text-sm">
                            <a
                                href={consent.document.url}
                                target={consent.document.url.startsWith("http") ? "_blank" : undefined}
                                rel="noopener noreferrer"
                                class="text-blue-600 hover:underline"
                            >
                                {consent.document.label}
                            </a>
                        </p>
                    {/if}

                    {#if consent.state === "pending" || consent.state === "optional"}
                        <p class="mb-3 text-sm text-gray-700">
                            {m.consent_default_applied({ value: defaultValue(consent) })}
                        </p>
                    {/if}

                    {#if graceText(consent)}
                        <p class="mb-3 text-sm text-amber-700">{graceText(consent)}</p>
                    {/if}

                    <div class="space-y-2">
                        {#if consent.kind === "boolean"}
                            <label class="flex cursor-pointer items-start gap-2 text-sm">
                                <input
                                    type="radio"
                                    name={`consent.${consent.id}`}
                                    value="accepted"
                                    checked={selected(consent, "accepted")}
                                    required={consent.state === "mandatory"}
                                    class="mt-1"
                                />
                                <span>{m.consent_accept()}</span>
                            </label>
                            <label class="flex cursor-pointer items-start gap-2 text-sm">
                                <input
                                    type="radio"
                                    name={`consent.${consent.id}`}
                                    value="refused"
                                    checked={selected(consent, "refused")}
                                    class="mt-1"
                                />
                                <span>{m.consent_refuse()}</span>
                            </label>
                        {:else}
                            {#each consent.options as option (option.id)}
                                <label class="flex cursor-pointer items-start gap-2 text-sm">
                                    <input
                                        type="radio"
                                        name={`consent.${consent.id}`}
                                        value={option.id}
                                        checked={selected(consent, option.id)}
                                        required={consent.state === "mandatory"}
                                        class="mt-1"
                                    />
                                    <span>{option.label}</span>
                                </label>
                            {/each}
                        {/if}
                    </div>

                    {#if consent.kind === "boolean" && consent.refusalBlocks}
                        <p class="mt-3 text-xs text-gray-500">{m.consent_refusal_consequence()}</p>
                    {/if}
                </fieldset>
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
