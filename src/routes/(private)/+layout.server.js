import { redirect } from "@sveltejs/kit";
import { getConsentConfig } from "#lib/server/consent/config.js";
import { isInvitationsEnabled, isInvitationsModerationEnabled } from "#lib/server/invitations.js";
import { sql } from "#lib/server/pg.js";

export async function load(event) {
    const user = event.locals.user;

    if (!user) {
        throw redirect(302, "/login");
    }

    const config = await getConsentConfig();
    const gate = event.locals.consentGate ?? null;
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

    const bannerSnoozed = Boolean(event.cookies.get("consent_banner_snoozed"));
    const consentBanner = gate && gate.pendingCount > 0 && !bannerSnoozed ? gate : null;

    return {
        invitationsEnabled: isInvitationsEnabled(),
        canInvite: (user.invitation_quota ?? 0) !== 0,
        isAdmin,
        moderationEnabled: isInvitationsModerationEnabled(),
        pendingModerationCount,
        consentsEnabled: config.consents.length > 0,
        consentBanner,
        bannerSnoozeMinutes: config.bannerSnoozeMinutes,
    };
}
