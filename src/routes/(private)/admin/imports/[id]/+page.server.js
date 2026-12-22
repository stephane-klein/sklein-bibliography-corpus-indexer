import { error } from "@sveltejs/kit";

const IMPORT_ID = /^[1-9][0-9]*$/;

export async function load({ params, locals }) {
    if (locals.user?.is_admin !== true) {
        error(403, "Forbidden");
    }

    if (!IMPORT_ID.test(params.id)) {
        error(404, "Import not found");
    }

    return { importId: params.id };
}
