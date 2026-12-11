-- The welcome consent screen is a one-time onboarding step for accounts created
-- by signup or invitation acceptance. The column default marks every other
-- account as complete, so existing users and accounts created by the admin API,
-- the CLI or the seed keep their normal navigation.

ALTER TABLE users
    ADD COLUMN consent_welcome_completed_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();

COMMENT ON COLUMN users.consent_welcome_completed_at IS
    'When the account completed the one-time /consent/welcome screen. NULL means the screen is still required. Signup and invitation acceptance set NULL explicitly; every other insert path defaults to the creation time.';
