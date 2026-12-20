import { getAppOrigin } from "#lib/server/app-origin.js";
import { createMagicLoginToken } from "#lib/server/auth/index.js";
import { createLoginCode, isLoginCodeEnabled } from "#lib/server/auth/login-code.js";
import { isLoginThrottled, registerLoginAttempt } from "#lib/server/auth/rate-limit.js";
import { renderEmail } from "#lib/server/email/index.js";
import { isMailAvailable } from "#lib/server/email/mailer.js";
import { enqueueJob } from "#lib/server/jobs/enqueue.js";
import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";

// Sends the sign-in email. When LOGIN_CODE_ENABLED is true, the email also
// contains a 6-digit code so the user can sign in from another device.
export async function sendSignInEmail({ email, ip }) {
    const mode = isLoginCodeEnabled() ? "login_code" : "magic_link";

    if (await isLoginThrottled({ ip, email, action: "magic_link" })) {
        return { status: "throttled" };
    }

    if (mode === "login_code" && (await isLoginThrottled({ ip, email, action: "login_code" }))) {
        return { status: "throttled" };
    }

    if (!isMailAvailable()) {
        return { status: "unavailable" };
    }

    const rawMagicToken = await createMagicLoginToken(email);
    const loginCode = mode === "login_code" ? await createLoginCode(email) : null;

    if (!rawMagicToken || (mode === "login_code" && !loginCode)) {
        // Unknown or inactive account: same response, no email.
        return { status: "sent", mode };
    }

    const link = `${getAppOrigin()}/magic-login/callback?token=${rawMagicToken}`;
    const [user] = await sql`SELECT locale FROM users WHERE email = ${email}`;
    const locale = loginCode?.locale ?? user?.locale ?? "en";

    const { subject, text } =
        mode === "login_code"
            ? renderEmail("magic-link-code", { code: loginCode.code, link, locale })
            : renderEmail("magic-link", { link, locale });

    // Queue the email so existing and unknown accounts get the same response
    // time, and never surface SMTP failures.
    try {
        await enqueueJob("email.send", {}, { transientPayload: { to: email, subject, text } });
        logger.info({ email }, "Sign-in email queued");
        await registerLoginAttempt({ ip, email, action: "magic_link", success: true });
    } catch (err) {
        logger.error({ err, email }, "Failed to queue sign-in email");
        await registerLoginAttempt({ ip, email, action: "magic_link", success: false });
    }

    return { status: "sent", mode };
}
