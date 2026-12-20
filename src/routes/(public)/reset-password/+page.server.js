import { dev } from "$app/env";
import { fail } from "@sveltejs/kit";
import { getAppOrigin } from "#lib/server/app-origin.js";
import { createPasswordResetToken } from "#lib/server/auth/index.js";
import { isMailAvailable } from "#lib/server/email/mailer.js";
import { enqueueJob } from "#lib/server/jobs/enqueue.js";
import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { renderEmail } from "#lib/server/email/index.js";

export const actions = {
    default: async ({ request }) => {
        const data = await request.formData();
        const email = data.get("email");

        if (!email) {
            return fail(400, { error: "Email is required." });
        }

        if (!isMailAvailable()) {
            return { mail_unavailable: true };
        }

        const token = await createPasswordResetToken(email);

        if (!token) {
            return { sent: true, email };
        }

        const resetLink = `${getAppOrigin()}/change-password?token=${token}`;

        try {
            const [userLocale] = await sql`SELECT locale FROM users WHERE email = ${email}`;
            const { subject, text } = renderEmail("reset-password", {
                link: resetLink,
                locale: userLocale?.locale || "en",
            });
            await enqueueJob("email.send", {}, { transientPayload: { to: email, subject, text } });
            logger.info({ email }, "Password reset email queued");
        } catch (err) {
            logger.error({ err, email }, "Failed to queue password reset email");
            return fail(500, { error: "Failed to send reset email. Please try again later." });
        }

        return dev ? { sent: true, email, resetLink } : { sent: true, email };
    },
};
