-- Sign-in codes: a short numeric code sent in the same email as the magic link.
-- The user can click the link or type the code when the email is opened on
-- another device.
CREATE TABLE login_code_tokens (
    id              TEXT                     NOT NULL PRIMARY KEY,
    user_id         TEXT                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash       TEXT                     NOT NULL,
    expires_at      TIMESTAMP WITH TIME ZONE NOT NULL,
    used            BOOLEAN                  NOT NULL DEFAULT FALSE,
    failed_attempts INTEGER                  NOT NULL DEFAULT 0,
    created_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_login_code_tokens_user_id ON login_code_tokens (user_id);

COMMENT ON TABLE login_code_tokens IS
    'Sign-in codes sent by email; only the latest row for a user is active, and a used row no longer validates.';

COMMENT ON COLUMN login_code_tokens.used IS
    'Set to TRUE when the code is consumed or replaced by a newer code; a used code no longer validates.';

COMMENT ON COLUMN login_code_tokens.failed_attempts IS
    'Wrong codes submitted for this row; the row is marked used when the count reaches 5.';

ALTER TABLE login_attempts DROP CONSTRAINT IF EXISTS login_attempts_action_check;
ALTER TABLE login_attempts ADD CONSTRAINT login_attempts_action_check
    CHECK (action IN ('password', 'magic_link', 'opds', 'login_code'));

COMMENT ON TABLE login_attempts IS
    'Sign-in attempts behind the throttle: failures are counted per client IP and per email within the application window; a successful password or sign-in code clears the rows for that IP and email, and OPDS authentication clears its own rows.';
