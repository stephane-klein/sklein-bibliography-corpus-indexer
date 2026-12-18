import { error } from "@sveltejs/kit";
import { getLocale } from "#lib/paraglide/runtime.js";
import { formatDay } from "#lib/shared/format-day.js";
import { logger } from "#lib/server/logger.js";
import { findPage } from "#lib/server/pages.js";

export async function load({ params, locals }) {
    const locale = getLocale();
    let page;

    try {
        page = await findPage(params.slug, locale);
    } catch (err) {
        logger.error({ err, slug: params.slug }, "Could not read an instance page");
        throw error(503, "Object storage is unavailable");
    }

    if (!page) {
        throw error(404, "Page not found");
    }

    if (page.visibility === "authenticated" && !locals.user) {
        throw error(403, "The page requires a signed-in user");
    }

    return {
        page: {
            title: page.title,
            lang: page.lang,
            html: page.html,
            slides: page.slides,
            author: page.author,
            publishedLabel: page.publishedAt === null ? null : formatDay(page.publishedAt, locale),
            readingMinutes: page.readingMinutes,
            toc: page.toc,
        },
    };
}
