import { getAppOrigin } from "./app-origin.js";
import { sendAdminModerationEmail, sendInvitationEmail, sendInviterApprovalEmail } from "./email/invitation.js";
import { logger } from "./logger.js";
import { sql } from "./pg.js";

// Approves one invitation, then performs the external email effects. The
// approval itself is committed by approve_invitation before any email is sent.
export async function approveInvitation(invitationId, moderatorUserId = null) {
    const [row] = await sql.unsafe(
        `SELECT approve_invitation(_invitation_id => $1::bigint, _moderator_user_id => $2::text) AS data`,
        [invitationId, moderatorUserId],
    );
    const result = row.data;

    if (!result.ok) return result;

    const invitation = result.invitation;
    const inviter = result.inviter;
    let inviteeEmailSent = false;
    let inviterNotified = false;

    if (invitation.email_requested && invitation.email) {
        try {
            await sendInvitationEmail({
                to: invitation.email,
                inviterName: inviter.display_name,
                firstname: invitation.firstname,
                link: `${getAppOrigin()}/invitations/accept/${invitation.token}`,
                locale: invitation.locale,
            });
            await sql`
                INSERT INTO invitation_email_sends (invitation_id, recipient)
                VALUES (${invitation.id}::bigint, ${invitation.email})
            `;
            inviteeEmailSent = true;
        } catch (err) {
            logger.error({ err, invitationId: invitation.id }, "Failed to send approved invitation email");
        }
    }

    try {
        await sendInviterApprovalEmail({
            to: inviter.email,
            inviterName: inviter.display_name,
            firstname: invitation.firstname,
            lastname: invitation.lastname,
            expiresAt: invitation.expires_at,
            locale: inviter.locale,
        });
        await sql`UPDATE invitations SET inviter_notified_at = now() WHERE id = ${invitation.id}::bigint`;
        inviterNotified = true;
    } catch (err) {
        logger.error({ err, invitationId: invitation.id }, "Failed to notify the invitation creator");
    }

    return { ok: true, inviteeEmailSent, inviterNotified };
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
    if (!adminEmail) return { sent: false, reason: "no_admin_email" };

    const [admin] = await sql`SELECT locale FROM users WHERE email = ${adminEmail} AND is_admin = TRUE`;

    try {
        await sendAdminModerationEmail({
            to: adminEmail,
            inviterName,
            firstname,
            lastname,
            deadline,
            moderatorMessage,
            locale: admin?.locale ?? "en",
        });
        return { sent: true };
    } catch (err) {
        logger.error({ err, adminEmail }, "Failed to send invitation moderation email");
        return { sent: false, reason: "mail_failed" };
    }
}
