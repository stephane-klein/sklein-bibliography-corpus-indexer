import { getAppOrigin } from "../app-origin.js";
import { INVITATION_VALIDITY_DAYS } from "../invitations.js";
import { renderEmail } from "./index.js";
import { sendMail } from "./mailer.js";

function formatDate(value, locale) {
    return new Date(value).toLocaleDateString(locale === "fr" ? "fr-FR" : "en-GB", {
        year: "numeric",
        month: "short",
        day: "numeric",
    });
}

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

export function sendInviterApprovalEmail({ to, inviterName, firstname, lastname, expiresAt, locale }) {
    const { subject, text } = renderEmail("invitation-approved", {
        locale,
        inviter_name: inviterName,
        firstname,
        lastname,
        expires_at: formatDate(expiresAt, locale),
        link: `${getAppOrigin()}/invitations`,
    });

    return sendMail({ to, subject, text });
}

export function sendAdminModerationEmail({ to, inviterName, firstname, lastname, deadline, moderatorMessage, locale }) {
    const label = locale === "fr" ? "Message de l'invitant :" : "Message from the inviter:";
    const messageBlock = moderatorMessage ? `\n${label}\n${moderatorMessage}\n` : "";
    const { subject, text } = renderEmail("invitation-moderation", {
        locale,
        inviter_name: inviterName,
        firstname,
        lastname,
        deadline: formatDate(deadline, locale),
        link: `${getAppOrigin()}/admin/invitations`,
        moderator_message: messageBlock,
    });

    return sendMail({ to, subject, text });
}
