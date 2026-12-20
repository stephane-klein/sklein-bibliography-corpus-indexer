<script>
    import { m } from "#lib/paraglide/messages.js";
    import CollectionStateBadge from "#lib/client/CollectionStateBadge.svelte";

    import CopyButton from "./_components/CopyButton.svelte";

    let { data, form } = $props();

    let activeClient = $state("claude-desktop");

    const steps = $derived([
        { key: "token", label: m.welcome_page_step_token() },
        { key: "configure", label: m.welcome_page_step_configure() },
        { key: "test", label: m.welcome_page_step_test() },
        { key: "confirm", label: m.welcome_page_step_confirm() },
    ]);

    const clients = $derived([
        { key: "claude-desktop", label: m.welcome_page_client_claude_desktop() },
        { key: "chatgpt", label: m.welcome_page_client_chatgpt() },
        { key: "claude-code", label: m.welcome_page_client_claude_code() },
        { key: "other", label: m.welcome_page_client_other() },
    ]);

    const hasToken = $derived(data.mcp.active_token_count > 0);
    const hasOAuthGrant = $derived(data.mcp.active_oauth_grant_count > 0);
    const hasCredential = $derived(hasToken || hasOAuthGrant);
    const confirmed = $derived(data.mcp.success_count > 0);

    const snippetToken = $derived(form?.raw ?? "YOUR_MCP_TOKEN");
    const usesRawToken = $derived(snippetToken !== "YOUR_MCP_TOKEN");
    const claudeCommand = $derived(
        `claude mcp add --transport http bibliography-corpus ${data.endpoint} --header "Authorization: Bearer ${snippetToken}"`,
    );
    const authorizationHeader = $derived(`Authorization: Bearer ${snippetToken}`);
    const jsonConfig = $derived(
        JSON.stringify(
            {
                mcpServers: {
                    "bibliography-corpus": {
                        type: "http",
                        url: data.endpoint,
                        headers: {
                            Authorization: `Bearer ${snippetToken}`,
                        },
                    },
                },
            },
            null,
            2,
        ),
    );

    function errorMessage(key) {
        if (key === "name_required") return m.welcome_page_error_name_required();
        if (key === "name_taken") return m.welcome_page_error_name_taken();
        if (key === "expiration_invalid") return m.welcome_page_error_expiration();
        return key;
    }
</script>

<svelte:head>
    <title>{m.welcome_page_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-16">
    <div class="max-w-6xl mx-auto">
        <header class="mb-7">
            <h1 class="text-2xl font-bold tracking-tight m-0 mb-1.5">
                {m.welcome_page_greeting({ name: data.userName })}
            </h1>
            {#if !confirmed}
                <p class="text-sm text-gray-500 m-0 max-w-2xl">{m.welcome_page_subtitle()}</p>
            {/if}
        </header>

        <section aria-labelledby="welcome-latest-collections">
            <div class="flex items-baseline justify-between gap-4 border-b border-gray-300 pb-1.5 mb-3">
                <h2
                    id="welcome-latest-collections"
                    class="text-sm font-bold uppercase tracking-wider text-gray-500 m-0"
                >
                    {m.welcome_page_latest_collections()}
                </h2>
                <a
                    href="/collections/"
                    class="text-sm text-blue-600 no-underline hover:underline"
                >
                    {m.welcome_page_all_collections()} →
                </a>
            </div>

            {#if data.collections.length === 0}
                <p class="text-sm text-gray-500 m-0">{m.collections_index_empty()}</p>
            {:else}
                <ul class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 list-none p-0 m-0">
                    {#each data.collections as collection (collection.nanoid)}
                        <li>
                            <a
                                href={`/collections/${collection.nanoid}/${collection.slug}/`}
                                class="flex h-full flex-col border border-gray-300 bg-white rounded-sm p-3.5 no-underline hover:border-blue-600"
                            >
                                <div class="flex flex-wrap items-center gap-2">
                                    <h3 class="text-sm font-semibold text-gray-900 leading-snug m-0">
                                        {collection.title}
                                    </h3>
                                    <CollectionStateBadge
                                        draft={collection.draft}
                                        visibility={collection.visibility}
                                    />
                                </div>
                                <p class="text-xs text-gray-500 mt-1 mb-0">
                                    {m.collections_index_owner({ name: collection.owner_display_name })}
                                </p>
                                <div class="mt-auto pt-2.5">
                                    <p class="text-xs text-gray-600 m-0">
                                        {m.collections_index_item_count({ count: collection.item_count })}
                                    </p>
                                    <p class="text-xs text-gray-500 mt-0.5 mb-0">
                                        {m.collection_updated({ date: collection.updated_label })}
                                    </p>
                                </div>
                            </a>
                        </li>
                    {/each}
                </ul>
            {/if}
        </section>

        {#if !confirmed || form?.raw}
            <section
                class="mt-7"
                aria-labelledby="welcome-guided-actions"
            >
                <div class="border-b border-gray-300 pb-1.5 mb-3">
                    <h2
                        id="welcome-guided-actions"
                        class="text-sm font-bold uppercase tracking-wider text-gray-500 m-0"
                    >
                        {m.welcome_page_guided_actions()}
                    </h2>
                </div>

                <div class="border border-gray-300 bg-white rounded-sm p-5">
                    <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 mb-4">
                        <p class="text-sm font-semibold text-gray-900 m-0 max-w-3xl">
                            {m.welcome_page_action_connect()}
                        </p>
                        <a
                            href="/mcp/"
                            class="text-sm text-blue-600 no-underline hover:underline shrink-0"
                        >
                            {m.welcome_page_docs()} →
                        </a>
                    </div>

                    {#if form?.errorKey}
                        <p
                            class="text-sm text-red-600 mb-3.5"
                            role="alert"
                        >
                            {errorMessage(form.errorKey)}
                        </p>
                    {/if}

                    {#snippet stepper(completed)}
                        <ol class="grid grid-cols-2 sm:grid-cols-4 gap-y-3 sm:gap-y-0 list-none p-0 m-0 mb-4">
                            {#each steps as step, index (step.key)}
                                <li class="welcome-step relative flex flex-col gap-1.5 min-w-0">
                                    {#if index < completed}
                                        <span
                                            class="relative z-10 inline-flex h-[21px] w-[21px] shrink-0 items-center justify-center rounded-full border border-green-300 bg-green-50 text-green-700"
                                        >
                                            <svg
                                                viewBox="0 0 16 16"
                                                width="10"
                                                height="10"
                                                aria-hidden="true"
                                            >
                                                <path
                                                    d="M3.2 8.4l3 3 6.6-7"
                                                    fill="none"
                                                    stroke="currentColor"
                                                    stroke-width="2.2"
                                                    stroke-linecap="round"
                                                    stroke-linejoin="round"
                                                />
                                            </svg>
                                        </span>
                                    {:else if index === completed}
                                        <span
                                            class="relative z-10 inline-flex h-[21px] w-[21px] shrink-0 items-center justify-center rounded-full border border-blue-600 bg-blue-600 text-[10.5px] font-bold text-white"
                                        >
                                            {index + 1}
                                        </span>
                                    {:else}
                                        <span
                                            class="relative z-10 inline-flex h-[21px] w-[21px] shrink-0 items-center justify-center rounded-full border border-gray-300 bg-white text-[10.5px] font-bold text-gray-400"
                                        >
                                            {index + 1}
                                        </span>
                                    {/if}
                                    <span
                                        class="text-xs leading-snug pr-2 {index < completed
                                            ? 'text-gray-700'
                                            : index === completed
                                              ? 'text-gray-900 font-semibold'
                                              : 'text-gray-400'}"
                                    >
                                        {step.label}
                                    </span>
                                </li>
                            {/each}
                        </ol>
                    {/snippet}

                    {#snippet tokenForm()}
                        <form
                            method="POST"
                            action="?/createToken"
                            class="flex flex-wrap items-end gap-3"
                        >
                            <label class="flex flex-col gap-1 text-xs font-semibold text-gray-700">
                                {m.my_tokens_name_label()}
                                <input
                                    type="text"
                                    name="name"
                                    value={m.welcome_page_token_name_default()}
                                    required
                                    class="w-full sm:w-56 px-2 py-1.5 border border-gray-300 rounded-sm text-sm font-normal text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
                                />
                            </label>
                            <label class="flex flex-col gap-1 text-xs font-semibold text-gray-700">
                                {m.welcome_page_expiration_label()}
                                <select
                                    name="expiresInDays"
                                    class="w-full sm:w-40 px-2 py-1.5 border border-gray-300 rounded-sm text-sm font-normal text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
                                >
                                    <option value="90">{m.welcome_page_expiration_90()}</option>
                                    <option value="365">{m.welcome_page_expiration_365()}</option>
                                    <option value="">{m.my_tokens_never_expires()}</option>
                                </select>
                            </label>
                            <button
                                type="submit"
                                class="px-4 py-1.5 rounded-sm text-sm font-semibold cursor-pointer border border-blue-600 bg-blue-600 text-white hover:bg-blue-700 hover:border-blue-700"
                            >
                                {m.my_tokens_create_button()}
                            </button>
                        </form>
                    {/snippet}

                    {#if hasCredential || form?.raw}
                        {@render stepper(1)}

                        {#if form?.raw}
                            <div class="rounded-sm border border-amber-300 bg-amber-50 p-3 mb-4">
                                <div class="flex items-start justify-between gap-3">
                                    <div class="min-w-0">
                                        <p
                                            class="text-[10px] font-bold uppercase tracking-wider text-amber-800 m-0 mb-1"
                                        >
                                            {m.my_tokens_created_section()}
                                        </p>
                                        <code class="text-xs font-mono text-amber-900 break-all">{form.raw}</code>
                                    </div>
                                    <CopyButton text={form.raw} />
                                </div>
                                <p class="text-xs text-amber-800 mt-1.5 mb-0">{m.my_tokens_created_desc()}</p>
                            </div>
                        {:else}
                            <div class="rounded-sm border border-gray-300 bg-gray-50 p-3 mb-4 text-xs text-gray-600">
                                <p class="m-0">
                                    <span class="font-semibold text-gray-900">
                                        {m.welcome_page_token_active({
                                            name: data.mcp.latest_token_name ?? "—",
                                        })}
                                    </span>
                                    {#if data.mcp.latest_token_created_label}
                                        <span class="mx-1 text-gray-300">·</span>{m.welcome_page_token_created_on({
                                            date: data.mcp.latest_token_created_label,
                                        })}
                                    {/if}
                                    {#if data.mcp.token_last_used_label}
                                        <span class="mx-1 text-gray-300">·</span>{m.welcome_page_token_last_used({
                                            date: data.mcp.token_last_used_label,
                                        })}
                                    {/if}
                                </p>
                                <p class="mt-1 mb-0">
                                    <a
                                        href="/mcp/tokens/"
                                        class="text-blue-600 no-underline hover:underline"
                                    >
                                        {m.welcome_page_manage_tokens()} →
                                    </a>
                                </p>
                            </div>

                            <details class="mb-4">
                                <summary class="text-xs text-blue-600 cursor-pointer">
                                    {m.welcome_page_create_another_token()}
                                </summary>
                                <div class="mt-2">{@render tokenForm()}</div>
                            </details>
                        {/if}

                        <div class="border-t border-gray-200 pt-4 mb-4">
                            <h3 class="text-sm font-bold text-gray-900 m-0 mb-1">{m.welcome_page_step2_title()}</h3>
                            <p class="text-xs text-gray-500 m-0 mb-3 max-w-3xl">
                                {#if usesRawToken}
                                    {m.welcome_page_step2_desc_ready()}
                                {:else if form?.raw}
                                    {m.welcome_page_step2_desc()}
                                {:else}
                                    {m.welcome_page_step2_desc_existing()}
                                {/if}
                            </p>

                            <div
                                class="flex gap-0.5 border-b border-gray-300 mb-3 overflow-x-auto"
                                role="tablist"
                            >
                                {#each clients as client (client.key)}
                                    <button
                                        type="button"
                                        role="tab"
                                        aria-selected={activeClient === client.key}
                                        class="border-0 border-b-2 bg-transparent px-2.5 py-1.5 text-xs cursor-pointer whitespace-nowrap {activeClient ===
                                        client.key
                                            ? 'border-blue-600 text-blue-600 font-semibold'
                                            : 'border-transparent text-gray-500 hover:text-gray-900'}"
                                        onclick={() => (activeClient = client.key)}
                                    >
                                        {client.label}
                                    </button>
                                {/each}
                            </div>

                            {#if activeClient === "claude-code"}
                                <div>
                                    <div class="flex items-center justify-between gap-3 mt-1 mb-1">
                                        <span class="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                                            {m.welcome_page_command()}
                                        </span>
                                        <CopyButton text={claudeCommand} />
                                    </div>
                                    <pre
                                        class="bg-gray-100 border border-gray-200 rounded-sm p-2.5 text-xs font-mono whitespace-pre-wrap break-words m-0">{claudeCommand}</pre>
                                </div>
                            {:else if activeClient === "claude-desktop"}
                                <div>
                                    <p class="text-xs text-gray-500 mt-1 mb-2">{m.welcome_page_claude_desktop()}</p>
                                    <div class="flex items-center justify-between gap-3 mb-1">
                                        <span class="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                                            {m.welcome_page_server_url()}
                                        </span>
                                        <CopyButton text={data.endpoint} />
                                    </div>
                                    <pre
                                        class="bg-gray-100 border border-gray-200 rounded-sm p-2.5 text-xs font-mono whitespace-pre-wrap break-words m-0">{data.endpoint}</pre>
                                    <div class="flex items-center justify-between gap-3 mt-3 mb-1">
                                        <span class="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                                            {m.welcome_page_authorization_header()}
                                        </span>
                                        <CopyButton text={authorizationHeader} />
                                    </div>
                                    <pre
                                        class="bg-gray-100 border border-gray-200 rounded-sm p-2.5 text-xs font-mono whitespace-pre-wrap break-words m-0">{authorizationHeader}</pre>
                                </div>
                            {:else if activeClient === "chatgpt"}
                                <div>
                                    <p class="text-xs text-gray-500 mt-1 mb-2">{m.welcome_page_chatgpt_oauth_note()}</p>
                                    {#if hasOAuthGrant}
                                        <p class="text-xs text-green-700 m-0">
                                            {m.welcome_page_chatgpt_connected({
                                                client: data.mcp.latest_oauth_client_name ?? "ChatGPT",
                                                date: data.mcp.latest_oauth_created_label ?? "—",
                                            })}
                                        </p>
                                        <p class="text-xs mt-2 mb-0">
                                            <a
                                                href="/mcp/connections/"
                                                class="text-blue-600 no-underline hover:underline"
                                            >
                                                {m.welcome_page_manage_connections()} →
                                            </a>
                                        </p>
                                    {:else}
                                        <p class="text-xs text-gray-600 m-0">{m.welcome_page_chatgpt_steps()}</p>
                                    {/if}
                                    <p class="text-xs mt-2 mb-0">
                                        <a
                                            href="/mcp/"
                                            class="text-blue-600 no-underline hover:underline"
                                        >
                                            {m.welcome_page_docs()} →
                                        </a>
                                    </p>
                                </div>
                            {:else}
                                <div>
                                    <p class="text-xs text-gray-500 mt-1 mb-2">{m.welcome_page_other_note()}</p>
                                    <div class="flex items-center justify-between gap-3 mb-1">
                                        <span class="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                                            {m.welcome_page_json_config()}
                                        </span>
                                        <CopyButton text={jsonConfig} />
                                    </div>
                                    <pre
                                        class="bg-gray-100 border border-gray-200 rounded-sm p-2.5 text-xs font-mono whitespace-pre-wrap break-words m-0">{jsonConfig}</pre>
                                    <p class="text-xs mt-2 mb-0">
                                        <a
                                            href="/mcp/"
                                            class="text-blue-600 no-underline hover:underline"
                                        >
                                            {m.welcome_page_full_guide()} →
                                        </a>
                                    </p>
                                </div>
                            {/if}
                        </div>

                        <div class="border-t border-gray-200 pt-4 mb-4">
                            <h3 class="text-sm font-bold text-gray-900 m-0 mb-1">{m.welcome_page_step3_title()}</h3>
                            <p class="text-xs text-gray-500 m-0 mb-3 max-w-3xl">{m.welcome_page_step3_desc()}</p>
                            <div class="rounded-sm border border-blue-200 bg-blue-50 p-3">
                                <p class="text-xs text-blue-900 leading-relaxed m-0">{m.welcome_page_test_prompt()}</p>
                                <div class="mt-2">
                                    <CopyButton
                                        text={m.welcome_page_test_prompt()}
                                        label={m.welcome_page_copy_prompt()}
                                    />
                                </div>
                            </div>
                            <p class="text-xs text-gray-500 mt-2 mb-0">{m.welcome_page_test_hint()}</p>
                        </div>

                        {#if !confirmed}
                            <div
                                class="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-dashed border-gray-300 bg-gray-50 p-3"
                            >
                                <div class="flex items-start gap-2.5">
                                    <span
                                        class="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-amber-500 ring-4 ring-amber-100"
                                    ></span>
                                    <div>
                                        <p class="text-xs font-medium text-gray-700 m-0">
                                            {m.welcome_page_waiting_title()}
                                        </p>
                                        <p class="text-xs text-gray-500 mt-0.5 mb-0">
                                            {#if data.mcp.token_last_used_label}
                                                {m.welcome_page_connected_waiting({
                                                    date: data.mcp.token_last_used_label,
                                                })}
                                            {:else}
                                                {m.welcome_page_waiting_desc()}
                                            {/if}
                                        </p>
                                        {#if data.mcp.call_count > 0 && data.mcp.success_count === 0}
                                            <p class="text-xs text-amber-700 mt-1 mb-0">
                                                {m.welcome_page_call_failed()}
                                                <a
                                                    href="/mcp/log/"
                                                    class="text-amber-800 underline"
                                                >
                                                    {m.nav_mcp_log()} →
                                                </a>
                                            </p>
                                        {/if}
                                    </div>
                                </div>
                                <a
                                    href="/welcome/"
                                    data-sveltekit-reload
                                    class="text-xs text-blue-600 no-underline hover:underline whitespace-nowrap"
                                >
                                    {m.welcome_page_check_now()} ↻
                                </a>
                            </div>
                        {/if}
                    {:else}
                        {@render stepper(0)}

                        <div class="border-t border-gray-200 pt-4">
                            <h3 class="text-sm font-bold text-gray-900 m-0 mb-1">{m.welcome_page_step1_title()}</h3>
                            <p class="text-xs text-gray-500 m-0 mb-3 max-w-3xl">{m.welcome_page_step1_desc()}</p>
                            <div class="rounded-sm border border-blue-200 bg-blue-50 p-3 mb-4">
                                <p class="text-xs text-blue-900 m-0">{m.welcome_page_chatgpt_oauth_note()}</p>
                                <p class="text-xs text-blue-900 mt-1 mb-0">{m.welcome_page_chatgpt_steps()}</p>
                                <p class="text-xs mt-2 mb-0">
                                    <a
                                        href="/mcp/"
                                        class="text-blue-700 no-underline hover:underline"
                                    >
                                        {m.welcome_page_docs()} →
                                    </a>
                                </p>
                            </div>
                            {@render tokenForm()}
                            <p class="text-xs text-gray-500 mt-3 mb-0">
                                {m.welcome_page_token_why()}
                                <a
                                    href="/mcp/tokens/"
                                    class="text-blue-600 no-underline hover:underline"
                                >
                                    {m.welcome_page_manage_tokens()} →
                                </a>
                            </p>
                        </div>
                    {/if}
                </div>
            </section>
        {/if}
    </div>
</main>

<style>
    .welcome-step::after {
        content: "";
        position: absolute;
        top: 10px;
        left: 26px;
        right: 0;
        height: 1px;
        background: #e5e7eb;
    }

    .welcome-step:last-child::after {
        display: none;
    }

    @media (max-width: 640px) {
        .welcome-step:nth-child(2)::after {
            display: none;
        }
    }
</style>
