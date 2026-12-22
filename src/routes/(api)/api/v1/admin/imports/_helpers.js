import { problem } from "#lib/server/problem.js";

const ACTION_ERRORS = {
    import_not_found: { status: 404, detail: "Import not found" },
    import_not_waiting_confirmation: {
        status: 409,
        detail: "Import is not waiting for slug confirmation",
    },
    no_slug_conflict: { status: 409, detail: "Import has no pending slug conflict" },
};

export function importActionError(result, url) {
    if (result.ok) return null;

    const known = ACTION_ERRORS[result.reason];

    if (known) {
        return problem(known.status, known.detail, url);
    }

    return problem(409, `Import action refused: ${result.reason}`, url);
}
