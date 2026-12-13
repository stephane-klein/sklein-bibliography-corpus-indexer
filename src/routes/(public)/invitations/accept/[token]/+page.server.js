import { error, fail, redirect } from "@sveltejs/kit";
import { email as emailSchema, pipe, safeParse, string } from "valibot";
import { isLocale } from "#lib/paraglide/runtime.js";
import { generateId, hashPassword, startUserSession } from "#lib/server/auth/index.js";
import { consumePostLoginReturn } from "#lib/server/auth/post-login-return.js";
import { isInvitationsEnabled } from "#lib/server/invitations.js";
import { sql } from "#lib/server/pg.js";

const emailPattern = pipe(string(), emailSchema());

function failureStatus(reason) {
    if (reason === "email_taken" || reason === "accepted") return 409;
    if (reason === "expired" || reason === "revoked" || reason === "rejected") return 410;
    return 400;
}

export async function load(event) {
    if (!isInvitationsEnabled()) throw error(404, "Not Found");

    const [row] = await sql.unsafe(`SELECT get_invitation_accept_page_data(_token => $1::text) AS data`, [
        event.params.token,
    ]);

    return { invitation: row.data };
}

export const actions = {
    default: async ({ request, params, cookies }) => {
        if (!isInvitationsEnabled()) {
            return fail(404, { errorKey: "invalid_token" });
        }

        const data = await request.formData();
        const email = data.get("email")?.trim() ?? "";
        const displayName = data.get("display-name")?.trim() ?? "";
        const password = data.get("password") ?? "";
        const confirm = data.get("confirm") ?? "";
        const locale = data.get("locale") ?? "";
        const failWithLocale = (status, errorKey) => fail(status, { errorKey, locale });

        if (!isLocale(locale)) {
            return fail(400, { errorKey: "invalid_locale" });
        }

        if (!displayName) {
            return failWithLocale(400, "display_name_required");
        }

        if (!email) {
            return failWithLocale(400, "email_required");
        }

        if (!safeParse(emailPattern, email).success) {
            return failWithLocale(400, "invalid_email");
        }

        if (password && password.length < 12) {
            return failWithLocale(400, "password_too_short");
        }

        if (password !== confirm) {
            return failWithLocale(400, "password_mismatch");
        }

        const passwordHash = password ? await hashPassword(password) : null;

        const [row] = await sql.unsafe(
            `SELECT accept_invitation(
                _token => $1::text,
                _user_id => $2::text,
                _email => $3::text,
                _display_name => $4::text,
                _password_hash => $5::text,
                _locale => $6::text
            ) AS data`,
            [params.token, generateId(), email, displayName, passwordHash, locale],
        );

        if (!row.data.ok) {
            const reason = row.data.reason;
            return failWithLocale(failureStatus(reason), reason);
        }

        await startUserSession(cookies, { id: row.data.user.id, locale: row.data.user.locale });

        throw redirect(303, consumePostLoginReturn(cookies));
    },
};
