<script>
    import { m } from "#lib/paraglide/messages.js";
    import { getLocale, locales } from "#lib/paraglide/runtime.js";
    import { localeLabels } from "#lib/shared/locale-labels.js";

    let { data, form } = $props();
    let preferredLocale = $state(form?.locale ?? getLocale());

    function statusMessage(status) {
        if (status === "expired") return m.invitation_accept_expired();
        if (status === "accepted") return m.invitation_accept_accepted();
        if (status === "revoked") return m.invitation_accept_revoked();
        if (status === "rejected") return m.invitation_accept_rejected();
        if (status === "awaiting_moderation") return m.invitation_accept_awaiting();
        return m.invitation_accept_invalid_message();
    }

    function errorMessage(key) {
        switch (key) {
            case "invalid_token":
                return m.invitation_accept_error_invalid_token();
            case "expired":
                return m.invitation_accept_expired();
            case "accepted":
                return m.invitation_accept_error_accepted();
            case "revoked":
                return m.invitation_accept_revoked();
            case "rejected":
                return m.invitation_accept_rejected();
            case "awaiting_moderation":
                return m.invitation_accept_awaiting();
            case "email_mismatch":
                return m.invitation_accept_error_email_mismatch();
            case "email_taken":
                return m.invitation_accept_error_email_taken();
            case "email_required":
                return m.invitation_accept_error_email_required();
            case "invalid_email":
                return m.invitation_accept_error_invalid_email();
            case "display_name_required":
                return m.invitation_accept_error_display_name_required();
            case "password_too_short":
                return m.invitation_accept_error_password_too_short();
            case "password_mismatch":
                return m.invitation_accept_error_password_mismatch();
            default:
                return m.invitation_accept_error_generic();
        }
    }
</script>

<svelte:head>
    <meta
        name="referrer"
        content="strict-origin"
    />
    <meta
        name="robots"
        content="noindex"
    />
    <title>{m.invitation_accept_page_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page-narrow">
    {#if !data.invitation.found}
        <h1 class="text-xl font-bold mb-6 tracking-tight">{m.invitation_accept_invalid_title()}</h1>
        <p class="text-sm text-gray-700 mb-4 max-w-sm">{m.invitation_accept_invalid_message()}</p>
        <a
            href="/"
            class="px-4 py-1.5 bg-blue-600 text-white border border-blue-600 rounded-sm text-sm font-semibold no-underline inline-block hover:bg-blue-700"
        >
            {m.invitation_accept_back_home()}
        </a>
    {:else if data.invitation.status !== "pending"}
        <h1 class="text-xl font-bold mb-6 tracking-tight">{m.invitation_accept_invalid_title()}</h1>
        <p class="text-sm text-gray-700 mb-4 max-w-sm">{statusMessage(data.invitation.status)}</p>
        {#if data.invitation.status === "rejected" && data.invitation.moderation_note}
            <p class="text-sm text-gray-700 mb-4 max-w-sm">
                {m.invitation_accept_rejection_note({ note: data.invitation.moderation_note })}
            </p>
        {/if}
        {#if data.invitation.status === "accepted"}
            <a
                href="/login"
                class="px-4 py-1.5 bg-blue-600 text-white border border-blue-600 rounded-sm text-sm font-semibold no-underline inline-block hover:bg-blue-700"
            >
                {m.invitation_accept_sign_in()}
            </a>
        {:else}
            <a
                href="/"
                class="px-4 py-1.5 bg-blue-600 text-white border border-blue-600 rounded-sm text-sm font-semibold no-underline inline-block hover:bg-blue-700"
            >
                {m.invitation_accept_back_home()}
            </a>
        {/if}
    {:else}
        <h1 class="text-xl font-bold mb-2 tracking-tight">{m.invitation_accept_title()}</h1>
        <p class="text-sm text-gray-600 mb-6 max-w-sm">
            {m.invitation_accept_invited_by({ name: data.invitation.inviter_display_name })}
        </p>

        {#if form?.errorKey}
            <p class="text-sm text-red-600 mb-3.5">{errorMessage(form.errorKey)}</p>
        {/if}

        <form
            method="POST"
            class="max-w-sm"
            novalidate
        >
            <div class="mb-3">
                <label
                    for="email"
                    class="block text-sm font-semibold mb-1"
                >
                    {m.invitation_accept_email_label()}
                </label>
                {#if data.invitation.email}
                    <input
                        type="email"
                        id="email"
                        name="email"
                        value={data.invitation.email}
                        readonly
                        class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-500 bg-gray-50"
                    />
                    <p class="text-xs text-gray-500 mt-1">{m.invitation_accept_email_locked_hint()}</p>
                {:else}
                    <!-- svelte-ignore a11y_autofocus -->
                    <input
                        type="email"
                        id="email"
                        name="email"
                        autocomplete="email"
                        autofocus
                        required
                        class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
                    />
                {/if}
            </div>

            <div class="mb-3">
                <label
                    for="display-name"
                    class="block text-sm font-semibold mb-1"
                >
                    {m.invitation_accept_display_name_label()}
                </label>
                <input
                    type="text"
                    id="display-name"
                    name="display-name"
                    value="{data.invitation.firstname} {data.invitation.lastname}"
                    autocomplete="name"
                    required
                    class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
                />
            </div>

            <div class="mb-3">
                <label
                    for="locale"
                    class="block text-sm font-semibold mb-1"
                >
                    {m.invitation_accept_locale_label()}
                </label>
                <select
                    id="locale"
                    name="locale"
                    bind:value={preferredLocale}
                    class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
                >
                    {#each locales as locale (locale)}
                        <option value={locale}>{localeLabels[locale]}</option>
                    {/each}
                </select>
                <p class="text-xs text-gray-500 mt-1">{m.invitation_accept_locale_hint()}</p>
            </div>

            <div class="mb-3">
                <label
                    for="password"
                    class="block text-sm font-semibold mb-1"
                >
                    {m.invitation_accept_password_label()}
                    <span class="font-normal text-gray-500">{m.invitation_accept_password_optional()}</span>
                </label>
                <input
                    type="password"
                    id="password"
                    name="password"
                    autocomplete="new-password"
                    class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
                />
                <p class="text-xs text-gray-500 mt-1">{m.invitation_accept_password_hint()}</p>
            </div>

            <div class="mb-3">
                <label
                    for="confirm"
                    class="block text-sm font-semibold mb-1"
                >
                    {m.invitation_accept_confirm_label()}
                </label>
                <input
                    type="password"
                    id="confirm"
                    name="confirm"
                    autocomplete="new-password"
                    class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
                />
            </div>

            <div class="mt-4">
                <button
                    type="submit"
                    class="px-4 py-1.5 bg-blue-600 text-white border border-blue-600 rounded-sm text-sm font-semibold cursor-pointer hover:bg-blue-700 hover:border-blue-700"
                >
                    {m.invitation_accept_submit()}
                </button>
            </div>
        </form>

        <p class="mt-5 pt-4 border-t border-gray-300 text-sm text-gray-500">
            {m.invitation_accept_already_account()}
            <a
                href="/login"
                class="text-blue-600 hover:underline"
            >
                {m.sign_in()}
            </a>
        </p>
    {/if}
</main>
