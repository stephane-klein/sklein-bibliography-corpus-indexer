import { getAppOrigin } from "./app-origin.js";
import {
    enqueueAdminModerationEmail,
    enqueueInvitationEmail,
    enqueueInviterApprovalEmail,
} from "./email/invitation.js";
import { logger } from "./logger.js";
import { sql } from "./pg.js";

// Approves one invitation, then queues the notification emails. The approval
// itself is committed by approve_invitation before any email is queued.
export async function approveInvitation(invitationId, moderatorUserId = null) {
    const [row] = await sql.unsafe(
        `SELECT approve_invitation(_invitation_id => $1::bigint, _moderator_user_id => $2::text) AS data`,
        [invitationId, moderatorUserId],
    );
    const result = row.data;

    if (!result.ok) return result;

    const invitation = result.invitation;
    const inviter = result.inviter;
    let inviteeEmailQueued = false;
    let inviterNotificationQueued = false;

    if (invitation.email_requested && invitation.email) {
        try {
            await enqueueInvitationEmail({
                to: invitation.email,
                invitationId: invitation.id,
                inviterName: inviter.display_name,
                firstname: invitation.firstname,
                link: `${getAppOrigin()}/invitations/accept/${invitation.token}`,
                locale: invitation.locale,
            });
            inviteeEmailQueued = true;
        } catch (err) {
            logger.error({ err, invitationId: invitation.id }, "Failed to queue approved invitation email");
        }
    }

    try {
        await enqueueInviterApprovalEmail({
            to: inviter.email,
            invitationId: invitation.id,
            inviterName: inviter.display_name,
            firstname: invitation.firstname,
            lastname: invitation.lastname,
            expiresAt: invitation.expires_at,
            locale: inviter.locale,
        });
        inviterNotificationQueued = true;
    } catch (err) {
        logger.error({ err, invitationId: invitation.id }, "Failed to queue the invitation creator notification");
    }

    return { ok: true, inviteeEmailQueued, inviterNotificationQueued };
}

export async function rejectInvitation(invitationId, note, moderatorUserId = null) {
    const [row] = await sql.unsafe(
        `SELECT reject_invitation(_invitation_id => $1::bigint, _note => $2::text, _moderator_user_id => $3::text) AS data`,
        [invitationId, note ?? "", moderatorUserId],
    );
    return row.data;
}

export async function notifyAdminOfAwaitingInvitation({
    inviterName,
    firstname,
    lastname,
    deadline,
    moderatorMessage,
}) {
    const adminEmail = process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_EMAIL;
    if (!adminEmail) return { queued: false, reason: "no_admin_email" };

    const [admin] = await sql`SELECT locale FROM users WHERE email = ${adminEmail} AND is_admin = TRUE`;

    try {
        await enqueueAdminModerationEmail({
            to: adminEmail,
            inviterName,
            firstname,
            lastname,
            deadline,
            moderatorMessage,
            locale: admin?.locale ?? "en",
        });
        return { queued: true };
    } catch (err) {
        logger.error({ err, adminEmail }, "Failed to queue invitation moderation email");
        return { queued: false, reason: "mail_failed" };
    }
}
