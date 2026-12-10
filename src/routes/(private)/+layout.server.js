import { redirect } from "@sveltejs/kit";
import { isInvitationsEnabled } from "#lib/server/invitations.js";

export function load(event) {
    if (!event.locals.user) {
        throw redirect(302, "/login");
    }

    return {
        invitationsEnabled: isInvitationsEnabled(),
        canInvite: (event.locals.user.invitation_quota ?? 0) !== 0,
    };
}
