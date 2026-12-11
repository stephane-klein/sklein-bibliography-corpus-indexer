import { error } from "@sveltejs/kit";
import { getLocale } from "#lib/paraglide/runtime.js";
import { logger } from "#lib/server/logger.js";
import { renderMarkdown } from "#lib/server/markdown.js";
import { findSlideshow } from "#lib/server/pages.js";
import { splitSlides } from "#lib/server/split-slides.js";
import { safeReturnPath } from "#lib/shared/return-path.js";

export async function load({ params, locals, url }) {
    const locale = getLocale();
    let slideshow;

    try {
        slideshow = await findSlideshow(params.slug, locale);
    } catch (err) {
        logger.error({ err, slug: params.slug }, "Could not read an instance slideshow");
        throw error(503, "Object storage is unavailable");
    }

    if (!slideshow) {
        throw error(404, "Slideshow not found");
    }

    if (slideshow.visibility === "authenticated" && !locals.user) {
        throw error(403, "The slideshow requires a signed-in user");
    }

    const sources = splitSlides(slideshow.body);

    if (sources.length === 0) {
        throw error(404, "Slideshow not found");
    }

    const fallback = slideshow.page ? `/${slideshow.page}/` : "/";
    const returnUrl = safeReturnPath(slideshow.returnUrl ?? url.searchParams.get("return"), fallback);

    return {
        slideshow: {
            slug: slideshow.slug,
            title: slideshow.title,
            lang: slideshow.lang,
        },
        slides: sources.map((source) => ({ html: renderMarkdown(source, { anchors: false }) })),
        returnUrl,
    };
}
