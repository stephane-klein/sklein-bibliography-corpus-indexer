-- OPDS authentication records its own login attempts, so a failed Basic auth
-- on the OPDS feed is throttled and audited separately from the web login.
ALTER TABLE login_attempts DROP CONSTRAINT IF EXISTS login_attempts_action_check;

ALTER TABLE login_attempts
    ADD CONSTRAINT login_attempts_action_check
    CHECK (action IN ('password', 'magic_link', 'opds'));
