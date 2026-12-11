import { error } from "@sveltejs/kit";

// A form POST does not rely on this load, so each action repeats the check.
export async function load(event) {
    if (event.locals.user?.is_admin !== true) {
        throw error(403, "Forbidden");
    }
}
