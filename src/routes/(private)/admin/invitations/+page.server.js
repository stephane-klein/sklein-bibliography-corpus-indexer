import { error, fail } from "@sveltejs/kit";
import { approveInvitation, rejectInvitation } from "#lib/server/invitation-moderation.js";
import { sql } from "#lib/server/pg.js";

const PAGE_SIZE = 100;

export async function load(event) {
    if (!event.locals.user?.is_admin) {
        throw error(403, "Forbidden");
    }

    const [row] = await sql.unsafe(
        `SELECT get_admin_invitations_page_data(_limit => $1::int, _offset => $2::int) AS data`,
        [PAGE_SIZE, 0],
    );

    return {
        invitations: row.data.invitations,
        history: row.data.history,
        total: row.data.total,
    };
}

export const actions = {
    approve: async ({ request, locals }) => {
        if (!locals.user?.is_admin) return fail(403, { errorKey: "forbidden" });

        const data = await request.formData();
        const id = data.get("id");

        if (!id) return fail(400, { errorKey: "missing_id" });

        const result = await approveInvitation(id, locals.user.id);

        if (!result.ok) return fail(409, { errorKey: result.reason });

        return {
            approved: true,
            inviteeEmailQueued: result.inviteeEmailQueued,
            inviterNotificationQueued: result.inviterNotificationQueued,
        };
    },

    reject: async ({ request, locals }) => {
        if (!locals.user?.is_admin) return fail(403, { errorKey: "forbidden" });

        const data = await request.formData();
        const id = data.get("id");
        const note = data.get("note")?.trim() ?? "";

        if (!id) return fail(400, { errorKey: "missing_id" });

        const result = await rejectInvitation(id, note, locals.user.id);

        if (!result.ok) {
            return fail(409, { errorKey: result.reason, rejectId: id, rejectNote: note });
        }

        return { rejected: true };
    },
};
