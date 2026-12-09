import { isSignupEnabled } from "#lib/server/auth/signup.js";
import { logger } from "#lib/server/logger.js";
import { listFooterPages } from "#lib/server/pages.js";
import { getLocale } from "#lib/paraglide/runtime.js";
import { DOCUMENTS_DENSITY_COOKIE, DOCUMENTS_DENSITY_DENSE } from "#lib/shared/documents-density.js";

export async function load(event) {
    const footerPages = await listFooterPages(getLocale()).catch((err) => {
        logger.warn({ err }, "Could not load the footer pages");
        return [];
    });

    return {
        user: event.locals.user,
        signupEnabled: isSignupEnabled(),
        footerPages,
        dense: event.cookies.get(DOCUMENTS_DENSITY_COOKIE) === DOCUMENTS_DENSITY_DENSE,
    };
}
