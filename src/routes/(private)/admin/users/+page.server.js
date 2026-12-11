import { error, fail } from "@sveltejs/kit";
import { canChangeInvitationQuota, planQuotaValue } from "#lib/server/invitations.js";
import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";

const PAGE_SIZE = 25;

function parsePage(raw) {
    const page = Number.parseInt(raw ?? "1", 10);
    return Number.isInteger(page) && page > 0 ? page : 1;
}

export async function load(event) {
    // The admin layout refuses non-admins on GET. The page keeps its own
    // check because the load is the page's contract.
    if (event.locals.user?.is_admin !== true) {
        throw error(403, "Forbidden");
    }

    const search = event.url.searchParams.get("q")?.trim() ?? "";
    const page = parsePage(event.url.searchParams.get("page"));
    const offset = (page - 1) * PAGE_SIZE;

    const [row] = await sql.unsafe(
        `SELECT get_admin_users_page_data(
            _search => $1::text,
            _limit => $2::int,
            _offset => $3::int
        ) AS data`,
        [search, PAGE_SIZE, offset],
    );

    const total = Number(row.data.total);

    return {
        users: row.data.users,
        search,
        page,
        total,
        totalPages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
        currentUserId: event.locals.user.id,
    };
}

export const actions = {
    updateQuota: async ({ request, locals }) => {
        if (locals.user?.is_admin !== true) {
            return fail(403, { errorKey: "forbidden" });
        }

        const data = await request.formData();
        const id = data.get("id");
        const mode = data.get("mode");
        const count = data.get("count");

        if (typeof id !== "string" || id === "") {
            return fail(400, { errorKey: "missing_user" });
        }

        const [target] = await sql`SELECT id, email, invitation_quota FROM users WHERE id = ${id}`;

        if (!target) {
            return fail(404, { errorKey: "not_found", userId: id });
        }

        if (!canChangeInvitationQuota({ actorId: locals.user.id, targetId: target.id })) {
            return fail(403, { errorKey: "self", userId: target.id });
        }

        const plan = planQuotaValue({ mode, count });

        if (!plan.ok) {
            return fail(400, {
                errorKey: plan.reason,
                userId: target.id,
                mode: typeof mode === "string" ? mode : null,
                count: typeof count === "string" ? count : null,
            });
        }

        const [updated] = await sql`
            UPDATE users
            SET invitation_quota = ${plan.value}
            WHERE id = ${target.id}
            RETURNING id, email, invitation_quota
        `;

        logger.info(
            {
                actorId: locals.user.id,
                targetId: updated.id,
                previousQuota: target.invitation_quota,
                newQuota: updated.invitation_quota,
            },
            "Invitation quota updated",
        );

        return {
            updated: true,
            userId: updated.id,
            email: updated.email,
            quota: updated.invitation_quota,
        };
    },
};
