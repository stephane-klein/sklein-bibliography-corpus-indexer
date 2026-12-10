import { redirect } from "@sveltejs/kit";

import { homePagePath } from "#lib/shared/home-page.js";

export function load(event) {
    if (event.locals.user) {
        throw redirect(302, homePagePath(event.locals.user.home_page));
    }
}
