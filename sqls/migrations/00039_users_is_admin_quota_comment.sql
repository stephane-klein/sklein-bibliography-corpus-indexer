-- The admin users page lets a moderator change any other user's invitation
-- quota. This comment keeps the database description aligned with schema.sql.

COMMENT ON COLUMN users.is_admin IS
    'Grants access to the moderation pages /admin/invitations and /admin/users, including invitation quota changes. An administrator''s own invitations are approved at creation. Set through the admin API, the add-user CLI or the demo seed.';
