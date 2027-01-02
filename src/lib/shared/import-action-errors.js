const KNOWN_REASONS = new Set([
    "import_has_active_job",
    "import_not_found",
    "book_not_found",
    "book_already_deleted",
    "import_not_waiting_confirmation",
    "no_slug_conflict",
    "authors_not_editable",
    "authors_required",
    "import_already_finished",
    "import_waiting_confirmation",
    "stage_already_started",
    "import_not_paused",
    "import_not_partial",
    "unknown_stage",
    "previous_stage_incomplete",
    "stage_cache_not_supported",
    "invalid_cache_scope",
    "stage_cache_missing",
    "storage_unavailable",
    "forbidden",
    "invalid_nanoid",
]);

export function importActionErrorKey(reason) {
    const value = typeof reason === "string" ? reason : "";

    if (KNOWN_REASONS.has(value)) {
        return `admin_import_action_error_${value}`;
    }

    return "admin_import_action_error_generic";
}
