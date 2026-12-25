<script>
    import { enhance } from "$app/forms";
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatDate } from "#lib/shared/format-date.js";

    let { consent, fingerprint, submitted = null, error = null } = $props();

    const open = $derived(consent.state === "pending" || error !== null);

    function stateText(state) {
        switch (state) {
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

    function badgeClass(state) {
        switch (state) {
            case "answered":
                return "bg-green-100 text-green-800";
            case "refused":
                return "bg-red-100 text-red-800";
            case "pending":
            case "mandatory":
                return "bg-amber-100 text-amber-800";
            default:
                return "bg-gray-100 text-gray-700";
        }
    }

    function currentValue() {
        if (consent.source === "answer") {
            if (consent.kind === "boolean") {
                return consent.value === "accepted" ? m.consent_accept() : m.consent_refuse();
            }

            return consent.options.find((option) => option.id === consent.value)?.label ?? consent.value;
        }

        return m.my_consents_not_answered();
    }

    function graceText() {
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

    function isDefault(value) {
        return consent.source === "default" && consent.default === value;
    }

    function isSelected(value) {
        if (submitted !== null) {
            return submitted === value;
        }

        return consent.source === "answer" && consent.value === value;
    }

    function errorText(reason) {
        if (reason === "required_missing") return m.consent_error_required_missing();
        if (reason === "invalid_option") return m.consent_error_invalid_option();
        if (reason === "invalid_answer") return m.consent_error_invalid_answer();
        if (reason === "config_changed") return m.my_consents_config_changed();
        return m.consent_invalid_answers();
    }
</script>

<details
    class="rounded-sm border border-gray-300"
    {open}
>
    <summary class="flex cursor-pointer list-none items-start justify-between gap-3 px-3 py-2">
        <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
                <span class="text-sm font-semibold">{consent.title}</span>
                <span class="rounded-full px-2 py-0.5 text-[11px] font-semibold {badgeClass(consent.state)}">
                    {stateText(consent.state)}
                </span>
            </div>
            <p class="mt-1 text-sm text-gray-700">{currentValue()}</p>
            {#if graceText()}
                <p class="mt-1 text-xs text-amber-700">{graceText()}</p>
            {/if}
        </div>
        <span
            class="chevron mt-0.5 shrink-0 text-xs text-gray-500"
            aria-hidden="true"
        ></span>
    </summary>

    <div class="border-t border-gray-200 px-3 py-3">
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

        <form
            method="POST"
            action="?/validate"
            {@attach enhance()}
            class="mt-3"
        >
            <input
                type="hidden"
                name="consent_id"
                value={consent.id}
            />
            <input
                type="hidden"
                name="consents_fingerprint"
                value={fingerprint ?? ""}
            />

            <div class="space-y-2">
                {#if consent.kind === "boolean"}
                    <label class="flex cursor-pointer items-start gap-2 text-sm">
                        <input
                            type="radio"
                            name="answer"
                            value="accepted"
                            checked={isSelected("accepted")}
                            required
                            class="mt-1"
                        />
                        <span>
                            {m.consent_accept()}
                            {#if isDefault("accepted")}
                                <span class="text-xs text-gray-500">{m.my_consents_default_option()}</span>
                            {/if}
                        </span>
                    </label>
                    <label class="flex cursor-pointer items-start gap-2 text-sm">
                        <input
                            type="radio"
                            name="answer"
                            value="refused"
                            checked={isSelected("refused")}
                            class="mt-1"
                        />
                        <span>
                            {m.consent_refuse()}
                            {#if isDefault("refused")}
                                <span class="text-xs text-gray-500">{m.my_consents_default_option()}</span>
                            {/if}
                        </span>
                    </label>
                {:else}
                    {#each consent.options as option (option.id)}
                        <label class="flex cursor-pointer items-start gap-2 text-sm">
                            <input
                                type="radio"
                                name="answer"
                                value={option.id}
                                checked={isSelected(option.id)}
                                required
                                class="mt-1"
                            />
                            <span>
                                {option.label}
                                {#if isDefault(option.id)}
                                    <span class="text-xs text-gray-500">{m.my_consents_default_option()}</span>
                                {/if}
                            </span>
                        </label>
                    {/each}
                {/if}
            </div>

            {#if consent.kind === "boolean" && consent.refusalBlocks}
                <p class="mt-3 text-xs text-gray-500">{m.consent_refusal_consequence()}</p>
            {/if}

            {#if error}
                <p class="mt-3 text-sm text-red-600">{errorText(error)}</p>
            {/if}

            <button
                type="submit"
                class="mt-3 cursor-pointer rounded-sm border border-blue-600 bg-blue-600 px-4 py-1.5 text-sm font-semibold text-white hover:border-blue-700 hover:bg-blue-700"
            >
                {m.my_consents_validate()}
            </button>
        </form>
    </div>
</details>

<style>
    summary::-webkit-details-marker {
        display: none;
    }

    .chevron::before {
        content: "▸";
    }

    details[open] .chevron::before {
        content: "▾";
    }
</style>
