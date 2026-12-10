-- Welcome is now a supported home page, and it becomes the default for new
-- accounts. Existing users keep the page they already chose.
ALTER TABLE users DROP CONSTRAINT users_home_page_check;

ALTER TABLE users
    ADD CONSTRAINT users_home_page_check
    CHECK (home_page IN ('welcome', 'collections', 'documents'));

ALTER TABLE users ALTER COLUMN home_page SET DEFAULT 'welcome';

COMMENT ON COLUMN users.home_page IS
    'Page opened when a signed-in user visits /; defaults to welcome.';

COMMENT ON CONSTRAINT users_home_page_check ON users IS
    'Only the pages the application can open as a home page.';
