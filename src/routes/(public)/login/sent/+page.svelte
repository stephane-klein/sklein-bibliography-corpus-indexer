<script>
    import { m } from "#lib/paraglide/messages.js";

    let { data, form } = $props();
</script>

<svelte:head>
    <title>{m.magic_sent_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page-narrow">
    <h1 class="text-xl font-bold mb-2 tracking-tight">{m.magic_sent_title()}</h1>

    <p class="text-sm mb-3 max-w-sm">
        {m.login_sent_desc({ email: data.email })}
    </p>

    <p class="text-xs text-gray-500 mb-6 max-w-sm">{m.login_sent_hint()}</p>

    {#if form?.resent}
        <p class="text-sm text-green-700 mb-3.5">{m.login_code_resent()}</p>
    {/if}

    {#if form?.codeError === "throttled"}
        <p class="text-sm text-red-600 mb-3.5">{m.login_code_throttled()}</p>
    {:else if form?.codeError === "unavailable"}
        <p class="text-sm text-red-600 mb-3.5">{m.login_code_unavailable()}</p>
    {:else if form?.codeError}
        <p class="text-sm text-red-600 mb-3.5">{m.login_code_invalid()}</p>
    {/if}

    <form
        method="POST"
        action="?/verify"
        class="max-w-sm"
        novalidate
    >
        <div class="mb-3">
            <label
                for="code"
                class="block text-sm font-semibold mb-1"
            >
                {m.login_code_label()}
            </label>
            <!-- svelte-ignore a11y_autofocus -->
            <input
                type="text"
                id="code"
                name="code"
                inputmode="numeric"
                autocomplete="one-time-code"
                pattern="[0-9]{6}"
                maxlength="6"
                autofocus
                required
                class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
            />
        </div>

        <button
            type="submit"
            class="px-4 py-1.5 bg-blue-600 text-white border border-blue-600 rounded-sm text-sm font-semibold cursor-pointer hover:bg-blue-700 hover:border-blue-700"
        >
            {m.login_code_submit()}
        </button>
    </form>

    <form
        method="POST"
        action="?/resend"
        class="mt-3 max-w-sm"
    >
        <button
            type="submit"
            class="px-4 py-1.5 border border-gray-300 rounded-sm text-sm font-semibold cursor-pointer hover:bg-gray-50"
        >
            {m.login_code_resend()}
        </button>
    </form>

    <p class="mt-5 pt-4 border-t border-gray-300 text-sm text-gray-500">
        <a
            href="/login"
            class="text-blue-600 hover:underline"
        >
            {m.magic_sent_different_email()}
        </a>
        |
        <a
            href="/"
            class="text-blue-600 hover:underline"
        >
            {m.magic_sent_go_home()}
        </a>
    </p>
</main>
