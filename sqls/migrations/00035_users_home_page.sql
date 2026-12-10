-- The signed-in root URL opens the page the user prefers. Collections is the
-- default, so accounts created before this column keep the previous behaviour.
ALTER TABLE users ADD COLUMN home_page TEXT NOT NULL DEFAULT 'collections';

ALTER TABLE users
    ADD CONSTRAINT users_home_page_check
    CHECK (home_page IN ('collections', 'documents'));

COMMENT ON COLUMN users.home_page IS
    'Page opened when a signed-in user visits /; defaults to collections.';

COMMENT ON CONSTRAINT users_home_page_check ON users IS
    'Only the pages the application can open as a home page.';
