-- An invitation created by an administrator is approved at creation, so
-- approved_at no longer means a moderator always made the decision.
-- These comments keep the database description aligned with schema.sql.

COMMENT ON COLUMN users.is_admin IS
    'Grants access to the moderation page /admin/invitations. An administrator''s own invitations are approved at creation. Set through the admin API, the add-user CLI or the demo seed.';

COMMENT ON COLUMN invitations.approved_at IS
    'Time the invitation was approved: at creation for an administrator, otherwise when a moderator approves it. NULL means the invitation is still waiting or was rejected.';

COMMENT ON COLUMN invitations.moderated_by_user_id IS
    'Administrator who approved or rejected the invitation; NULL when the invitation was approved at creation or when the decision came from the admin token API.';
