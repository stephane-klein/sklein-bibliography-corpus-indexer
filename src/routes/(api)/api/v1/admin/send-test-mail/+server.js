import { email, pipe, safeParse, string } from "valibot";
import { isMailAvailable } from "#lib/server/email/mailer.js";
import { enqueueJob } from "#lib/server/jobs/enqueue.js";
import { logger } from "#lib/server/logger.js";
import { problem } from "#lib/server/problem.js";
import { requireAdminToken } from "../_helpers.js";

const TEST_EMAIL_TO = process.env.TEST_EMAIL_TO;
const SUBJECT = "Test email from Sklein Bibliography Corpus Indexer";
const TEXT = "This is a test email sent from Sklein Bibliography Corpus Indexer.";

export async function POST(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const body = await event.request.json().catch(() => ({}));
    const to = body.to || TEST_EMAIL_TO;

    if (!safeParse(pipe(string(), email()), to).success) {
        return problem(
            400,
            "A valid 'to' email address is required — set TEST_EMAIL_TO env or provide 'to' in the request body",
            event.request.url,
        );
    }

    if (!isMailAvailable()) {
        return problem(500, "SMTP is not configured", event.request.url);
    }

    try {
        const job = await enqueueJob("email.send", {}, { transientPayload: { to, subject: SUBJECT, text: TEXT } });
        logger.info({ jobId: job.id, to, subject: SUBJECT }, "Test email queued");
        return Response.json({
            data: { jobId: job.id, to, subject: SUBJECT },
            _links: { self: { href: "/api/v1/admin/send-test-mail" } },
        });
    } catch (err) {
        logger.error({ err, to }, "Failed to queue test email");
        return problem(500, `Failed to queue test email: ${err.message}`, event.request.url);
    }
}
