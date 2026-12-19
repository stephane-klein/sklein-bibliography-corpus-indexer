import { fail, redirect } from "@sveltejs/kit";

import { getLocale } from "#lib/paraglide/runtime.js";
import { getOAuthConnectionsPageData, revokeOAuthGrant } from "#lib/server/oauth/store.js";

function formatMoment(value, locale) {
    if (!value) return null;

    return new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Europe/Paris",
    }).format(new Date(value));
}

export async function load(event) {
    const user = event.locals.user;

    if (!user) {
        throw redirect(302, "/login");
    }

    const data = await getOAuthConnectionsPageData(user.id);
    const locale = getLocale();

    return {
        grants: data.grants.map((grant) => ({
            ...grant,
            created_label: formatMoment(grant.created_at, locale),
            last_used_label: formatMoment(grant.last_used_at, locale),
        })),
    };
}

export const actions = {
    revoke: async ({ request, locals }) => {
        const user = locals.user;

        if (!user) {
            return fail(401);
        }

        const data = await request.formData();
        const grantId = data.get("id");

        if (!grantId) {
            return fail(400, { errorKey: "grant_required" });
        }

        const revoked = await revokeOAuthGrant({ grantId, userId: user.id });

        if (!revoked) {
            return fail(404, { errorKey: "grant_not_found" });
        }

        return { revoked: true };
    },
};
