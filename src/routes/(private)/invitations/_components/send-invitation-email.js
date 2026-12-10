import { renderEmail } from "#lib/server/email/index.js";
import { sendMail } from "#lib/server/email/mailer.js";
import { INVITATION_VALIDITY_DAYS } from "#lib/server/invitations.js";

// External effect kept outside SQL: the invitation row is committed before
// this runs, so a failed send never removes an invitation. The caller keeps
// the link and shows it to the inviter.
export function sendInvitationEmail({ to, inviterName, firstname, link, locale }) {
    const { subject, text } = renderEmail("invitation", {
        locale,
        inviter_name: inviterName,
        firstname,
        link,
        expires_in_days: INVITATION_VALIDITY_DAYS,
    });

    return sendMail({ to, subject, text });
}
