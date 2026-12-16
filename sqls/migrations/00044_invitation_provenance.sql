-- The admin user sync can declare who invited whom by recording an
-- already-accepted invitation. The sync payload has no first/last name pair, so
-- those columns accept NULL for that case. The invitation form still requires
-- both names before it calls create_invitation().
-- The comments keep the database description aligned with schema.sql.

ALTER TABLE invitations
    ALTER COLUMN firstname DROP NOT NULL,
    ALTER COLUMN lastname DROP NOT NULL;

ALTER TABLE invitations
    DROP CONSTRAINT invitations_firstname_not_blank,
    DROP CONSTRAINT invitations_lastname_not_blank,
    ADD CONSTRAINT invitations_names_pair_check
        CHECK (
            (firstname IS NULL AND lastname IS NULL)
            OR (
                firstname IS NOT NULL
                AND lastname IS NOT NULL
                AND BTRIM(firstname) <> ''
                AND BTRIM(lastname) <> ''
            )
        );

COMMENT ON COLUMN invitations.firstname IS
    'First name entered by the inviter. NULL together with lastname for an accepted invitation recorded by the admin user sync, which has no name pair; display the account display_name or email instead.';

COMMENT ON COLUMN invitations.lastname IS
    'Last name entered by the inviter. NULL together with firstname for an accepted invitation recorded by the admin user sync; see firstname.';

COMMENT ON COLUMN invitations.approved_at IS
    'Time the invitation was approved: at creation for an administrator, otherwise when a moderator approves it. NULL means the invitation is still waiting, was rejected, or was recorded already accepted by the admin user sync.';
