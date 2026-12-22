import { error } from "@sveltejs/kit";
import { getRequestEvent } from "$app/server";

export function requireAdminSession() {
    const { locals } = getRequestEvent();

    if (!locals.user) {
        error(401, "Authentication required");
    }

    if (locals.user.is_admin !== true) {
        error(403, "Forbidden");
    }

    return locals.user;
}
