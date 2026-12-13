import { redirect, fail } from "@sveltejs/kit";
import { generateId, hashPassword, startUserSession } from "#lib/server/auth/index.js";
import { consumePostLoginReturn } from "#lib/server/auth/post-login-return.js";
import { sql } from "#lib/server/pg.js";
import { isSignupEnabled } from "#lib/server/auth/signup.js";

export const actions = {
    default: async ({ request, cookies }) => {
        if (!isSignupEnabled()) {
            return fail(403, { signupClosed: true });
        }

        const data = await request.formData();
        const email = data.get("email");
        const displayName = data.get("display-name");
        const password = data.get("password");

        if (!email || !password) {
            return fail(400, { error: "Email and password are required." });
        }

        if (password.length < 12) {
            return fail(400, { error: "Password must be at least 12 characters." });
        }

        const [existing] = await sql`SELECT id FROM users WHERE email = ${email}`;

        if (existing) {
            return fail(400, { error: "An account with this email already exists." });
        }

        const id = generateId();
        const passwordHash = await hashPassword(password);
        const name = displayName || email;

        await sql`INSERT INTO users (id, email, display_name, password_hash, consent_welcome_completed_at)
                  VALUES (${id}, ${email}, ${name}, ${passwordHash}, NULL)`;

        await startUserSession(cookies, { id, locale: null });

        throw redirect(303, consumePostLoginReturn(cookies));
    },
};
