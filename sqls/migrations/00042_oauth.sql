-- OAuth 2.1 authorization for the MCP read-only endpoint.
--
-- The application is both the authorization server and the resource server.
-- MCP clients discover the authorization server through the protected resource
-- metadata, register with dynamic client registration, then use the
-- authorization-code flow with PKCE S256. Access tokens are opaque, so the
-- resource server validates them in the database and a revocation takes effect
-- immediately.

CREATE TABLE oauth_clients (
    id                         TEXT        NOT NULL PRIMARY KEY,
    name                       TEXT        NOT NULL
        CHECK (char_length(name) BETWEEN 1 AND 100),
    redirect_uris              JSONB       NOT NULL
        CHECK (
            jsonb_typeof(redirect_uris) = 'array'
            AND jsonb_array_length(redirect_uris) BETWEEN 1 AND 10
        ),
    token_endpoint_auth_method TEXT        NOT NULL DEFAULT 'client_secret_basic'
        CHECK (token_endpoint_auth_method IN ('none', 'client_secret_basic', 'client_secret_post')),
    client_secret_hash         TEXT,
    grant_types                TEXT[]      NOT NULL
        DEFAULT ARRAY['authorization_code', 'refresh_token']::text[]
        CHECK (grant_types <@ ARRAY['authorization_code', 'refresh_token']::text[]),
    created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at               TIMESTAMPTZ,

    CONSTRAINT oauth_clients_secret_consistency CHECK (
        (token_endpoint_auth_method = 'none' AND client_secret_hash IS NULL)
        OR
        (token_endpoint_auth_method <> 'none' AND client_secret_hash IS NOT NULL)
    )
);

COMMENT ON TABLE oauth_clients IS
    'OAuth clients registered by MCP clients through dynamic client registration. A confidential client keeps only the SHA-256 hash of its secret.';

COMMENT ON COLUMN oauth_clients.redirect_uris IS
    'Exact redirect URIs registered by the client. The authorization endpoint compares a request URI with this array; no prefix or wildcard match is allowed.';

COMMENT ON COLUMN oauth_clients.token_endpoint_auth_method IS
    'How the client authenticates at the token endpoint: none for a public client using PKCE, or a client secret sent with Basic or in the form body.';

COMMENT ON COLUMN oauth_clients.grant_types IS
    'Grant types the client may use. The default registers both the authorization-code grant and refresh-token rotation.';

CREATE TABLE oauth_grants (
    id           TEXT        NOT NULL PRIMARY KEY,
    user_id      TEXT        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_id    TEXT        NOT NULL REFERENCES oauth_clients(id) ON DELETE RESTRICT,
    resource     TEXT        NOT NULL
        CHECK (char_length(resource) BETWEEN 1 AND 500),
    scopes       TEXT[]      NOT NULL
        CHECK (
            'mcp:read' = ANY(scopes)
            AND scopes <@ ARRAY['mcp:read', 'offline_access']::text[]
        ),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at TIMESTAMPTZ,
    revoked_at   TIMESTAMPTZ
);

-- One active grant per user, client and resource. A revoked grant stays in the
-- table for the audit trail, and a new authorization creates a new row.
CREATE UNIQUE INDEX idx_oauth_grants_active
    ON oauth_grants (user_id, client_id, resource)
    WHERE revoked_at IS NULL;

CREATE INDEX idx_oauth_grants_user_id
    ON oauth_grants (user_id);

COMMENT ON TABLE oauth_grants IS
    'A user consent to one OAuth client for one resource. Revoking a grant invalidates every access and refresh token that refers to it.';

COMMENT ON COLUMN oauth_grants.scopes IS
    'Scopes granted by the user. The MCP resource always requires mcp:read; offline_access only records that the client may keep a refresh token.';

CREATE TABLE oauth_authorization_codes (
    id             TEXT        NOT NULL PRIMARY KEY,
    code_hash      TEXT        NOT NULL UNIQUE,
    grant_id       TEXT        NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
    client_id      TEXT        NOT NULL REFERENCES oauth_clients(id) ON DELETE RESTRICT,
    user_id        TEXT        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    redirect_uri   TEXT        NOT NULL
        CHECK (char_length(redirect_uri) BETWEEN 1 AND 2048),
    code_challenge TEXT        NOT NULL
        CHECK (char_length(code_challenge) BETWEEN 43 AND 128),
    resource       TEXT        NOT NULL
        CHECK (char_length(resource) BETWEEN 1 AND 500),
    scopes         TEXT[]      NOT NULL
        CHECK (
            'mcp:read' = ANY(scopes)
            AND scopes <@ ARRAY['mcp:read', 'offline_access']::text[]
        ),
    expires_at     TIMESTAMPTZ NOT NULL,
    used_at        TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_oauth_authorization_codes_expires_at
    ON oauth_authorization_codes (expires_at);

CREATE INDEX idx_oauth_authorization_codes_grant_id
    ON oauth_authorization_codes (grant_id);

COMMENT ON TABLE oauth_authorization_codes IS
    'Short-lived authorization codes. Only the SHA-256 hash is stored; a code is consumed by one successful token exchange.';

COMMENT ON COLUMN oauth_authorization_codes.code_challenge IS
    'PKCE S256 challenge. The token endpoint verifies base64url(SHA-256(code_verifier)) against this value.';

CREATE TABLE oauth_tokens (
    id         TEXT        NOT NULL PRIMARY KEY,
    grant_id   TEXT        NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
    kind       TEXT        NOT NULL CHECK (kind IN ('access', 'refresh')),
    token_hash TEXT        NOT NULL UNIQUE,
    scopes     TEXT[]      NOT NULL
        CHECK (
            'mcp:read' = ANY(scopes)
            AND scopes <@ ARRAY['mcp:read', 'offline_access']::text[]
        ),
    resource   TEXT        NOT NULL
        CHECK (char_length(resource) BETWEEN 1 AND 500),
    expires_at TIMESTAMPTZ NOT NULL,
    rotated_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT oauth_tokens_rotated_only_refresh CHECK (
        kind = 'refresh' OR rotated_at IS NULL
    )
);

CREATE INDEX idx_oauth_tokens_grant_id
    ON oauth_tokens (grant_id);

CREATE INDEX idx_oauth_tokens_expires_at
    ON oauth_tokens (expires_at);

COMMENT ON TABLE oauth_tokens IS
    'Opaque OAuth access and refresh tokens. Only the SHA-256 hash is stored. A rotated refresh token is kept to detect reuse.';

COMMENT ON COLUMN oauth_tokens.rotated_at IS
    'When a refresh token was exchanged. Presenting a rotated token again revokes the whole grant.';

COMMENT ON COLUMN oauth_tokens.revoked_at IS
    'When one token was revoked without revoking its grant, such as an access token revoked through /oauth/revoke.';

ALTER TABLE mcp_access_log
    ADD COLUMN oauth_grant_id TEXT REFERENCES oauth_grants(id) ON DELETE SET NULL,
    ADD COLUMN oauth_client_id TEXT REFERENCES oauth_clients(id) ON DELETE SET NULL,
    ADD COLUMN oauth_client_name TEXT;

COMMENT ON COLUMN mcp_access_log.oauth_grant_id IS
    'OAuth grant that authorized the tool call; NULL for a call made with an API token.';

COMMENT ON COLUMN mcp_access_log.oauth_client_id IS
    'OAuth client that received the access token; NULL for a call made with an API token.';

COMMENT ON COLUMN mcp_access_log.oauth_client_name IS
    'Client name copied when the token was issued, so the log stays readable after a client row is removed.';
