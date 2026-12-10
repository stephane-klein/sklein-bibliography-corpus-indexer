-- Optional message from the inviter to the moderator. It is shown only in
-- the moderation queue and the admin notification email, never to the invited
-- person.
ALTER TABLE invitations
    ADD COLUMN moderator_message TEXT;

ALTER TABLE invitations
    ADD CONSTRAINT invitations_moderator_message_check
    CHECK (
        moderator_message IS NULL
        OR (BTRIM(moderator_message) <> '' AND length(moderator_message) <= 2000)
    );

COMMENT ON COLUMN invitations.moderator_message IS
    'Optional message from the inviter to the moderator. Visible only on /admin/invitations and in the admin notification email.';
