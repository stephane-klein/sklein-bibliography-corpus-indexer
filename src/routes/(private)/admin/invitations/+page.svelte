<script>
    import { m } from "#lib/paraglide/messages.js";
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { localeLabels } from "#lib/shared/locale-labels.js";
    import { formatDate } from "#lib/shared/format-date.js";

    let { data, form } = $props();
    let rejectingId = $state(form?.rejectId ?? null);
    let rejectNote = $state(form?.rejectNote ?? "");

    function rightsLabel(quota) {
        if (quota === -1) return m.invitations_rights_unlimited();
        if (quota === 0) return m.invitations_rights_none();
        return m.invitations_rights_count({ count: quota });
    }

    function errorMessage(key) {
        const messages = {
            forbidden: m.admin_invitations_error_forbidden(),
            missing_id: m.admin_invitations_error_missing_id(),
            not_found: m.admin_invitations_error_not_found(),
            expired: m.admin_invitations_error_expired(),
            rejected: m.admin_invitations_error_rejected(),
            revoked: m.admin_invitations_error_revoked(),
            accepted: m.admin_invitations_error_accepted(),
            pending: m.admin_invitations_error_pending(),
        };

        return messages[key] ?? m.admin_invitations_error_generic();
    }

    function decisionLabel(invitation) {
        const date = formatDate(
            invitation.decision === "approved" ? invitation.approved_at : invitation.rejected_at,
            getLocale(),
        );

        if (invitation.decision === "approved") {
            return invitation.moderator_display_name
                ? m.invitations_approved_by({ name: invitation.moderator_display_name, date })
                : m.invitations_approved_on({ date });
        }

        return invitation.moderator_display_name
            ? m.invitations_rejected_by({ name: invitation.moderator_display_name, date })
            : m.invitations_rejected_on({ date });
    }
</script>

<svelte:head>
    <title>{m.admin_invitations_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page-medium">
    <h1 class="text-xl font-bold mb-2 tracking-tight">{m.admin_invitations_title()}</h1>
    <p class="text-sm text-gray-600 mb-6">{m.admin_invitations_total({ count: data.total })}</p>

    {#if form?.approved}
        <p class="text-sm text-green-700 mb-3.5">
            {m.admin_invitations_approved()}
            {#if form.inviterNotificationQueued}
                {m.admin_invitations_creator_notified()}
            {:else}
                {m.admin_invitations_creator_not_notified()}
            {/if}
        </p>
    {/if}

    {#if form?.rejected}
        <p class="text-sm text-green-700 mb-3.5">{m.admin_invitations_rejected_success()}</p>
    {/if}

    {#if form?.errorKey}
        <p class="text-sm text-red-600 mb-3.5">{errorMessage(form.errorKey)}</p>
    {/if}

    {#if data.invitations.length === 0}
        <p class="text-sm text-gray-500 italic">{m.admin_invitations_empty()}</p>
    {:else}
        <ul class="flex flex-col gap-2.5 list-none p-0 m-0">
            {#each data.invitations as invitation (invitation.id)}
                <li class="border border-gray-200 rounded-md bg-white px-4 py-3.5">
                    <div class="min-w-0">
                        <div class="flex flex-wrap items-center gap-2">
                            <span class="text-sm font-semibold text-gray-900">
                                {invitation.firstname}
                                {invitation.lastname}
                            </span>
                            <span
                                class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold bg-amber-100 text-amber-800"
                            >
                                <span class="inline-block w-1.5 h-1.5 rounded-full bg-amber-600"></span>
                                {m.invitations_status_awaiting_moderation()}
                            </span>
                        </div>

                        {#if invitation.email || invitation.phone || invitation.locale}
                            <div class="mt-1 text-xs text-gray-500">
                                {#if invitation.email}
                                    {invitation.email}
                                {/if}
                                {#if invitation.email && invitation.phone}
                                    <span class="mx-1.5 text-gray-300">·</span>
                                {/if}
                                {#if invitation.phone}
                                    {invitation.phone}
                                {/if}
                                {#if (invitation.email || invitation.phone) && invitation.locale}
                                    <span class="mx-1.5 text-gray-300">·</span>
                                {/if}
                                {#if invitation.locale}
                                    {localeLabels[invitation.locale]}
                                {/if}
                            </div>
                        {/if}
                    </div>

                    <div
                        class="mt-3 grid grid-cols-2 gap-x-5 gap-y-2.5 border-t border-gray-100 pt-2.5 sm:grid-cols-3 xl:grid-cols-5"
                    >
                        <div>
                            <div class="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                                {m.admin_invitations_inviter_label()}
                            </div>
                            <div class="mt-0.5 text-xs text-gray-700">
                                {invitation.inviter_display_name}
                            </div>
                        </div>

                        <div>
                            <div class="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                                {m.invitations_meta_created()}
                            </div>
                            <div class="mt-0.5 text-xs text-gray-700">
                                {formatDate(invitation.created_at, getLocale())}
                            </div>
                        </div>

                        <div>
                            <div class="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                                {m.invitations_meta_moderation_deadline()}
                            </div>
                            <div class="mt-0.5 text-xs text-gray-700">
                                {formatDate(invitation.moderation_expires_at, getLocale())}
                            </div>
                        </div>

                        <div>
                            <div class="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                                {m.invitations_meta_rights()}
                            </div>
                            <div class="mt-0.5 text-xs text-gray-700">
                                {rightsLabel(invitation.granted_invitation_quota)}
                            </div>
                        </div>

                        <div>
                            <div class="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                                {m.invitations_meta_emails()}
                            </div>
                            <div class="mt-0.5 text-xs text-gray-700">
                                {#if invitation.email_requested}
                                    {m.admin_invitations_email_requested()}
                                {:else}
                                    {m.admin_invitations_email_not_requested()}
                                {/if}
                            </div>
                        </div>
                    </div>

                    {#if invitation.moderator_message}
                        <div class="mt-2.5 rounded-sm border border-gray-200 bg-gray-50 px-3 py-2">
                            <div class="text-xs font-semibold text-gray-500">
                                {m.admin_invitations_moderator_message()}
                            </div>
                            <p class="mt-1 text-xs text-gray-700 whitespace-pre-line">
                                {invitation.moderator_message}
                            </p>
                        </div>
                    {/if}

                    {#if rejectingId === invitation.id}
                        <form
                            method="POST"
                            action="?/reject"
                            class="mt-3 max-w-2xl rounded-sm border border-red-200 bg-red-50 px-3 py-3"
                        >
                            <input
                                type="hidden"
                                name="id"
                                value={invitation.id}
                            />
                            <label
                                for="reject-note-{invitation.id}"
                                class="block text-xs font-semibold text-gray-600 mb-1"
                            >
                                {m.admin_invitations_reject_reason_label()}
                            </label>
                            <textarea
                                id="reject-note-{invitation.id}"
                                name="note"
                                rows="2"
                                bind:value={rejectNote}
                                placeholder={m.admin_invitations_note_placeholder()}
                                class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-xs text-gray-900 bg-white"
                            ></textarea>
                            <div class="mt-2 flex flex-wrap items-center gap-2">
                                <button
                                    type="submit"
                                    class="px-3 py-1.5 rounded-sm text-xs font-semibold cursor-pointer border border-red-600 bg-red-600 text-white hover:bg-red-700 hover:border-red-700"
                                >
                                    {m.admin_invitations_confirm_reject()}
                                </button>
                                <button
                                    type="button"
                                    onclick={() => (rejectingId = null)}
                                    class="px-3 py-1.5 rounded-sm text-xs font-semibold cursor-pointer border border-gray-300 bg-white text-gray-600 hover:bg-gray-50"
                                >
                                    {m.admin_invitations_cancel()}
                                </button>
                            </div>
                        </form>
                    {:else}
                        <div class="mt-3 pt-3 border-t border-gray-200 flex flex-wrap items-center justify-end gap-2">
                            <button
                                type="button"
                                onclick={() => (rejectingId = invitation.id)}
                                class="px-3 py-1.5 rounded-sm text-xs font-semibold cursor-pointer border border-red-600 bg-white text-red-600 hover:bg-red-50"
                            >
                                {m.admin_invitations_reject()}
                            </button>

                            <form
                                method="POST"
                                action="?/approve"
                            >
                                <input
                                    type="hidden"
                                    name="id"
                                    value={invitation.id}
                                />
                                <button
                                    type="submit"
                                    class="px-3 py-1.5 rounded-sm text-xs font-semibold cursor-pointer border border-green-700 bg-green-700 text-white hover:bg-green-800 hover:border-green-800"
                                >
                                    {m.admin_invitations_approve()}
                                </button>
                            </form>
                        </div>
                    {/if}
                </li>
            {/each}
        </ul>
    {/if}

    {#if data.history.length > 0}
        <h2 class="mt-9 text-sm font-bold uppercase tracking-wider text-gray-500 mb-3 pb-1.5 border-b border-gray-300">
            {m.admin_invitations_history_section()}
        </h2>

        <ul class="flex flex-col gap-2.5 list-none p-0 m-0">
            {#each data.history as invitation (invitation.id)}
                <li class="border border-gray-200 rounded-md bg-white px-4 py-3.5">
                    <div class="min-w-0">
                        <div class="flex flex-wrap items-center gap-2">
                            <span class="text-sm font-semibold text-gray-900">
                                {invitation.firstname}
                                {invitation.lastname}
                            </span>
                            {#if invitation.decision === "approved"}
                                <span
                                    class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold bg-green-100 text-green-800"
                                >
                                    <span class="inline-block w-1.5 h-1.5 rounded-full bg-green-700"></span>
                                    {m.admin_invitations_status_approved()}
                                </span>
                            {:else}
                                <span
                                    class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold bg-red-100 text-red-800"
                                >
                                    <span class="inline-block w-1.5 h-1.5 rounded-full bg-red-600"></span>
                                    {m.invitations_status_rejected()}
                                </span>
                            {/if}
                        </div>

                        {#if invitation.email || invitation.phone || invitation.locale}
                            <div class="mt-1 text-xs text-gray-500">
                                {#if invitation.email}
                                    {invitation.email}
                                {/if}
                                {#if invitation.email && invitation.phone}
                                    <span class="mx-1.5 text-gray-300">·</span>
                                {/if}
                                {#if invitation.phone}
                                    {invitation.phone}
                                {/if}
                                {#if (invitation.email || invitation.phone) && invitation.locale}
                                    <span class="mx-1.5 text-gray-300">·</span>
                                {/if}
                                {#if invitation.locale}
                                    {localeLabels[invitation.locale]}
                                {/if}
                            </div>
                        {/if}

                        <div class="mt-1.5 text-xs font-semibold text-gray-700">
                            {decisionLabel(invitation)}
                        </div>

                        <div class="mt-1 text-xs text-gray-500">
                            {m.admin_invitations_inviter({
                                name: invitation.inviter_display_name,
                            })}
                        </div>
                    </div>

                    <div
                        class="mt-3 grid grid-cols-2 gap-x-5 gap-y-2.5 border-t border-gray-100 pt-2.5 sm:grid-cols-3 xl:grid-cols-5"
                    >
                        <div>
                            <div class="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                                {m.invitations_meta_created()}
                            </div>
                            <div class="mt-0.5 text-xs text-gray-700">
                                {formatDate(invitation.created_at, getLocale())}
                            </div>
                        </div>

                        <div>
                            <div class="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                                {m.invitations_meta_rights()}
                            </div>
                            <div class="mt-0.5 text-xs text-gray-700">
                                {rightsLabel(invitation.granted_invitation_quota)}
                            </div>
                        </div>

                        <div>
                            <div class="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                                {m.invitations_meta_emails()}
                            </div>
                            <div class="mt-0.5 text-xs text-gray-700">
                                {#if invitation.email_requested}
                                    {m.admin_invitations_email_requested()}
                                {:else}
                                    {m.admin_invitations_email_not_requested()}
                                {/if}
                            </div>
                        </div>
                    </div>

                    {#if invitation.moderator_message}
                        <div class="mt-2.5 rounded-sm border border-gray-200 bg-gray-50 px-3 py-2">
                            <div class="text-xs font-semibold text-gray-500">
                                {m.admin_invitations_moderator_message()}
                            </div>
                            <p class="mt-1 text-xs text-gray-700 whitespace-pre-line">
                                {invitation.moderator_message}
                            </p>
                        </div>
                    {/if}

                    {#if invitation.decision === "rejected" && invitation.moderation_note}
                        <div class="mt-2.5 border-l-[3px] border-red-600 bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
                            {m.invitations_rejected_reason({ note: invitation.moderation_note })}
                        </div>
                    {/if}
                </li>
            {/each}
        </ul>
    {/if}
</main>
