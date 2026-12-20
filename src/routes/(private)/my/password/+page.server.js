import { fail } from "@sveltejs/kit";
import { getAppOrigin } from "#lib/server/app-origin.js";
import { createPasswordResetToken, hashPassword, verifyPassword } from "#lib/server/auth/index.js";
import { renderEmail } from "#lib/server/email/index.js";
import { isMailAvailable } from "#lib/server/email/mailer.js";
import { enqueueJob } from "#lib/server/jobs/enqueue.js";
import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";

export async function load({ locals }) {
    const [stored] = await sql`SELECT password_hash FROM users WHERE id = ${locals.user.id}`;
    return { hasPassword: Boolean(stored?.password_hash), email: locals.user.email };
}

export const actions = {
    changePassword: async ({ request, locals }) => {
        const user = locals.user;
        if (!user) return fail(401);

        const data = await request.formData();
        const currentPassword = data.get("current-password");
        const newPassword = data.get("new-password");
        const confirm = data.get("confirm");

        if (!newPassword || !confirm) {
            return fail(400, { error: "New password and confirmation are required." });
        }

        if (newPassword.length < 12) {
            return fail(400, { error: "New password must be at least 12 characters." });
        }

        if (newPassword !== confirm) {
            return fail(400, { error: "New passwords do not match." });
        }

        const [stored] = await sql`SELECT password_hash FROM users WHERE id = ${user.id}`;

        if (stored?.password_hash) {
            if (!currentPassword) {
                return fail(400, { error: "Current password is required." });
            }

            const valid = await verifyPassword(stored.password_hash, currentPassword);

            if (!valid) {
                return fail(400, { error: "Current password is incorrect." });
            }
        }

        const passwordHash = await hashPassword(newPassword);

        await sql`UPDATE users SET password_hash = ${passwordHash} WHERE id = ${user.id}`;

        return { saved: true };
    },

    sendResetLink: async ({ locals }) => {
        const user = locals.user;
        if (!user) return fail(401);

        if (!isMailAvailable()) {
            return { mail_unavailable: true };
        }

        const token = await createPasswordResetToken(user.email);
        if (!token) {
            return { resetSent: true };
        }

        const resetLink = `${getAppOrigin()}/change-password?token=${token}`;

        try {
            const { subject, text } = renderEmail("reset-password", {
                link: resetLink,
                locale: user.locale || "en",
            });
            await enqueueJob("email.send", {}, { transientPayload: { to: user.email, subject, text } });
            logger.info({ email: user.email }, "Password reset email queued");
        } catch (err) {
            logger.error({ err, email: user.email }, "Failed to queue password reset email");
            return fail(500, { resetError: "Failed to send reset email. Please try again later." });
        }

        return { resetSent: true };
    },
};
