import { fail, redirect } from "@sveltejs/kit";
import { equalizePasswordCheckTiming, startUserSession, verifyPassword } from "#lib/server/auth/index.js";
import { isLoginCodeEnabled, rememberLoginCodeEmail } from "#lib/server/auth/login-code.js";
import { consumePostLoginReturn } from "#lib/server/auth/post-login-return.js";
import { isAutheliaConfigured } from "#lib/server/auth/oidc.js";
import { clearLoginAttempts, isLoginThrottled, registerLoginAttempt } from "#lib/server/auth/rate-limit.js";
import { sql } from "#lib/server/pg.js";
import { sendSignInEmail } from "./_send-sign-in-email.js";

const THROTTLE_MESSAGE = "Too many sign-in attempts. Please try again later.";

// A single generic message for every failure path so attackers cannot
// enumerate valid accounts by distinguishing the responses.
const GENERIC_ERROR = "Invalid email or password or account deactivated.";

export function load() {
    return {
        autheliaEnabled: isAutheliaConfigured,
        loginCodeEnabled: isLoginCodeEnabled(),
    };
}

export const actions = {
    signIn: async ({ request, cookies, getClientAddress }) => {
        const data = await request.formData();
        const email = data.get("email");
        const password = data.get("password");

        if (!email || !password) {
            return fail(400, { error: "Email and password are required." });
        }

        const ip = getClientAddress();

        if (await isLoginThrottled({ ip, email, action: "password" })) {
            return fail(429, { error: THROTTLE_MESSAGE });
        }

        const [user] =
            await sql`SELECT id, email, display_name, password_hash, locale, is_active FROM users WHERE email = ${email}`;

        if (!user || !user.password_hash) {
            // Equalize response time: run a real argon2 verification against a
            // dummy hash so unknown accounts are indistinguishable from a
            // wrong-password attempt on an existing account.
            await equalizePasswordCheckTiming(password);
            await registerLoginAttempt({ ip, email, action: "password", success: false });
            return fail(400, { error: GENERIC_ERROR });
        }

        if (!user.is_active) {
            await equalizePasswordCheckTiming(password);
            await registerLoginAttempt({ ip, email, action: "password", success: false });
            return fail(400, { error: GENERIC_ERROR });
        }

        const valid = await verifyPassword(user.password_hash, password);

        if (!valid) {
            await registerLoginAttempt({ ip, email, action: "password", success: false });
            return fail(400, { error: GENERIC_ERROR });
        }

        await clearLoginAttempts({ ip, email });
        await startUserSession(cookies, user);

        throw redirect(302, consumePostLoginReturn(cookies));
    },

    sendSignInEmail: async ({ request, cookies, getClientAddress }) => {
        const data = await request.formData();
        const email = data.get("email");

        if (!email) {
            return fail(400, { signInEmailError: "email_required" });
        }

        const result = await sendSignInEmail({ email, ip: getClientAddress() });

        if (result.status === "throttled") {
            return fail(429, { signInEmailError: "throttled" });
        }

        if (result.status === "unavailable") {
            return { signInEmailUnavailable: true };
        }

        if (result.mode === "login_code") {
            rememberLoginCodeEmail(cookies, email);
            throw redirect(302, "/login/sent");
        }

        throw redirect(302, "/magic-link/sent?email=" + encodeURIComponent(email));
    },
};
