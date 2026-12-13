import { redirect } from "@sveltejs/kit";
import { hashToken, startUserSession } from "#lib/server/auth/index.js";
import { forgetLoginCodeEmail } from "#lib/server/auth/login-code.js";
import { consumePostLoginReturn } from "#lib/server/auth/post-login-return.js";
import { sql } from "#lib/server/pg.js";

export async function load({ url, cookies }) {
    const raw = url.searchParams.get("token");

    if (!raw) {
        return { invalid: true };
    }

    const [user] = await sql`
        WITH consumed AS (
            UPDATE magic_link_tokens
            SET used = TRUE
            WHERE token_hash = ${await hashToken(raw)}
              AND used = FALSE
              AND expires_at > now()
            RETURNING user_id
        )
        SELECT u.id AS user_id, u.is_active, u.locale
        FROM consumed c
        JOIN users u ON u.id = c.user_id
    `;

    if (!user?.is_active) {
        return { invalid: true };
    }

    await startUserSession(cookies, { id: user.user_id, locale: user.locale });

    forgetLoginCodeEmail(cookies);

    throw redirect(302, consumePostLoginReturn(cookies));
}
