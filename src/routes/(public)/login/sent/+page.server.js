import { fail, redirect } from "@sveltejs/kit";
import { startUserSession } from "#lib/server/auth/index.js";
import { consumePostLoginReturn } from "#lib/server/auth/post-login-return.js";
import {
    forgetLoginCodeEmail,
    isLoginCodeEnabled,
    isValidLoginCodeFormat,
    normalizeLoginCode,
    readLoginCodeEmail,
    rememberLoginCodeEmail,
    verifyLoginCode,
} from "#lib/server/auth/login-code.js";
import { clearLoginAttempts, isLoginThrottled, registerLoginAttempt } from "#lib/server/auth/rate-limit.js";
import { sendSignInEmail } from "../_send-sign-in-email.js";

export function load({ cookies }) {
    if (!isLoginCodeEnabled()) {
        throw redirect(302, "/login");
    }

    const email = readLoginCodeEmail(cookies);

    if (!email) {
        throw redirect(302, "/login");
    }

    return { email };
}

export const actions = {
    verify: async ({ request, cookies, getClientAddress }) => {
        if (!isLoginCodeEnabled()) {
            return fail(404, { codeError: "unavailable" });
        }

        const email = readLoginCodeEmail(cookies);

        if (!email) {
            throw redirect(302, "/login");
        }

        const data = await request.formData();
        const code = normalizeLoginCode(data.get("code"));

        if (!isValidLoginCodeFormat(code)) {
            return fail(400, { codeError: "invalid" });
        }

        const ip = getClientAddress();

        if (await isLoginThrottled({ ip, email, action: "login_code" })) {
            return fail(429, { codeError: "throttled" });
        }

        const user = await verifyLoginCode(email, code);

        if (!user) {
            await registerLoginAttempt({ ip, email, action: "login_code", success: false });
            return fail(400, { codeError: "invalid" });
        }

        await clearLoginAttempts({ ip, email });
        await startUserSession(cookies, { id: user.userId, locale: user.locale });
        forgetLoginCodeEmail(cookies);

        throw redirect(302, consumePostLoginReturn(cookies));
    },

    resend: async ({ cookies, getClientAddress }) => {
        if (!isLoginCodeEnabled()) {
            return fail(404, { codeError: "unavailable" });
        }

        const email = readLoginCodeEmail(cookies);

        if (!email) {
            throw redirect(302, "/login");
        }

        const result = await sendSignInEmail({ email, ip: getClientAddress() });

        if (result.status === "throttled") {
            return fail(429, { codeError: "throttled" });
        }

        if (result.status === "unavailable") {
            return fail(503, { codeError: "unavailable" });
        }

        rememberLoginCodeEmail(cookies, email);

        return { resent: true };
    },
};
