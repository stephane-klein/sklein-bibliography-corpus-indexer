import { error, fail } from "@sveltejs/kit";

import { throwGeneratedError } from "#lib/server/error-generation.js";
import { isRustrakConfigured } from "#lib/shared/rustrak.js";

export async function load(event) {
    // The admin layout refuses non-admins on GET. The page keeps its own
    // check because the load is the page's contract.
    if (event.locals.user?.is_admin !== true) {
        throw error(403, "Forbidden");
    }

    return {
        errorTrackingConfigured: isRustrakConfigured(process.env.PUBLIC_RUSTRAK_DSN),
    };
}

export const actions = {
    generateError: async ({ locals }) => {
        if (locals.user?.is_admin !== true) {
            return fail(403, { errorKey: "forbidden" });
        }

        throwGeneratedError();
    },
};
