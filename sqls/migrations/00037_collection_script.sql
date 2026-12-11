-- A collection body may need buttons and filters. The page cannot hold an inline
-- script: the CSP only allows 'self' and the SvelteKit nonce, and the body is
-- stored in the database. The script therefore lives in its own column and is
-- served from /collections/<nanoid>/script.js, which script-src 'self' allows.
ALTER TABLE collections
    ADD COLUMN body_js TEXT NOT NULL DEFAULT ''
        CHECK (octet_length(body_js) <= 65536);

COMMENT ON COLUMN collections.body_js IS
    'Optional script served at /collections/<nanoid>/script.js; empty when the page has no interaction.';
