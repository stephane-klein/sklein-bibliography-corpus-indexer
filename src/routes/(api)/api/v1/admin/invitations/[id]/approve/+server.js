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
            invitee_email_queued: result.inviteeEmailQueued,
            inviter_notification_queued: result.inviterNotificationQueued,
        },
        _links: {
            self: { href: `/api/v1/admin/invitations/${event.params.id}/approve` },
            collection: { href: "/api/v1/admin/invitations" },
        },
    });
}
