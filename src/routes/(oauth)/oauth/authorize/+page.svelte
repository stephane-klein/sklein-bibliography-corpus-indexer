<script>
    import { m } from "#lib/paraglide/messages.js";

    let { data, form } = $props();

    function scopeDescription(scope) {
        return scope === "offline_access" ? m.oauth_scope_offline_access() : m.oauth_scope_mcp_read();
    }
</script>

<svelte:head>
    <title>{m.oauth_authorize_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page-narrow">
    <h1 class="text-xl font-bold mb-4 tracking-tight">{m.oauth_authorize_title()}</h1>

    {#if form?.errorKey}
        <p class="mb-4 max-w-2xl border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
            {m.oauth_authorize_error()}
        </p>
    {/if}

    <p class="mb-5 max-w-2xl text-sm">
        {m.oauth_authorize_intro({ client: data.clientName })}
    </p>

    <dl class="mb-5 grid max-w-2xl grid-cols-[11rem_1fr] gap-x-3 gap-y-2 text-sm">
        <dt class="font-semibold">{m.oauth_authorize_client_label()}</dt>
        <dd>{data.clientName}</dd>

        <dt class="font-semibold">{m.oauth_authorize_redirect_label()}</dt>
        <dd>
            <span class="font-mono">{data.redirectHost}</span>
            <div class="mt-1 break-all text-xs text-gray-500">{data.redirectUri}</div>
        </dd>

        <dt class="font-semibold">{m.oauth_authorize_account_label()}</dt>
        <dd>{data.accountEmail}</dd>

        <dt class="font-semibold">{m.oauth_authorize_scopes_label()}</dt>
        <dd>
            <ul class="list-disc pl-5">
                {#each data.scopes as scope (scope)}
                    <li>{scopeDescription(scope)}</li>
                {/each}
            </ul>
        </dd>
    </dl>

    <p class="mb-5 max-w-2xl text-sm text-gray-500">{m.oauth_authorize_revoke_hint()}</p>

    <form
        method="POST"
        class="max-w-2xl"
    >
        {#each Object.entries(data.hidden) as [name, value] (name)}
            <input
                type="hidden"
                {name}
                {value}
            />
        {/each}

        <div class="flex flex-wrap items-center gap-3">
            <button
                type="submit"
                name="decision"
                value="allow"
                class="cursor-pointer rounded-sm border border-blue-600 bg-blue-600 px-4 py-1.5 text-sm font-semibold text-white hover:border-blue-700 hover:bg-blue-700"
            >
                {m.oauth_authorize_allow()}
            </button>
            <button
                type="submit"
                name="decision"
                value="deny"
                class="cursor-pointer rounded-sm border border-gray-300 bg-white px-4 py-1.5 text-sm font-semibold text-gray-700 hover:bg-gray-50"
            >
                {m.oauth_authorize_deny()}
            </button>
        </div>
    </form>
</main>
