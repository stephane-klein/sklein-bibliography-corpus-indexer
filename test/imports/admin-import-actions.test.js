import assert from "node:assert/strict";
import test from "node:test";

import { deleteImportedBook } from "../../src/lib/server/imports/delete-book.js";
import { importActionErrorKey } from "../../src/lib/shared/import-action-errors.js";

test("maps known action refusals to translated message keys", () => {
    assert.equal(importActionErrorKey("import_has_active_job"), "admin_import_action_error_import_has_active_job");
    assert.equal(importActionErrorKey("stage_disabled"), "admin_import_action_error_stage_disabled");
    assert.equal(importActionErrorKey("invalid_cache_scope"), "admin_import_action_error_invalid_cache_scope");
    assert.equal(importActionErrorKey("stage_cache_missing"), "admin_import_action_error_stage_cache_missing");
    assert.equal(importActionErrorKey("stage_file_not_found"), "admin_import_action_error_stage_file_not_found");
    assert.equal(importActionErrorKey("invalid_cache_file"), "admin_import_action_error_invalid_cache_file");
    assert.equal(importActionErrorKey("book_already_deleted"), "admin_import_action_error_book_already_deleted");
    assert.equal(importActionErrorKey("unknown"), "admin_import_action_error_generic");
    assert.equal(importActionErrorKey(null), "admin_import_action_error_generic");
});

test("deleteImportedBook rejects an invalid nanoid before storage work", async () => {
    const result = await deleteImportedBook("not-a-nanoid");

    assert.equal(result.ok, false);
    assert.equal(result.status, 404);
    assert.equal(result.reason, "book_not_found");
});
