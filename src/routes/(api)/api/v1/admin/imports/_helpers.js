import { problem } from "#lib/server/problem.js";

const ACTION_ERRORS = {
    import_not_found: { status: 404, detail: "Import not found" },
    import_not_waiting_confirmation: {
        status: 409,
        detail: "Import is not waiting for slug confirmation",
    },
    no_slug_conflict: { status: 409, detail: "Import has no pending slug conflict" },
    import_already_finished: { status: 409, detail: "Import is already finished" },
    import_waiting_confirmation: { status: 409, detail: "Import is waiting for slug confirmation" },
    stage_already_started: { status: 409, detail: "Pause is only allowed before a stage that has not started" },
    import_not_paused: { status: 409, detail: "Import is not paused" },
    unknown_stage: { status: 422, detail: "Unknown import stage" },
    previous_stage_incomplete: { status: 409, detail: "An earlier import stage is not complete" },
    import_has_active_job: {
        status: 409,
        detail: "Import has an active job; wait or pause it before rerunning or clearing its cache",
    },
    stage_cache_not_supported: { status: 422, detail: "This stage has no cache that can be cleared" },
    invalid_cache_scope: { status: 422, detail: "Provide either stage or all, not both" },
    stage_cache_missing: { status: 409, detail: "The stage has no recorded cache prefix" },
};

export function importActionError(result, url) {
    if (result.ok) return null;

    const known = ACTION_ERRORS[result.reason];

    if (known) {
        return problem(known.status, known.detail, url);
    }

    return problem(409, `Import action refused: ${result.reason}`, url);
}
