import { logger } from "#lib/server/logger.js";
import { refreshPagesCache } from "#lib/server/pages.js";
import { problem } from "#lib/server/problem.js";
import { requireAdminToken } from "../../../_helpers.js";

export async function POST(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    try {
        const entry = await refreshPagesCache();

        logger.info(
            {
                pageCount: entry.pages.length,
                slideshowCount: entry.slideshows.length,
                loadedAt: entry.loadedAt,
            },
            "Instance content cache refreshed",
        );

        return Response.json({
            data: {
                page_count: entry.pages.length,
                slideshow_count: entry.slideshows.length,
                loaded_at: new Date(entry.loadedAt).toISOString(),
            },
            _links: {
                self: { href: "/api/v1/admin/pages/cache/refresh" },
            },
        });
    } catch (err) {
        logger.error({ err }, "Could not refresh the instance content cache");

        return problem(503, "Object storage is unavailable", event.request.url);
    }
}
