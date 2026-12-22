import { enqueueJob } from "#lib/server/jobs/enqueue.js";
import { logger } from "#lib/server/logger.js";
import { problem } from "#lib/server/problem.js";
import { requireAdminToken } from "../../_helpers.js";

export async function POST(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    try {
        const job = await enqueueJob("pricing.refresh", {});
        logger.info({ jobId: job.id }, "Model price refresh queued");

        return Response.json({
            data: { jobId: job.id },
            _links: {
                self: { href: "/api/v1/admin/model-prices/refresh" },
            },
        });
    } catch (err) {
        logger.error({ err }, "Failed to queue model price refresh");

        return problem(500, `Failed to queue model price refresh: ${err.message}`, event.request.url);
    }
}
