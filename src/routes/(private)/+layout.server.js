import { redirect } from "@sveltejs/kit";
import { isInvitationsEnabled, isInvitationsModerationEnabled } from "#lib/server/invitations.js";
import { sql } from "#lib/server/pg.js";

export async function load(event) {
    const user = event.locals.user;

    if (!user) {
        throw redirect(302, "/login");
    }

    const isAdmin = user.is_admin === true;
    let pendingModerationCount = 0;

    if (isAdmin) {
        const [row] = await sql`
            SELECT count(*)::int AS n
            FROM invitations
            WHERE invitation_status(
                accepted_at,
                revoked_at,
                rejected_at,
                approved_at,
                expires_at,
                moderation_expires_at
            ) = 'awaiting_moderation'
        `;
        pendingModerationCount = row.n;
    }

    return {
        invitationsEnabled: isInvitationsEnabled(),
        canInvite: (user.invitation_quota ?? 0) !== 0,
        isAdmin,
        moderationEnabled: isInvitationsModerationEnabled(),
        pendingModerationCount,
    };
}
