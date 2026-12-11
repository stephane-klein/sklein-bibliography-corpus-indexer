import { error, fail } from "@sveltejs/kit";
import { email as emailSchema, pipe, safeParse, string } from "valibot";
import { isLocale } from "#lib/paraglide/runtime.js";
import { getAppOrigin } from "#lib/server/app-origin.js";
import { sendInvitationEmail } from "#lib/server/email/invitation.js";
import { isMailAvailable } from "#lib/server/email/mailer.js";
import { notifyAdminOfAwaitingInvitation } from "#lib/server/invitation-moderation.js";
import { isInvitationsEnabled, isInvitationsModerationEnabled, planGrantedQuota } from "#lib/server/invitations.js";
import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { buildInvitationTree } from "./_components/invitation-tree.js";

const emailPattern = pipe(string(), emailSchema());

function rightError(user) {
    if (!user) return fail(401, { errorKey: "not_authenticated" });
    if (!isInvitationsEnabled()) return fail(404, { errorKey: "feature_disabled" });
    if (user.invitation_quota === 0) return fail(403, { errorKey: "forbidden" });
    return null;
}

function failureStatus(reason) {
    if (reason === "quota_exhausted") return 409;
    if (reason === "inviter_not_found") return 404;
    return 400;
}

export async function load(event) {
    if (!isInvitationsEnabled()) throw error(404, "Not Found");

    const user = event.locals.user;

    if (!user || user.invitation_quota === 0) {
        throw error(403, "Forbidden");
    }

    const [row] = await sql.unsafe(`SELECT get_invitations_page_data(_user_id => $1::text) AS data`, [user.id]);

    const data = row.data;

    if (!data.me) {
        throw error(403, "Forbidden");
    }

    const origin = getAppOrigin();
    const moderationEnabled = isInvitationsModerationEnabled();

    return {
        me: data.me,
        invitations: data.invitations.map((invitation) => ({
            ...invitation,
            link: `${origin}/invitations/accept/${invitation.token}`,
        })),
        tree: buildInvitationTree(data.tree_nodes),
        mailAvailable: isMailAvailable(),
        moderationEnabled,
        // An administrator's invitation is approved at creation by
        // create_invitation, so the create form hides the moderation fields.
        createNeedsModeration: moderationEnabled && user.is_admin !== true,
    };
}

export const actions = {
    create: async ({ request, locals }) => {
        const authError = rightError(locals.user);
        if (authError) return authError;

        const user = locals.user;
        const data = await request.formData();
        const firstname = data.get("firstname")?.trim() ?? "";
        const lastname = data.get("lastname")?.trim() ?? "";
        const email = data.get("email")?.trim() ?? "";
        const phone = data.get("phone")?.trim() ?? "";
        const locale = data.get("locale") ?? "";
        const mode = data.get("granted_quota_mode");
        const count = data.get("granted_quota_count");
        const sendEmail = data.get("send_email") === "on";
        const moderationEnabled = isInvitationsModerationEnabled();
        const moderatorMessage = moderationEnabled ? (data.get("moderator_message")?.trim() ?? "") : "";
        const values = {
            firstname,
            lastname,
            email,
            phone,
            locale,
            mode: mode || "none",
            count: count ?? "",
            sendEmail,
            moderatorMessage,
        };
        const failSubmit = (status, errorKey) => fail(status, { errorKey, values });

        if (!firstname || !lastname) {
            return failSubmit(400, "name_required");
        }

        if (!isLocale(locale)) {
            return failSubmit(400, "invalid_locale");
        }

        if (email && !safeParse(emailPattern, email).success) {
            return failSubmit(400, "invalid_email");
        }

        if (moderatorMessage.length > 2000) {
            return failSubmit(400, "moderator_message_too_long");
        }

        const granted = planGrantedQuota({ mode, count, inviterQuota: user.invitation_quota });

        if (!granted.ok) {
            logger.warn(
                { mode, count, inviterQuota: user.invitation_quota, reason: granted.reason },
                "Invitation quota rejected",
            );
            return failSubmit(failureStatus(granted.reason), granted.reason);
        }

        // create_invitation ignores moderation when the inviter is an
        // administrator: the invitation is approved at creation.
        const [row] = await sql.unsafe(
            `SELECT create_invitation(
                _inviter_user_id => $1::text,
                _firstname => $2::text,
                _lastname => $3::text,
                _email => $4::text,
                _phone => $5::text,
                _locale => $6::text,
                _granted_invitation_quota => $7::int,
                _email_requested => $8::boolean,
                _moderation_enabled => $9::boolean,
                _moderator_message => $10::text
            ) AS data`,
            [
                user.id,
                firstname,
                lastname,
                email || null,
                phone || null,
                locale,
                granted.value,
                sendEmail,
                moderationEnabled,
                moderatorMessage,
            ],
        );

        if (!row.data.ok) {
            logger.warn({ mode, count, reason: row.data.reason }, "Invitation creation refused");
            return failSubmit(failureStatus(row.data.reason), row.data.reason);
        }

        const invitation = row.data.invitation;
        const link = `${getAppOrigin()}/invitations/accept/${invitation.token}`;

        if (!invitation.approved) {
            const notification = await notifyAdminOfAwaitingInvitation({
                inviterName: user.display_name,
                firstname,
                lastname,
                deadline: invitation.moderation_expires_at,
                moderatorMessage,
            });

            logger.info({ invitationId: invitation.id, notification }, "Invitation waiting for moderation");

            return {
                created: true,
                awaitingModeration: true,
                moderationExpiresAt: invitation.moderation_expires_at,
                firstname,
                emailStatus: "not_requested",
            };
        }

        let emailStatus = "not_requested";

        if (sendEmail && email) {
            try {
                await sendInvitationEmail({
                    to: email,
                    inviterName: user.display_name,
                    firstname,
                    link,
                    locale,
                });
                emailStatus = "sent";

                try {
                    await sql`
                        INSERT INTO invitation_email_sends (invitation_id, recipient)
                        VALUES (${invitation.id}::bigint, ${email})
                    `;
                } catch (err) {
                    logger.error({ err, invitationId: invitation.id }, "Failed to record invitation email send");
                }

                logger.info({ email, inviter: user.id }, "Invitation email sent");
            } catch (err) {
                emailStatus = "failed";
                logger.error({ err, email, inviter: user.id }, "Failed to send invitation email");
            }
        }

        return { created: true, awaitingModeration: false, link, firstname, emailStatus };
    },

    resend: async ({ request, locals }) => {
        const authError = rightError(locals.user);
        if (authError) return authError;

        const user = locals.user;
        const data = await request.formData();
        const id = data.get("id");

        if (!id) {
            return fail(400, { errorKey: "missing_id" });
        }

        const [invitation] = await sql`
            SELECT id,
                   email,
                   firstname,
                   token,
                   locale,
                   invitation_status(
                       accepted_at,
                       revoked_at,
                       rejected_at,
                       approved_at,
                       expires_at,
                       moderation_expires_at
                   ) AS status
            FROM invitations
            WHERE id = ${id}::bigint
              AND inviter_user_id = ${user.id}
        `;

        if (!invitation) {
            return fail(404, { errorKey: "not_found" });
        }

        if (!invitation.email) {
            return fail(400, { errorKey: "email_required" });
        }

        if (invitation.status !== "pending") {
            return fail(409, { errorKey: "not_pending" });
        }

        if (!isMailAvailable()) {
            return fail(503, { errorKey: "mail_unavailable" });
        }

        try {
            await sendInvitationEmail({
                to: invitation.email,
                inviterName: user.display_name,
                firstname: invitation.firstname,
                link: `${getAppOrigin()}/invitations/accept/${invitation.token}`,
                locale: invitation.locale ?? locals.effectiveLocale ?? user.locale,
            });

            try {
                await sql`
                    INSERT INTO invitation_email_sends (invitation_id, recipient)
                    VALUES (${invitation.id}::bigint, ${invitation.email})
                `;
            } catch (err) {
                logger.error({ err, invitationId: invitation.id }, "Failed to record invitation email send");
            }

            logger.info({ email: invitation.email, inviter: user.id }, "Invitation email resent");
        } catch (err) {
            logger.error({ err, email: invitation.email, inviter: user.id }, "Failed to resend invitation email");
            return fail(502, { errorKey: "mail_failed" });
        }

        return { resent: true };
    },

    revoke: async ({ request, locals }) => {
        const authError = rightError(locals.user);
        if (authError) return authError;

        const user = locals.user;
        const data = await request.formData();
        const id = data.get("id");

        if (!id) {
            return fail(400, { errorKey: "missing_id" });
        }

        const rows = await sql`
            UPDATE invitations
            SET revoked_at = now()
            WHERE id = ${id}::bigint
              AND inviter_user_id = ${user.id}
              AND accepted_at IS NULL
              AND revoked_at IS NULL
              AND rejected_at IS NULL
            RETURNING id
        `;

        if (rows.length === 0) {
            return fail(404, { errorKey: "not_revocable" });
        }

        return { revoked: true };
    },
};
