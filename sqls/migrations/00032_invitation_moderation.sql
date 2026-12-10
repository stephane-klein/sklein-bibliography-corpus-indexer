-- Optional moderation of invitations.
--
-- When INVITATIONS_MODERATION_ENABLED is true, a new invitation starts in
-- awaiting_moderation. The link is usable only after the admin approves it.
-- The waiting invitation must be handled within 15 days; the link then lasts
-- 15 days from the approval.

ALTER TABLE users
    ADD COLUMN is_admin BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN users.is_admin IS
    'Grants access to the moderation page /admin/invitations. Set through the admin API, the add-user CLI or the demo seed.';

ALTER TABLE invitations
    ADD COLUMN email_requested BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN approved_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN rejected_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN moderation_expires_at TIMESTAMP WITH TIME ZONE,
    ADD COLUMN moderation_note TEXT,
    ADD COLUMN inviter_notified_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE invitations
    ADD CONSTRAINT invitations_moderation_note_not_blank
    CHECK (moderation_note IS NULL OR BTRIM(moderation_note) <> '');

-- Invitations created before moderation already had a usable link.
UPDATE invitations
SET approved_at = created_at
WHERE approved_at IS NULL;

-- An invitation whose email was already sent had an explicit send request.
UPDATE invitations i
SET email_requested = TRUE
WHERE EXISTS (
    SELECT 1
    FROM invitation_email_sends s
    WHERE s.invitation_id = i.id
);

COMMENT ON COLUMN invitations.email_requested IS
    'The inviter asked for the invitation email to be sent. When moderation is on, the approval sends it.';

COMMENT ON COLUMN invitations.approved_at IS
    'Time the admin approved the invitation. NULL means the invitation is still waiting or was rejected.';

COMMENT ON COLUMN invitations.rejected_at IS
    'Time the admin rejected the invitation. A rejected invitation frees its quota slot.';

COMMENT ON COLUMN invitations.moderation_expires_at IS
    'Last moment the admin can approve the invitation. The link validity starts at approval.';

COMMENT ON COLUMN invitations.moderation_note IS
    'Optional reason shown to the inviter when the admin rejects the invitation.';

COMMENT ON COLUMN invitations.inviter_notified_at IS
    'Time the approval notification was sent to the inviter.';
