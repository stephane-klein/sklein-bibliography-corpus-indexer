import { approveInvitation } from "#lib/server/invitation-moderation.js";
import { problem } from "#lib/server/problem.js";
import { requireAdminToken } from "../../../_helpers.js";

export async function POST(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const result = await approveInvitation(event.params.id);

    if (!result.ok) {
        return problem(409, result.reason, event.request.url);
    }

    return Response.json({
        data: {
            invitee_email_sent: result.inviteeEmailSent,
            inviter_notified: result.inviterNotified,
        },
        _links: {
            self: { href: `/api/v1/admin/invitations/${event.params.id}/approve` },
            collection: { href: "/api/v1/admin/invitations" },
        },
    });
}
