<script>
    import { m } from "#lib/paraglide/messages.js";

    let { data, form } = $props();

    function scopeDescription(scope) {
        return scope === "offline_access" ? m.oauth_scope_offline_access() : m.oauth_scope_mcp_read();
    }

    function confirmRevoke(event) {
        if (!confirm(m.connections_revoke_confirm())) {
            event.preventDefault();
        }
    }
</script>

<svelte:head>
    <title>{m.connections_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page-medium">
    <h1 class="text-xl font-bold mb-4 tracking-tight">{m.connections_title()}</h1>
    <p class="mb-7 max-w-2xl text-sm text-gray-600">{m.connections_intro()}</p>

    {#if form?.revoked}
        <p class="mb-4 text-sm text-green-700">{m.connections_revoked()}</p>
    {/if}

    {#if form?.errorKey}
        <p class="mb-4 text-sm text-red-600">
            {form.errorKey === "grant_not_found" ? m.connections_error_not_found() : m.connections_error()}
        </p>
    {/if}

    {#if data.grants.length === 0}
        <p class="text-sm text-gray-500">{m.connections_empty()}</p>
    {:else}
        <ul class="max-w-3xl border-t border-gray-300">
            {#each data.grants as grant (grant.id)}
                <li class="border-b border-gray-300 py-5">
                    <div class="flex flex-wrap items-start justify-between gap-4">
                        <div class="min-w-0">
                            <h2 class="text-base font-semibold">{grant.client_name}</h2>
                            <p class="mt-0.5 break-all text-xs text-gray-500">{grant.client_id}</p>

                            <p class="mt-3 text-sm font-semibold">{m.connections_scopes()}</p>
                            <ul class="list-disc pl-5 text-sm">
                                {#each grant.scopes as scope (scope)}
                                    <li>{scopeDescription(scope)}</li>
                                {/each}
                            </ul>

                            <p class="mt-3 text-xs text-gray-500">
                                {m.connections_created({ date: grant.created_label })}
                                ·
                                {grant.last_used_label
                                    ? m.connections_last_used({ date: grant.last_used_label })
                                    : m.connections_never_used()}
                            </p>
                        </div>

                        <form
                            method="POST"
                            action="?/revoke"
                            onsubmit={confirmRevoke}
                        >
                            <input
                                type="hidden"
                                name="id"
                                value={grant.id}
                            />
                            <button
                                type="submit"
                                class="cursor-pointer rounded-sm border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50"
                            >
                                {m.connections_revoke()}
                            </button>
                        </form>
                    </div>
                </li>
            {/each}
        </ul>
    {/if}
</main>
