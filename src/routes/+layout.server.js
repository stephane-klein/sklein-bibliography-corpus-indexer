import { isSignupEnabled } from "#lib/server/auth/signup.js";
import { getConsentConfig } from "#lib/server/consent/config.js";
import { isInvitationsEnabled } from "#lib/server/invitations.js";
import { logger } from "#lib/server/logger.js";
import { listFooterNav } from "#lib/server/pages.js";
import { sql } from "#lib/server/pg.js";
import { getLocale } from "#lib/paraglide/runtime.js";
import { DOCUMENTS_DENSITY_COOKIE, DOCUMENTS_DENSITY_DENSE } from "#lib/shared/documents-density.js";

async function countPendingModeration() {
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

    return row.n;
}

export async function load(event) {
    const user = event.locals.user;
    const locale = getLocale();
    const footerNav = await listFooterNav(locale, { isAuthenticated: Boolean(user) }).catch((err) => {
        logger.warn({ err }, "Could not load the footer navigation");
        return [];
    });

    const isAdmin = user?.is_admin === true;
    const config = await getConsentConfig();

    // The header is shared by every route, so the links it gates read these
    // values here. The private layout would not run on /consent.
    return {
        user,
        signupEnabled: isSignupEnabled(),
        footerNav,
        dense: event.cookies.get(DOCUMENTS_DENSITY_COOKIE) === DOCUMENTS_DENSITY_DENSE,
        isAdmin,
        invitationsEnabled: isInvitationsEnabled(),
        canInvite: (user?.invitation_quota ?? 0) !== 0,
        pendingModerationCount: isAdmin ? await countPendingModeration() : 0,
        consentsEnabled: config.consents.length > 0,
    };
}
