import { fail, redirect } from "@sveltejs/kit";

import { getLocale } from "#lib/paraglide/runtime.js";
import { createApiToken } from "#lib/server/auth/index.js";
import { sql } from "#lib/server/pg.js";
import { formatDay } from "#lib/shared/format-day.js";

function formatMoment(value, locale) {
    if (!value) return null;

    return new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Europe/Paris",
    }).format(new Date(value));
}

export async function load(event) {
    // Layout and page loads run in parallel; the (private) layout redirect is
    // not guaranteed to have run before this loader.
    if (!event.locals.user) {
        throw redirect(302, "/login");
    }

    // One round-trip for the collections and the MCP onboarding state; see
    // ADR 003. All arguments must use PostgreSQL's named form, which a tagged
    // template cannot express.
    const [row] = await sql.unsafe("SELECT get_welcome_page_data(_user_id => $1::text) AS data", [
        event.locals.user.id,
    ]);

    const locale = getLocale();
    const endpoint = `${event.url.origin}/mcp/readonly/`;
    const data = row.data;

    return {
        userName: event.locals.user.display_name,
        endpoint,
        collections: data.collections.map((collection) => ({
            ...collection,
            updated_label: formatDay(collection.updated_at, locale),
        })),
        mcp: {
            ...data.mcp,
            latest_token_created_label: formatMoment(data.mcp.latest_token_created_at, locale),
            token_last_used_label: formatMoment(data.mcp.token_last_used, locale),
            latest_oauth_created_label: formatMoment(data.mcp.latest_oauth_created_at, locale),
            oauth_last_used_label: formatMoment(data.mcp.oauth_last_used, locale),
        },
    };
}

export const actions = {
    createToken: async ({ request, locals }) => {
        const user = locals.user;
        if (!user) return fail(401);

        const data = await request.formData();
        const name = data.get("name")?.trim();
        const expiresInDaysRaw = data.get("expiresInDays");

        if (!name) {
            return fail(400, { errorKey: "name_required" });
        }

        if (expiresInDaysRaw && (!Number.isInteger(Number(expiresInDaysRaw)) || Number(expiresInDaysRaw) <= 0)) {
            return fail(400, { errorKey: "expiration_invalid" });
        }

        const expiresInDays = expiresInDaysRaw ? Number(expiresInDaysRaw) : null;

        try {
            const token = await createApiToken(user.id, name, expiresInDays);

            return { created: true, raw: token.raw, name: token.name };
        } catch (err) {
            // The unique index on (user_id, name) also protects against two
            // concurrent submissions.
            if (err.code === "23505") return fail(409, { errorKey: "name_taken" });
            throw err;
        }
    },
};
