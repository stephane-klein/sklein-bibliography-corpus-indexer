-- Development only: demo account advertised in README.md.
-- Alice can invite without limit so /invitations works on a fresh database,
-- and she moderates the invitation queue.
INSERT INTO users (id, email, display_name, password_hash, invitation_quota, is_admin)
VALUES (
       'demo-alice',
       'alice@example.com',
       'Alice Admin',
        -- Hash generated with: pnpm hash-password --password=password123
       '$argon2id$v=19$m=19456,t=2,p=1$KlukUlRCFfykfEyMKpdA4g$+zLFSTnpz9OXyXGwmfydrWvxa0D2iFd4hYp0Zc5V/hQ',
       -1,
       TRUE
)
  ON CONFLICT (email) DO UPDATE SET invitation_quota = EXCLUDED.invitation_quota,
                                   is_admin = EXCLUDED.is_admin;

-- Five extra demo accounts for testing collection sharing. They use the same
-- password as Alice: password123.
INSERT INTO users (id, email, display_name, password_hash, invitation_quota, is_admin)
SELECT v.id, v.email, v.display_name, v.password_hash, 0, FALSE
  FROM (VALUES
    ('demo-bob', 'bob@example.com', 'Bob Demo', '$argon2id$v=19$m=19456,t=2,p=1$KlukUlRCFfykfEyMKpdA4g$+zLFSTnpz9OXyXGwmfydrWvxa0D2iFd4hYp0Zc5V/hQ'),
    ('demo-carol', 'carol@example.com', 'Carol Demo', '$argon2id$v=19$m=19456,t=2,p=1$KlukUlRCFfykfEyMKpdA4g$+zLFSTnpz9OXyXGwmfydrWvxa0D2iFd4hYp0Zc5V/hQ'),
    ('demo-dave', 'dave@example.com', 'Dave Demo', '$argon2id$v=19$m=19456,t=2,p=1$KlukUlRCFfykfEyMKpdA4g$+zLFSTnpz9OXyXGwmfydrWvxa0D2iFd4hYp0Zc5V/hQ'),
    ('demo-erin', 'erin@example.com', 'Erin Demo', '$argon2id$v=19$m=19456,t=2,p=1$KlukUlRCFfykfEyMKpdA4g$+zLFSTnpz9OXyXGwmfydrWvxa0D2iFd4hYp0Zc5V/hQ'),
    ('demo-frank', 'frank@example.com', 'Frank Demo', '$argon2id$v=19$m=19456,t=2,p=1$KlukUlRCFfykfEyMKpdA4g$+zLFSTnpz9OXyXGwmfydrWvxa0D2iFd4hYp0Zc5V/hQ')
  ) AS v(id, email, display_name, password_hash)
ON CONFLICT (email) DO NOTHING;

INSERT INTO api_tokens (id, user_id, name, token_hash, expires_at)
(
    SELECT
        'demo-alice-mcp-readonly', -- id
        u.id,                      -- user_id
        'mcp-readonly',            -- name
        encode(digest('REPLACE_ME_ALICE_MCP_TOKEN_32_CHARS_MIN', 'sha256'), 'hex'), -- token_hash
        NULL                       -- expires_at
    FROM users u
    WHERE u.email = 'alice@example.com'
)
ON CONFLICT DO NOTHING;
