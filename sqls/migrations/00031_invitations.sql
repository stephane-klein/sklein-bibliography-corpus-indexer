-- User invitations.
--
-- users.invitation_quota is the per-user right to invite:
--   -1 = unlimited, 0 = not allowed, N > 0 = N active invitations.
--
-- An invitation counts against the quota while it is pending or accepted.
-- An expired or revoked invitation no longer counts, so its slot becomes
-- available again without any background job.
--
-- The token is a capability stored in clear so the owner can copy the link
-- again from /invitations. Only the owner's private page displays it.

ALTER TABLE users
    ADD COLUMN invitation_quota INTEGER NOT NULL DEFAULT 0;

ALTER TABLE users
    ADD CONSTRAINT users_invitation_quota_check
    CHECK (invitation_quota >= -1);

COMMENT ON COLUMN users.invitation_quota IS
    'Invitations this user may have active: -1 = unlimited, 0 = not allowed, N > 0 = N active invitations. An active invitation is pending or accepted; expired and revoked invitations do not count.';

CREATE TABLE invitations (
    id                       BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    token                    TEXT                     NOT NULL UNIQUE DEFAULT generate_nanoid(32),
    inviter_user_id          TEXT                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    firstname                TEXT                     NOT NULL,
    lastname                 TEXT                     NOT NULL,
    email                    TEXT,
    phone                    TEXT,
    locale                   TEXT,
    granted_invitation_quota INTEGER                  NOT NULL DEFAULT 0,
    created_at               TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    expires_at               TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW() + INTERVAL '15 days',
    accepted_at              TIMESTAMP WITH TIME ZONE,
    accepted_user_id         TEXT                     REFERENCES users(id) ON DELETE SET NULL,
    revoked_at               TIMESTAMP WITH TIME ZONE,

    CONSTRAINT invitations_firstname_not_blank
        CHECK (BTRIM(firstname) <> ''),
    CONSTRAINT invitations_lastname_not_blank
        CHECK (BTRIM(lastname) <> ''),
    CONSTRAINT invitations_email_not_blank
        CHECK (email IS NULL OR BTRIM(email) <> ''),
    CONSTRAINT invitations_phone_not_blank
        CHECK (phone IS NULL OR BTRIM(phone) <> ''),
    CONSTRAINT invitations_locale_check
        CHECK (locale IS NULL OR locale IN ('en', 'fr')),
    CONSTRAINT invitations_granted_quota_check
        CHECK (granted_invitation_quota >= -1),
    CONSTRAINT invitations_accepted_pair_check
        CHECK (accepted_user_id IS NULL OR accepted_at IS NOT NULL)
);

CREATE INDEX idx_invitations_inviter_user_id
    ON invitations (inviter_user_id, created_at DESC);

-- A user account comes from at most one invitation, so the invitation tree
-- has one parent per user.
CREATE UNIQUE INDEX idx_invitations_accepted_user_id
    ON invitations (accepted_user_id)
    WHERE accepted_user_id IS NOT NULL;

-- Narrows the quota count to invitations the inviter did not revoke. The
-- expiry and acceptance parts depend on now(), so they stay in the query.
CREATE INDEX idx_invitations_active_inviter
    ON invitations (inviter_user_id)
    WHERE revoked_at IS NULL;

COMMENT ON TABLE invitations IS
    'Invitation links created by a user. inviter_user_id is the sender; accepted_user_id is the account created from the link.';

COMMENT ON COLUMN invitations.token IS
    'Capability secret carried by the invitation URL and stored in clear so the owner can copy the link again. Only the owner reads it from /invitations.';

COMMENT ON COLUMN invitations.locale IS
    'Language chosen by the inviter for the invited account; NULL means no preference and the base locale (en) applies. The accept form can override it for the account.';

COMMENT ON COLUMN invitations.granted_invitation_quota IS
    'Value copied to users.invitation_quota when the invitation is accepted: -1 = unlimited, 0 = not allowed, N > 0 = N active invitations.';

COMMENT ON COLUMN invitations.expires_at IS
    'Last moment the link can create an account. An expired invitation no longer counts against the inviter quota.';

COMMENT ON COLUMN invitations.accepted_user_id IS
    'Account created from this invitation; NULL while the invitation is pending, or when that account was deleted.';

COMMENT ON COLUMN invitations.revoked_at IS
    'Set when the inviter cancels the link; a revoked invitation no longer counts against the quota.';

COMMENT ON INDEX idx_invitations_accepted_user_id IS
    'A user account comes from at most one invitation, so each user has at most one parent in the invitation tree.';

-- One row per invitation email successfully handed to the SMTP server.
-- A first send and each resend add a row, so the card can show every date.
CREATE TABLE invitation_email_sends (
    id            BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    invitation_id BIGINT                   NOT NULL REFERENCES invitations(id) ON DELETE CASCADE,
    recipient     TEXT                     NOT NULL,
    sent_at       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    CONSTRAINT invitation_email_sends_recipient_not_blank
        CHECK (BTRIM(recipient) <> '')
);

CREATE INDEX idx_invitation_email_sends_invitation
    ON invitation_email_sends (invitation_id, sent_at DESC);

COMMENT ON TABLE invitation_email_sends IS
    'One row per invitation email successfully sent. A first send and each resend add a row.';

COMMENT ON COLUMN invitation_email_sends.recipient IS
    'Email address the invitation was sent to at that time.';

COMMENT ON COLUMN invitation_email_sends.sent_at IS
    'Time the email was handed to the SMTP server.';
