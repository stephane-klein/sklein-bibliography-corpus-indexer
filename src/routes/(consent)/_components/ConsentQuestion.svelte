<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatDate } from "#lib/shared/format-date.js";

    let { consent, submitted = undefined, mode = "consent" } = $props();

    const isWelcome = $derived(mode === "welcome");

    function selected(consent, value) {
        if (typeof submitted === "string") {
            return submitted === value;
        }

        return consent.source === "answer" && consent.value === value;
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

<fieldset class="mb-8 border border-gray-300 rounded-sm px-4 py-3">
    <legend class="px-1 text-base font-bold">{consent.title}</legend>

    <p class="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500">
        {consent.required ? m.consent_required() : m.consent_optional()}{#if !isWelcome}
            · {stateText(consent)}
        {/if}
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

    {#if isWelcome && consent.required}
        <p class="mb-3 text-sm text-amber-700">{m.consent_welcome_required()}</p>
    {:else if isWelcome}
        <p class="mb-3 text-sm text-gray-500">{m.consent_welcome_optional()}</p>
    {/if}

    {#if !isWelcome && (consent.state === "pending" || consent.state === "optional")}
        <p class="mb-3 text-sm text-gray-700">
            {m.consent_default_applied({ value: defaultValue(consent) })}
        </p>
    {/if}

    {#if !isWelcome && graceText(consent)}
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
                    required={consent.state === "mandatory" || (isWelcome && consent.required)}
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
                        required={consent.state === "mandatory" || (isWelcome && consent.required)}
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
