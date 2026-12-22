import { deleteImportedBook } from "#lib/server/imports/delete-book.js";
import { problem } from "#lib/server/problem.js";
import { requireAdminToken } from "../../../_helpers.js";

export async function DELETE(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const { nanoid } = event.params;
    const result = await deleteImportedBook(nanoid);

    if (!result.ok) {
        return problem(result.status, result.detail, event.request.url);
    }

    return Response.json({
        data: result.data,
        _links: {
            self: { href: `/api/v1/admin/imports/books/${nanoid}` },
            imports: { href: "/api/v1/admin/imports" },
        },
    });
}
