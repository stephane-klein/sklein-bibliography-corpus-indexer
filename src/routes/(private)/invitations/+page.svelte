<script>
    import { m } from "#lib/paraglide/messages.js";
    import { getLocale, locales } from "#lib/paraglide/runtime.js";
    import { localeLabels } from "#lib/shared/locale-labels.js";
    import CopyLinkButton from "./_components/CopyLinkButton.svelte";
    import InvitationTree from "./_components/InvitationTree.svelte";

    let { data, form } = $props();
    let email = $state(form?.values?.email ?? "");
    let inviteeLocale = $state(form?.values?.locale ?? getLocale());
    let grantedMode = $state(form?.values?.mode ?? "none");

    function canCreate() {
        return data.me.unlimited || data.me.remaining > 0;
    }

    function errorMessage(key) {
        switch (key) {
            case "not_authenticated":
                return m.invitations_error_not_authenticated();
            case "feature_disabled":
                return m.invitations_error_feature_disabled();
            case "forbidden":
                return m.invitations_error_forbidden();
            case "name_required":
                return m.invitations_error_name_required();
            case "invalid_email":
                return m.invitations_error_invalid_email();
            case "invalid_locale":
                return m.invitations_error_invalid_locale();
            case "quota_count_required":
                return m.invitations_error_quota_count_required();
            case "invalid_quota":
                return m.invitations_error_invalid_quota();
            case "grant_exceeds_quota":
                return m.invitations_error_grant_exceeds_quota();
            case "quota_exhausted":
                return m.invitations_error_quota_exhausted();
            case "inviter_not_found":
                return m.invitations_error_inviter_not_found();
            case "missing_id":
                return m.invitations_error_missing_id();
            case "not_found":
                return m.invitations_error_not_found();
            case "email_required":
                return m.invitations_error_email_required();
            case "not_pending":
                return m.invitations_error_not_pending();
            case "mail_unavailable":
                return m.invitations_error_mail_unavailable();
            case "mail_failed":
                return m.invitations_error_mail_failed();
            case "not_revocable":
                return m.invitations_error_not_revocable();
            default:
                return key;
        }
    }

    function statusLabel(status) {
        if (status === "pending") return m.invitations_status_pending();
        if (status === "accepted") return m.invitations_status_accepted();
        if (status === "expired") return m.invitations_status_expired();
        if (status === "revoked") return m.invitations_status_revoked();
        return status;
    }

    function statusClass(status) {
        if (status === "accepted") return "text-green-700";
        if (status === "pending") return "text-amber-700";
        if (status === "expired") return "text-red-600";
        if (status === "revoked") return "text-gray-400";
        return "text-gray-700";
    }

    function statusDotClass(status) {
        if (status === "accepted") return "bg-green-700";
        if (status === "pending") return "bg-amber-600";
        if (status === "expired") return "bg-red-600";
        return "bg-gray-400";
    }

    function rightsLabel(quota) {
        if (quota === -1) return m.invitations_rights_unlimited();
        if (quota === 0) return m.invitations_rights_none();
        return m.invitations_rights_count({ count: quota });
    }

    function formatSendDate(value) {
        return new Date(value).toLocaleString(undefined, {
            year: "numeric",
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
            hourCycle: "h23",
        });
    }

    function confirmRevoke(event) {
        if (!confirm(m.invitations_revoke_confirm())) {
            event.preventDefault();
        }
    }
</script>

<svelte:head>
    <title>{m.invitations_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page-narrow">
    <h1 class="text-xl font-bold mb-2 tracking-tight">{m.invitations_title()}</h1>

    <p class="text-sm text-gray-600 mb-6">
        {#if data.me.unlimited}
            {m.invitations_quota_unlimited()}
        {:else}
            {m.invitations_quota_remaining({ remaining: data.me.remaining, quota: data.me.quota })}
        {/if}
    </p>

    {#if form?.created}
        <div class="mb-6 max-w-lg">
            <h2 class="text-sm font-bold uppercase tracking-wider text-gray-500 mb-2">
                {m.invitations_created_section()}
            </h2>
            <p class="text-xs text-gray-500 mb-2">{m.invitations_created_link_hint()}</p>
            <input
                type="text"
                readonly
                value={form.link}
                class="w-full mb-2 px-2 py-1.5 border border-gray-300 rounded-sm text-xs text-gray-900 bg-gray-50"
            />
            <CopyLinkButton link={form.link} />
            {#if form.emailStatus === "sent"}
                <p class="text-sm text-green-700 mt-2">{m.invitations_email_sent()}</p>
            {:else if form.emailStatus === "failed"}
                <p class="text-sm text-red-600 mt-2">{m.invitations_email_failed()}</p>
            {/if}
        </div>
    {/if}

    {#if form?.resent}
        <p class="text-sm text-green-700 mb-3.5">{m.invitations_resent()}</p>
    {/if}

    {#if form?.revoked}
        <p class="text-sm text-green-700 mb-3.5">{m.invitations_revoked()}</p>
    {/if}

    {#if form?.errorKey}
        <p class="text-sm text-red-600 mb-3.5">{errorMessage(form.errorKey)}</p>
    {/if}

    <div class="mb-9">
        <h2 class="text-sm font-bold uppercase tracking-wider text-gray-500 mb-3 pb-1.5 border-b border-gray-300">
            {m.invitations_create_section()}
        </h2>

        {#if !canCreate()}
            <p class="text-sm text-gray-700 max-w-lg">{m.invitations_quota_exhausted()}</p>
        {:else}
            <form
                method="POST"
                action="?/create"
                class="max-w-sm"
                novalidate
            >
                <div class="mb-3">
                    <label
                        for="firstname"
                        class="block text-sm font-semibold mb-1"
                    >
                        {m.invitations_firstname_label()}
                    </label>
                    <input
                        type="text"
                        id="firstname"
                        name="firstname"
                        value={form?.values?.firstname ?? ""}
                        autocomplete="off"
                        required
                        class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
                    />
                </div>

                <div class="mb-3">
                    <label
                        for="lastname"
                        class="block text-sm font-semibold mb-1"
                    >
                        {m.invitations_lastname_label()}
                    </label>
                    <input
                        type="text"
                        id="lastname"
                        name="lastname"
                        value={form?.values?.lastname ?? ""}
                        autocomplete="off"
                        required
                        class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
                    />
                </div>

                <div class="mb-3">
                    <label
                        for="email"
                        class="block text-sm font-semibold mb-1"
                    >
                        {m.invitations_email_label()}
                        <span class="font-normal text-gray-500">{m.invitations_email_optional()}</span>
                    </label>
                    <input
                        type="email"
                        id="email"
                        name="email"
                        autocomplete="off"
                        bind:value={email}
                        class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
                    />
                    {#if email.trim() !== "" && data.mailAvailable}
                        <label class="flex items-center gap-1.5 text-xs text-gray-600 mt-1">
                            <input
                                type="checkbox"
                                name="send_email"
                                checked={form?.values?.sendEmail}
                            />
                            {m.invitations_send_email()}
                        </label>
                    {:else if email.trim() !== "" && !data.mailAvailable}
                        <p class="text-xs text-gray-500 mt-1">{m.invitations_mail_unavailable_hint()}</p>
                    {/if}
                </div>

                <div class="mb-3">
                    <label
                        for="phone"
                        class="block text-sm font-semibold mb-1"
                    >
                        {m.invitations_phone_label()}
                        <span class="font-normal text-gray-500">{m.invitations_phone_optional()}</span>
                    </label>
                    <input
                        type="text"
                        id="phone"
                        name="phone"
                        value={form?.values?.phone ?? ""}
                        autocomplete="off"
                        class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
                    />
                </div>

                <div class="mb-3">
                    <label
                        for="locale"
                        class="block text-sm font-semibold mb-1"
                    >
                        {m.invitations_locale_label()}
                    </label>
                    <select
                        id="locale"
                        name="locale"
                        bind:value={inviteeLocale}
                        class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
                    >
                        {#each locales as availableLocale (availableLocale)}
                            <option value={availableLocale}>{localeLabels[availableLocale]}</option>
                        {/each}
                    </select>
                    <p class="text-xs text-gray-500 mt-1">{m.invitations_locale_hint()}</p>
                </div>

                <div class="mb-3">
                    <label
                        for="granted_quota_mode"
                        class="block text-sm font-semibold mb-1"
                    >
                        {m.invitations_granted_quota_label()}
                    </label>
                    <select
                        id="granted_quota_mode"
                        name="granted_quota_mode"
                        bind:value={grantedMode}
                        class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
                    >
                        <option value="none">{m.invitations_granted_none()}</option>
                        <option value="limited">{m.invitations_granted_limited()}</option>
                        {#if data.me.unlimited}
                            <option value="unlimited">{m.invitations_granted_unlimited()}</option>
                        {/if}
                    </select>
                    {#if grantedMode === "limited"}
                        <div class="flex items-center gap-2 mt-2">
                            <label
                                for="granted_quota_count"
                                class="text-xs text-gray-600"
                            >
                                {m.invitations_granted_count_label()}
                            </label>
                            <input
                                type="number"
                                id="granted_quota_count"
                                name="granted_quota_count"
                                value={form?.values?.count ?? ""}
                                min="1"
                                max={data.me.unlimited ? undefined : data.me.quota}
                                required
                                class="w-24 px-2 py-1 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white"
                            />
                        </div>
                        {#if !data.me.unlimited}
                            <p class="text-xs text-gray-500 mt-1">
                                {m.invitations_granted_max_hint({ max: data.me.quota })}
                            </p>
                        {/if}
                    {/if}
                </div>

                <div class="mt-4">
                    <button
                        type="submit"
                        class="px-4 py-1.5 rounded-sm text-sm font-semibold cursor-pointer border border-blue-600 bg-blue-600 text-white hover:bg-blue-700 hover:border-blue-700"
                    >
                        {m.invitations_create_button()}
                    </button>
                </div>
            </form>
        {/if}
    </div>

    <div class="mb-9">
        <h2 class="text-sm font-bold uppercase tracking-wider text-gray-500 mb-3 pb-1.5 border-b border-gray-300">
            {m.invitations_list_section()}
        </h2>

        {#if data.invitations.length === 0}
            <p class="text-sm text-gray-500 italic">{m.invitations_list_empty()}</p>
        {:else}
            <ul class="flex flex-col gap-2.5 list-none p-0 m-0">
                {#each data.invitations as invitation (invitation.id)}
                    <li class="border border-gray-200 rounded-md bg-white px-3.5 py-3">
                        <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                            <div class="min-w-0">
                                <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                    <span class="text-sm font-semibold text-gray-900">
                                        {invitation.firstname}
                                        {invitation.lastname}
                                    </span>
                                    <span
                                        class="inline-flex items-center gap-1 text-xs font-semibold {statusClass(
                                            invitation.status,
                                        )}"
                                    >
                                        <span
                                            class="inline-block w-1.5 h-1.5 rounded-full {statusDotClass(
                                                invitation.status,
                                            )}"
                                        ></span>
                                        {statusLabel(invitation.status)}
                                    </span>
                                    {#if invitation.accepted_display_name}
                                        <span class="text-xs text-gray-500">
                                            · {invitation.accepted_display_name}
                                        </span>
                                    {/if}
                                </div>

                                <div class="mt-1 text-xs text-gray-500">
                                    {#if invitation.email}
                                        {invitation.email}
                                    {/if}
                                    {#if invitation.email && invitation.phone}
                                        <span class="mx-1 text-gray-300">·</span>
                                    {/if}
                                    {#if invitation.phone}
                                        {invitation.phone}
                                    {/if}
                                    {#if (invitation.email || invitation.phone) && invitation.locale}
                                        <span class="mx-1 text-gray-300">·</span>
                                    {/if}
                                    {#if invitation.locale}
                                        {localeLabels[invitation.locale]}
                                    {/if}
                                    {#if !invitation.email && !invitation.phone && !invitation.locale}
                                        —
                                    {/if}
                                </div>

                                <div class="mt-1 text-xs text-gray-500">
                                    {m.invitations_created_on({
                                        date: new Date(invitation.created_at).toLocaleDateString(),
                                    })}
                                    <span class="mx-1 text-gray-300">·</span>
                                    {m.invitations_expires_on({
                                        date: new Date(invitation.expires_at).toLocaleDateString(),
                                    })}
                                </div>

                                <div class="mt-1 text-xs text-gray-500">
                                    {#if (invitation.email_sends?.length ?? 0) > 0}
                                        <div>{m.invitations_emails_sent_label()}</div>
                                        {#each invitation.email_sends as sentAt, index (index)}
                                            <div>{formatSendDate(sentAt)}</div>
                                        {/each}
                                    {:else}
                                        <div>{m.invitations_no_email_sent()}</div>
                                    {/if}
                                </div>

                                <div class="mt-1.5 text-xs font-medium text-gray-700">
                                    {#if invitation.accepted_user}
                                        {m.invitations_sent({ count: invitation.accepted_user.used })}
                                        <span class="mx-1 text-gray-300">·</span>
                                        {#if invitation.accepted_user.unlimited}
                                            {m.invitations_remaining_unlimited()}
                                        {:else if invitation.accepted_user.quota === 0}
                                            {m.invitations_granted_none()}
                                        {:else}
                                            {m.invitations_remaining({
                                                remaining: invitation.accepted_user.remaining,
                                                quota: invitation.accepted_user.quota,
                                            })}
                                        {/if}
                                    {:else}
                                        {m.invitations_pending_rights({
                                            rights: rightsLabel(invitation.granted_invitation_quota),
                                        })}
                                        <span class="mx-1 text-gray-300">·</span>
                                        {m.invitations_no_account_yet()}
                                    {/if}
                                </div>
                            </div>

                            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 shrink-0 sm:justify-end">
                                {#if invitation.status === "pending"}
                                    <CopyLinkButton link={invitation.link} />
                                    {#if invitation.email}
                                        <form
                                            method="POST"
                                            action="?/resend"
                                            class="inline"
                                        >
                                            <input
                                                type="hidden"
                                                name="id"
                                                value={invitation.id}
                                            />
                                            <button
                                                type="submit"
                                                class="text-xs text-blue-600 bg-transparent border-none cursor-pointer hover:underline"
                                            >
                                                {m.invitations_resend()}
                                            </button>
                                        </form>
                                    {/if}
                                    <form
                                        method="POST"
                                        action="?/revoke"
                                        class="inline"
                                        onsubmit={confirmRevoke}
                                    >
                                        <input
                                            type="hidden"
                                            name="id"
                                            value={invitation.id}
                                        />
                                        <button
                                            type="submit"
                                            class="text-xs text-red-600 bg-transparent border-none cursor-pointer hover:underline"
                                        >
                                            {m.invitations_revoke()}
                                        </button>
                                    </form>
                                {:else if invitation.status === "expired"}
                                    <form
                                        method="POST"
                                        action="?/revoke"
                                        class="inline"
                                        onsubmit={confirmRevoke}
                                    >
                                        <input
                                            type="hidden"
                                            name="id"
                                            value={invitation.id}
                                        />
                                        <button
                                            type="submit"
                                            class="text-xs text-red-600 bg-transparent border-none cursor-pointer hover:underline"
                                        >
                                            {m.invitations_revoke()}
                                        </button>
                                    </form>
                                {:else}
                                    <span class="text-xs text-gray-400">—</span>
                                {/if}
                            </div>
                        </div>
                    </li>
                {/each}
            </ul>
        {/if}
    </div>

    <div>
        <h2 class="text-sm font-bold uppercase tracking-wider text-gray-500 mb-3 pb-1.5 border-b border-gray-300">
            {m.invitations_tree_section()}
        </h2>
        <InvitationTree nodes={data.tree} />
    </div>
</main>
