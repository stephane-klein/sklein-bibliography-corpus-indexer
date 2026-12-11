<script>
    import { enhance } from "$app/forms";
    import { m } from "#lib/paraglide/messages.js";

    let {
        user,
        initialMode = "none",
        initialCount = "",
        onclose,
        formAction = "?/updateQuota",
        error = null,
    } = $props();
    let mode = $derived(initialMode);
    let count = $derived(initialCount);
    let formElement = $state(null);
    let countInput = $state(null);

    $effect(() => {
        if (mode === "limited") {
            countInput?.focus();
            return;
        }

        formElement?.querySelector('input[type="radio"]:checked')?.focus();
    });

    function handleKeydown(event) {
        if (event.key === "Escape") {
            event.preventDefault();
            onclose();
        }
    }
</script>

<form
    bind:this={formElement}
    method="POST"
    action={formAction}
    class="border-l-[3px] border-blue-600 bg-blue-50 px-3 py-2.5"
    onkeydown={handleKeydown}
    use:enhance={() =>
        async ({ result, update }) => {
            await update();

            if (result.type === "success") {
                onclose();
            }
        }}
>
    <input
        type="hidden"
        name="id"
        value={user.id}
    />

    <div class="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span class="text-xs font-bold text-gray-900">
            {m.admin_users_editor_title({ email: user.email })}
        </span>
        <span class="text-[11px] text-gray-500">
            {m.admin_users_editor_active_count({ count: user.active_invitation_count })}
        </span>
    </div>

    <div class="flex flex-wrap items-end gap-3">
        <fieldset class="m-0 border-0 p-0">
            <legend class="mb-1 text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                {m.admin_users_editor_quota_label()}
            </legend>
            <div class="inline-flex overflow-hidden rounded-sm border border-gray-300 bg-white">
                <label class="relative cursor-pointer">
                    <input
                        class="peer sr-only"
                        type="radio"
                        name="mode"
                        value="none"
                        bind:group={mode}
                    />
                    <span
                        class="block border-r border-gray-300 px-2.5 py-1 text-xs text-gray-600 peer-checked:bg-blue-600 peer-checked:font-semibold peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-blue-600"
                    >
                        {m.admin_users_quota_none()}
                    </span>
                </label>
                <label class="relative cursor-pointer">
                    <input
                        class="peer sr-only"
                        type="radio"
                        name="mode"
                        value="limited"
                        bind:group={mode}
                    />
                    <span
                        class="block border-r border-gray-300 px-2.5 py-1 text-xs text-gray-600 peer-checked:bg-blue-600 peer-checked:font-semibold peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-blue-600"
                    >
                        {m.admin_users_quota_limited()}
                    </span>
                </label>
                <label class="relative cursor-pointer">
                    <input
                        class="peer sr-only"
                        type="radio"
                        name="mode"
                        value="unlimited"
                        bind:group={mode}
                    />
                    <span
                        class="block px-2.5 py-1 text-xs text-gray-600 peer-checked:bg-blue-600 peer-checked:font-semibold peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-blue-600"
                    >
                        {m.admin_users_quota_unlimited()}
                    </span>
                </label>
            </div>
        </fieldset>

        {#if mode === "limited"}
            <label class="flex flex-col gap-1">
                <span class="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                    {m.admin_users_quota_count_label()}
                </span>
                <input
                    bind:this={countInput}
                    type="number"
                    name="count"
                    min="1"
                    step="1"
                    bind:value={count}
                    class="w-20 rounded-sm border border-blue-600 bg-white px-2 py-1 text-xs text-gray-900 focus:outline-2 focus:outline-blue-600"
                />
            </label>
        {/if}

        <div class="ml-auto flex items-center gap-2">
            <button
                type="submit"
                class="cursor-pointer rounded-sm border border-blue-600 bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:border-blue-700 hover:bg-blue-700"
            >
                {m.admin_users_save()}
            </button>
            <button
                type="button"
                class="cursor-pointer text-xs text-gray-500 hover:text-gray-700 hover:underline"
                onclick={onclose}
            >
                {m.admin_users_editor_cancel()}
            </button>
        </div>
    </div>

    {#if error}
        <p
            class="mt-2 text-[11px] font-semibold text-red-600"
            role="alert"
        >
            {error}
        </p>
    {/if}

    <p class="mt-2 text-[11px] text-gray-500">{m.admin_users_editor_hint()}</p>
</form>
