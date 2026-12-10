import { rejectInvitation } from "#lib/server/invitation-moderation.js";
import { problem } from "#lib/server/problem.js";
import { requireAdminToken } from "../../../_helpers.js";

export async function POST(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const body = await event.request.json().catch(() => ({}));
    const result = await rejectInvitation(event.params.id, body.note ?? "");

    if (!result.ok) {
        return problem(409, result.reason, event.request.url);
    }

    return Response.json({
        data: result.invitation,
        _links: {
            self: { href: `/api/v1/admin/invitations/${event.params.id}/reject` },
            collection: { href: "/api/v1/admin/invitations" },
        },
    });
}
