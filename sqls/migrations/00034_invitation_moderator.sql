-- Records which administrator approved or rejected an invitation, so the
-- moderation cards and the inviter cards can name the moderator.
--
-- The column stays NULL when the decision came from the admin API: that route
-- authenticates with a shared token and carries no user.

ALTER TABLE invitations
    ADD COLUMN moderated_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;

COMMENT ON COLUMN invitations.moderated_by_user_id IS
    'Administrator who approved or rejected the invitation; NULL when the decision came from the admin token API.';
