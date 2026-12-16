<script>
    import { tick } from "svelte";
    import { SvelteURLSearchParams } from "svelte/reactivity";
    import { m } from "#lib/paraglide/messages.js";
    import QuotaEditor from "./_components/QuotaEditor.svelte";
    import { invitationQuotaMode } from "./_components/quota-mode.js";

    let { data, form } = $props();
    let openUserId = $state(null);

    function openEditor(userId) {
        openUserId = userId;
    }

    async function closeEditor() {
        const userId = openUserId;
        openUserId = null;

        if (userId) {
            await tick();
            document.getElementById(`edit-quota-${userId}`)?.focus();
        }
    }

    function quotaLabel(quota) {
        if (quota === -1) return m.invitations_rights_unlimited();
        if (quota === 0) return m.invitations_rights_none();
        return m.invitations_rights_count({ count: quota });
    }

    function quotaClass(quota) {
        if (quota === -1) return "font-semibold text-blue-600";
        if (quota === 0) return "font-medium text-gray-500";
        return "font-semibold tabular-nums";
    }

    function selectedMode(user) {
        return form?.userId === user.id && form?.mode ? form.mode : invitationQuotaMode(user.invitation_quota);
    }

    function countValue(user) {
        if (form?.userId === user.id && form?.count !== undefined && form?.count !== null) {
            return form.count;
        }

        return user.invitation_quota > 0 ? user.invitation_quota : "";
    }

    function errorMessage(key) {
        const messages = {
            forbidden: m.admin_users_error_forbidden(),
            self: m.admin_users_error_self(),
            missing_user: m.admin_users_error_missing_user(),
            not_found: m.admin_users_error_not_found(),
            invalid_quota: m.admin_users_error_invalid_quota(),
            quota_count_required: m.admin_users_error_quota_count_required(),
        };

        return messages[key] ?? m.admin_users_error_generic();
    }

    function pageHref(page) {
        const params = new SvelteURLSearchParams();

        if (data.search) {
            params.set("q", data.search);
        }

        params.set("page", String(page));

        return `?${params.toString()}`;
    }

    // Keep the search and the page after the action: SvelteKit removes the
    // action parameter and leaves the other query parameters in place.
    function quotaAction() {
        const params = new SvelteURLSearchParams();

        if (data.search) {
            params.set("q", data.search);
        }

        if (data.page > 1) {
            params.set("page", String(data.page));
        }

        const query = params.toString();

        return query ? `?/updateQuota&${query}` : "?/updateQuota";
    }
</script>

<svelte:head>
    <title>{m.admin_users_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page-medium">
    <div class="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 class="text-xl font-bold">{m.admin_users_title()}</h1>
        <span class="text-sm text-gray-500">{data.total > 0 ? m.admin_users_total({ count: data.total }) : ""}</span>
    </div>

    <form
        method="GET"
        class="mb-4 flex flex-wrap items-center gap-2"
    >
        <label class="flex items-center gap-2">
            <span class="sr-only">{m.admin_users_search_label()}</span>
            <input
                type="search"
                name="q"
                value={data.search}
                placeholder={m.admin_users_search_placeholder()}
                class="w-72 max-w-full rounded-sm border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900 focus:border-blue-600 focus:outline-2 focus:outline-blue-600"
            />
        </label>
        <button
            type="submit"
            class="cursor-pointer rounded-sm border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
        >
            {m.admin_users_search()}
        </button>
        {#if data.search}
            <a
                href="/admin/users"
                class="text-xs text-blue-600 no-underline hover:underline"
            >
                {m.admin_users_search_clear()}
            </a>
        {/if}
    </form>

    {#if form?.updated}
        <p
            class="mb-3.5 text-sm text-green-700"
            role="status"
        >
            {m.admin_users_quota_updated({ email: form.email })}
        </p>
    {/if}

    {#if form?.errorKey && !(openUserId !== null && form.userId === openUserId)}
        <p
            class="mb-3.5 text-sm text-red-600"
            role="alert"
        >
            {errorMessage(form.errorKey)}
        </p>
    {/if}

    {#if data.users.length === 0}
        <p class="text-sm text-gray-500 italic">{m.admin_users_empty()}</p>
    {:else}
        <div class="overflow-x-auto">
            <table class="w-full min-w-[640px] table-fixed border-collapse text-sm">
                <thead>
                    <tr>
                        <th
                            class="w-[46%] border-b border-gray-300 pb-1.5 pr-3 pl-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                        >
                            {m.admin_users_column_user()}
                        </th>
                        <th
                            class="w-[17%] border-b border-gray-300 pb-1.5 pr-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                        >
                            {m.admin_users_column_quota()}
                        </th>
                        <th
                            class="w-[20%] border-b border-gray-300 pb-1.5 pr-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                        >
                            {m.admin_users_column_active()}
                        </th>
                        <th
                            class="w-[17%] border-b border-gray-300 pb-1.5 pr-2 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                        >
                            {m.admin_users_column_action()}
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {#each data.users as user (user.id)}
                        {#if openUserId === user.id}
                            <tr
                                id={`quota-editor-${user.id}`}
                                class="bg-blue-50"
                            >
                                <td
                                    colspan="4"
                                    class="border-b border-blue-200 p-0"
                                >
                                    <QuotaEditor
                                        {user}
                                        initialMode={selectedMode(user)}
                                        initialCount={countValue(user)}
                                        formAction={quotaAction()}
                                        error={form?.userId === user.id && form?.errorKey
                                            ? errorMessage(form.errorKey)
                                            : null}
                                        onclose={closeEditor}
                                    />
                                </td>
                            </tr>
                        {:else}
                            <tr class="hover:bg-gray-50">
                                <td class="border-b border-gray-200 py-2 pr-3 pl-2">
                                    <div class="flex min-w-0 flex-col gap-0.5">
                                        <span
                                            class="truncate text-sm font-semibold text-gray-900"
                                            title={user.email}
                                        >
                                            {user.email}
                                        </span>
                                        <span
                                            class="truncate text-xs text-gray-500"
                                            title={user.display_name}
                                        >
                                            {user.display_name}
                                        </span>
                                        <div class="mt-0.5 flex flex-wrap gap-1">
                                            <span
                                                class="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-1.5 py-px text-[10px] font-semibold text-blue-700"
                                            >
                                                {user.is_admin ? m.admin_users_role_admin() : m.admin_users_role_user()}
                                            </span>
                                            <span
                                                class="inline-flex items-center rounded-full border border-gray-200 bg-white px-1.5 py-px text-[10px] text-gray-500"
                                            >
                                                {user.is_active
                                                    ? m.admin_users_status_active()
                                                    : m.admin_users_status_inactive()}
                                            </span>
                                        </div>
                                    </div>
                                </td>
                                <td class="border-b border-gray-200 py-2 pr-3">
                                    <span class={quotaClass(user.invitation_quota)}>
                                        {quotaLabel(user.invitation_quota)}
                                    </span>
                                </td>
                                <td class="border-b border-gray-200 py-2 pr-3 text-gray-500 tabular-nums">
                                    {user.active_invitation_count}
                                </td>
                                <td class="border-b border-gray-200 py-2 pr-2 text-right">
                                    <div class="flex flex-wrap items-center justify-end gap-2.5">
                                        <a
                                            href={`/admin/users/${user.id}/activity`}
                                            class="text-xs font-semibold text-blue-600 no-underline hover:underline"
                                        >
                                            {m.admin_users_action_activity()}
                                        </a>
                                        {#if user.id === data.currentUserId}
                                            <span class="text-xs italic text-gray-500">
                                                {m.admin_users_action_self()}
                                            </span>
                                        {:else}
                                            <button
                                                id={`edit-quota-${user.id}`}
                                                type="button"
                                                class="cursor-pointer text-xs font-semibold text-blue-600 hover:underline"
                                                onclick={() => openEditor(user.id)}
                                            >
                                                {m.admin_users_action_edit()}
                                            </button>
                                        {/if}
                                    </div>
                                </td>
                            </tr>
                        {/if}
                    {/each}
                </tbody>
            </table>
        </div>

        <nav class="pagination mt-5 flex items-center gap-2 text-sm">
            {#if data.page > 1}
                <a
                    href={pageHref(1)}
                    class="text-blue-600 no-underline hover:underline"
                >
                    {m.pagination_first()}
                </a>
                <a
                    href={pageHref(data.page - 1)}
                    class="text-blue-600 no-underline hover:underline"
                >
                    {m.pagination_prev()}
                </a>
            {:else}
                <span class="text-gray-400">{m.pagination_first()}</span>
                <span class="text-gray-400">{m.pagination_prev()}</span>
            {/if}
            <span class="mx-1 text-gray-300">|</span>
            <span class="text-gray-500">{m.admin_users_page_info({ page: data.page, total: data.totalPages })}</span>
            <span class="mx-1 text-gray-300">|</span>
            {#if data.page < data.totalPages}
                <a
                    href={pageHref(data.page + 1)}
                    class="text-blue-600 no-underline hover:underline"
                >
                    {m.pagination_next()}
                </a>
                <a
                    href={pageHref(data.totalPages)}
                    class="text-blue-600 no-underline hover:underline"
                >
                    {m.pagination_last()}
                </a>
            {:else}
                <span class="text-gray-400">{m.pagination_next()}</span>
                <span class="text-gray-400">{m.pagination_last()}</span>
            {/if}
        </nav>
    {/if}
</main>
