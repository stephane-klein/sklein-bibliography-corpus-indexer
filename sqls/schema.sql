-- Example schema — replace with your actual consolidated schema
-- The executable path is migrations + functions.sql; this file is a reference.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_search CASCADE;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- generate_nanoid(), immutable_unaccent() and immutable_authors_text() are
-- defined in sqls/functions.sql.

CREATE DOMAIN nanoid AS TEXT
    CONSTRAINT nanoid_format CHECK (VALUE ~ '^[0-9a-z]{10}$');

-- Content tree imported from contents/. A row is either:
--   - a work or a part without its own Markdown file (container node:
--     markdown_source_file IS NULL, content = '');
--   - a section backed by a Markdown file (chapter, preface, ...);
--   - a derived node (summary, analysis, translation, ...) with
--     derivative_kind set. It can have a body without a Markdown file.
-- parent_id links a node to its parent, depth is the tree depth (0 = work)
-- and position orders siblings. level is reserved for the future summary
-- abstraction levels and is not stored yet.
-- markdown_source_file is relative to contents/; metadata stores the
-- frontmatter and the breadcrumb used by search results.
-- The corpus is derived from contents/ and the embedding sidecars. These tables
-- are unlogged: a crash truncates them and a re-import rebuilds them (ADR 004).
-- Exception: content_node_source_files is logged. It links a book to objects in
-- S3 that are not rebuilt from contents/ once the binaries leave the corpus
-- repository, so the link must survive a crash.
CREATE UNLOGGED TABLE hierarchical_content_nodes (
    id                                        SERIAL PRIMARY KEY,
    created_at                                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at                                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    nanoid                                    nanoid NOT NULL UNIQUE DEFAULT generate_nanoid(10),
    slug                                      TEXT NOT NULL UNIQUE,
    parent_id                                 INTEGER
        REFERENCES hierarchical_content_nodes(id) ON DELETE CASCADE,
    depth                                     INTEGER NOT NULL DEFAULT 0 CHECK (depth >= 0),
    position                                  INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
    title                                     TEXT NOT NULL,
    content                                   TEXT NOT NULL DEFAULT '',
    source_url                                TEXT,
    source_kind                               TEXT
        CHECK (source_kind IS NULL OR source_kind IN ('epub', 'web', 'video', 'pdf')),
    derivative_kind                           TEXT,
    derivative_variant                        TEXT,
    language                                  TEXT NOT NULL DEFAULT 'fr'
        CHECK (language IN ('fr', 'en')),
    content_fr                                TEXT
        GENERATED ALWAYS AS (CASE WHEN language = 'fr' THEN content END) STORED,
    content_en                                TEXT
        GENERATED ALWAYS AS (CASE WHEN language = 'en' THEN content END) STORED,
    authors                                   TEXT[] NOT NULL DEFAULT '{}',
    original_published_date                   TEXT
        CHECK (original_published_date ~ '^[0-9]{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12][0-9]|3[01]))?)?$'),
    video_duration_seconds                    INTEGER
        CHECK (video_duration_seconds > 0),
    markdown_source_file                      TEXT UNIQUE,
    markdown_source_file_hash                 TEXT,
    markdown_source_file_estimate_token_count INTEGER NOT NULL
        CHECK (markdown_source_file_estimate_token_count >= 0),
    metadata                                  JSONB NOT NULL DEFAULT '{}'::jsonb,
    owner_user_id                             TEXT
        REFERENCES users(id) ON DELETE SET NULL,
    verified_at                               TIMESTAMPTZ,
    verified_by_user_id                       TEXT
        REFERENCES users(id) ON DELETE SET NULL,
    CONSTRAINT hierarchical_content_nodes_file_consistency CHECK (
        (markdown_source_file IS NULL AND markdown_source_file_hash IS NULL)
        OR
        (markdown_source_file IS NOT NULL AND markdown_source_file_hash IS NOT NULL)
    ),
    CONSTRAINT hierarchical_content_nodes_container_empty_content CHECK (
        markdown_source_file IS NOT NULL
        OR content = ''
        OR derivative_kind IS NOT NULL
    ),
    CONSTRAINT hierarchical_content_nodes_derivative_kind_check CHECK (
        derivative_kind IS NULL
        OR derivative_kind IN (
            'summary',
            'synthesis',
            'analysis',
            'comparison',
            'translation',
            'extraction',
            'compilation',
            'collation'
        )
    ),
    CONSTRAINT hierarchical_content_nodes_derivative_variant_check CHECK (
        derivative_variant IS NULL
        OR (derivative_kind IS NOT NULL AND length(derivative_variant) > 0)
    )
);

COMMENT ON COLUMN hierarchical_content_nodes.owner_user_id IS
    'User who imported the node. The migration assigns existing nodes to the first active administrator. Lost when the unlogged corpus table is truncated.';
COMMENT ON COLUMN hierarchical_content_nodes.verified_at IS
    'When the owner marked the document verified; NULL means not verified. Lost when the unlogged corpus table is truncated.';
COMMENT ON COLUMN hierarchical_content_nodes.verified_by_user_id IS
    'The owner who marked the node verified; NULL when the document is not verified or the account was deleted.';

CREATE INDEX idx_hierarchical_content_nodes_original_published_date
    ON hierarchical_content_nodes (original_published_date DESC NULLS LAST, id DESC);

CREATE INDEX idx_hierarchical_content_nodes_parent_position
    ON hierarchical_content_nodes (parent_id, position);

-- PostgreSQL maintains this index transactionally on every INSERT, UPDATE and
-- DELETE. No application code is required in the sync endpoint.
-- One ParadeDB index per table, one stemmer per field. content stays the
-- source of truth; content_fr and content_en are the two generated fields
-- the index actually tokenizes.
CREATE INDEX idx_hierarchical_content_nodes_bm25
    ON hierarchical_content_nodes
    USING paradedb (
        id,
        (content_fr::pdb.simple('stemmer=french', 'ascii_folding=true')),
        (content_en::pdb.simple('stemmer=english', 'ascii_folding=true')),
        (authors::pdb.literal),
        (original_published_date::pdb.literal),
        created_at,
        updated_at
    );

-- Partial, accent-insensitive filters on the bibliographic metadata. The title
-- and author fields use ILIKE on the unaccented expressions; these GIN trigram
-- indexes accelerate the pattern match.
CREATE INDEX idx_hierarchical_content_nodes_title_unaccent_trgm
    ON hierarchical_content_nodes
    USING GIN (immutable_unaccent(title) gin_trgm_ops);

CREATE INDEX idx_hierarchical_content_nodes_authors_unaccent_trgm
    ON hierarchical_content_nodes
    USING GIN (immutable_unaccent(immutable_authors_text(authors)) gin_trgm_ops);

-- Sources of a derived content node. One row per source. A derivative can have
-- one source (a summary) or several (a synthesis, a comparison). role says how
-- a source participates; position orders the sources.
CREATE UNLOGGED TABLE content_node_sources (
    node_id                INTEGER NOT NULL
        REFERENCES hierarchical_content_nodes(id) ON DELETE CASCADE,
    source_content_node_id INTEGER NOT NULL
        REFERENCES hierarchical_content_nodes(id) ON DELETE CASCADE,
    role                   TEXT NOT NULL DEFAULT 'primary'
        CHECK (role IN ('primary', 'secondary', 'compared')),
    position               INTEGER NOT NULL DEFAULT 0
        CHECK (position >= 0),
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (node_id, source_content_node_id),
    CONSTRAINT content_node_sources_no_self_reference
        CHECK (node_id <> source_content_node_id),
    CONSTRAINT content_node_sources_unique_position
        UNIQUE (node_id, position)
);

CREATE INDEX idx_content_node_sources_source
    ON content_node_sources (source_content_node_id);

COMMENT ON TABLE content_node_sources
    IS 'Sources of a derived content node; one row per source.';
COMMENT ON COLUMN content_node_sources.node_id
    IS 'The derived content node.';
COMMENT ON COLUMN content_node_sources.source_content_node_id
    IS 'A source content node of the derived node.';
COMMENT ON COLUMN content_node_sources.role
    IS 'How the source participates: primary, secondary or compared.';
COMMENT ON COLUMN content_node_sources.position
    IS 'Order of the source within the derivative.';

-- EPUB/PDF source files stored in object storage. One row per file of a root
-- book node. The table is permanent (logged) on purpose:
--   - a permanent table cannot reference the unlogged hierarchical_content_nodes;
--   - the link between a book and its objects must survive a crash, because the
--     objects are not rebuilt from contents/ once the binaries leave the corpus.
-- node_slug is the stable root slug of the book; a re-import recreates the same
-- slug. The table accepts several formats per book (for example EPUB and PDF).
CREATE TABLE content_node_source_files (
    id           BIGSERIAL PRIMARY KEY,
    node_slug    TEXT NOT NULL CHECK (length(node_slug) > 0),
    object_key   TEXT NOT NULL UNIQUE CHECK (length(object_key) > 0),
    file_name    TEXT NOT NULL CHECK (length(file_name) > 0),
    content_type TEXT NOT NULL CHECK (content_type IN ('application/epub+zip', 'application/pdf')),
    byte_size    BIGINT NOT NULL CHECK (byte_size >= 0),
    sha256       TEXT NOT NULL CHECK (sha256 ~ '^sha256:[0-9a-f]{64}$'),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (node_slug, file_name)
);

COMMENT ON TABLE content_node_source_files
    IS 'EPUB/PDF source files stored in object storage; one row per file of a root book node.';
COMMENT ON COLUMN content_node_source_files.node_slug
    IS 'Slug of the root book node; no foreign key because hierarchical_content_nodes is unlogged.';
COMMENT ON COLUMN content_node_source_files.object_key
    IS 'Key of the object in the S3 bucket, under books/<slug>/<file_name>.';
COMMENT ON COLUMN content_node_source_files.sha256
    IS 'SHA-256 of the file, in sha256:<hex> format.';

-- Chunk-level retrieval table. One row per sidecar chunk; the vector dimension
-- is fixed to 1024 for the Voyage 4 series.
CREATE UNLOGGED TABLE content_chunks (
    id                        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),

    content_node_id           INTEGER NOT NULL
        REFERENCES hierarchical_content_nodes(id) ON DELETE CASCADE,
    markdown_source_file      TEXT NOT NULL,
    markdown_source_file_hash TEXT NOT NULL
        CHECK (markdown_source_file_hash ~ '^sha256:[0-9a-f]{64}$'),

    chunk_index               INTEGER NOT NULL CHECK (chunk_index >= 0),
    heading_path              TEXT NOT NULL,
    content                   TEXT NOT NULL,
    content_token_count       INTEGER NOT NULL CHECK (content_token_count >= 0),
    start_seconds             INTEGER CHECK (start_seconds >= 0),
    quote_kind                TEXT CHECK (quote_kind IN ('exergue', 'citation')),
    quote_attribution         TEXT,

    embedding_provider        TEXT,
    embedding_model           TEXT,
    embedding_dimension       INTEGER,
    embedding_strategy        TEXT NOT NULL DEFAULT 'standard',
    embedding_input_format    TEXT NOT NULL DEFAULT 'heading_path_quote_text_v2',
    embedding_input_type      TEXT NOT NULL DEFAULT 'document',
    embedding                 vector(1024),

    metadata                  JSONB NOT NULL DEFAULT '{}'::jsonb,

    CONSTRAINT content_chunks_node_chunk_unique
        UNIQUE (content_node_id, chunk_index),
    CONSTRAINT content_chunks_quote_attribution_requires_kind CHECK (
        quote_attribution IS NULL OR quote_kind IS NOT NULL
    ),
    CONSTRAINT content_chunks_embedding_consistent CHECK (
        (embedding IS NULL
            AND embedding_provider IS NULL
            AND embedding_model IS NULL
            AND embedding_dimension IS NULL)
        OR
        (embedding IS NOT NULL
            AND embedding_provider IS NOT NULL
            AND embedding_model IS NOT NULL
            AND embedding_dimension = 1024)
    )
);

COMMENT ON COLUMN content_chunks.start_seconds IS
    'Start of the passage in the source video, in seconds; null when the chunk has no timecode.';
COMMENT ON COLUMN content_chunks.quote_kind IS
    'Quotation type: exergue (opening epigraph) or citation; null for ordinary text.';
COMMENT ON COLUMN content_chunks.quote_attribution IS
    'Attribution extracted from a quotation, without the leading em dash; null when unattributed or not a quote.';

CREATE INDEX idx_content_chunks_markdown_source_file
    ON content_chunks (markdown_source_file);

CREATE INDEX idx_content_chunks_embedding_model
    ON content_chunks (embedding_model);

CREATE INDEX idx_content_chunks_embedding_hnsw
    ON content_chunks
    USING hnsw (embedding vector_cosine_ops)
    WHERE embedding IS NOT NULL;

CREATE INDEX idx_content_chunks_bm25
    ON content_chunks
    USING paradedb (
        id,
        (content::pdb.simple('stemmer=french', 'ascii_folding=true')),
        (markdown_source_file::pdb.literal),
        (embedding_model::pdb.literal)
    );

-- Query embedding cache for semantic search. Only query vectors live here; the
-- document vectors are in content_chunks. The query text is not stored, only
-- its SHA-256 hash. No purge yet: last_used_at and hit_count feed a future
-- retention policy.
CREATE UNLOGGED TABLE query_embedding_cache (
    id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    hit_count            INTEGER NOT NULL DEFAULT 1 CHECK (hit_count >= 1),

    query_hash           TEXT NOT NULL CHECK (query_hash ~ '^sha256:[0-9a-f]{64}$'),
    embedding_provider   TEXT NOT NULL,
    embedding_model      TEXT NOT NULL,
    embedding_dimension  INTEGER NOT NULL CHECK (embedding_dimension > 0),
    embedding            vector NOT NULL,

    CONSTRAINT query_embedding_cache_key_unique UNIQUE (
        query_hash,
        embedding_provider,
        embedding_model,
        embedding_dimension
    ),
    CONSTRAINT query_embedding_cache_dimension_matches
        CHECK (vector_dims(embedding) = embedding_dimension)
);

CREATE TABLE users (
    id              TEXT                     NOT NULL PRIMARY KEY,
    email           TEXT                     NOT NULL UNIQUE,
    display_name    TEXT                     NOT NULL,
    password_hash   TEXT,
    oidc_issuer     TEXT,
    oidc_subject    TEXT,
    locale          TEXT,
    home_page       TEXT                     NOT NULL DEFAULT 'welcome',
    is_active       BOOLEAN                  NOT NULL DEFAULT TRUE,
    invitation_quota INTEGER                 NOT NULL DEFAULT 0,
    is_admin        BOOLEAN                  NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    consent_welcome_completed_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),

    CONSTRAINT users_locale_check CHECK (locale IS NULL OR locale IN ('en', 'fr')),
    CONSTRAINT users_home_page_check CHECK (home_page IN ('welcome', 'collections', 'documents')),
    CONSTRAINT users_invitation_quota_check CHECK (invitation_quota >= -1)
);

COMMENT ON COLUMN users.locale IS
    'Language saved from /my/preference; NULL means no preference, so pages and emails fall back to the base locale (en).';

COMMENT ON COLUMN users.home_page IS
    'Page opened when a signed-in user visits /; defaults to welcome.';

COMMENT ON COLUMN users.invitation_quota IS
    'Invitations this user may have active: -1 = unlimited, 0 = not allowed, N > 0 = N active invitations. An active invitation is awaiting moderation, pending or accepted; expired and revoked invitations do not count.';

COMMENT ON COLUMN users.is_admin IS
    'Grants access to the moderation pages /admin/invitations and /admin/users, including invitation quota changes. An administrator''s own invitations are approved at creation. Set through the admin API, the add-user CLI or the demo seed.';

COMMENT ON COLUMN users.consent_welcome_completed_at IS
    'When the account completed the one-time /consent/welcome screen. NULL means the screen is still required. Signup and invitation acceptance set NULL explicitly; every other insert path defaults to the creation time.';

COMMENT ON CONSTRAINT users_locale_check ON users IS
    'Only the locales the application can render; NULL means no preference and falls back to the base locale.';

COMMENT ON CONSTRAINT users_home_page_check ON users IS
    'Only the pages the application can open as a home page.';

CREATE UNIQUE INDEX idx_users_oidc ON users (oidc_issuer, oidc_subject)
    WHERE oidc_issuer IS NOT NULL AND oidc_subject IS NOT NULL;

-- trigger_users_before_update_set_updated_at() is defined in sqls/functions.sql.
CREATE TRIGGER users_set_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW
    EXECUTE FUNCTION trigger_users_before_update_set_updated_at();

COMMENT ON TRIGGER users_set_updated_at ON users IS
    'Sets users.updated_at on every UPDATE so the column cannot go stale when a caller forgets it.';

CREATE TABLE collections (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    nanoid        nanoid NOT NULL UNIQUE DEFAULT generate_nanoid(10),
    owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slug          TEXT NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    title         TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
    draft         BOOLEAN NOT NULL DEFAULT true,
    visibility    TEXT NOT NULL DEFAULT 'private'
        CHECK (visibility IN ('private', 'shared', 'public')),
    body_html     TEXT NOT NULL DEFAULT ''
        CHECK (octet_length(body_html) <= 262144),
    body_js       TEXT NOT NULL DEFAULT ''
        CHECK (octet_length(body_js) <= 65536),
    UNIQUE (owner_user_id, slug)
);

COMMENT ON TABLE collections IS
    'A user-curated page that presents books and documents and scopes a RAG search.';
COMMENT ON COLUMN collections.nanoid IS
    'Stable public reference; the page URL is /collections/<nanoid>/<slug>.';
COMMENT ON COLUMN collections.slug IS
    'Human-readable segment, unique per owner.';
COMMENT ON COLUMN collections.draft IS
    'When true, only the owner can list, read or scope a search with the collection.';
COMMENT ON COLUMN collections.visibility IS
    'private: owner only; shared: owner and collection_shares; public: every signed-in user. Ignored while draft is true.';
COMMENT ON COLUMN collections.body_html IS
    'HTML body imported by the admin CLI; stored as-is and rendered under the application CSP.';
COMMENT ON COLUMN collections.body_js IS
    'Optional script served at /collections/<nanoid>/script.js; empty when the page has no interaction.';

CREATE INDEX idx_collections_owner_title ON collections (owner_user_id, title);

CREATE TABLE collection_items (
    collection_id BIGINT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    node_nanoid   nanoid NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (collection_id, node_nanoid)
);

COMMENT ON TABLE collection_items IS
    'The books and documents a collection presents; one row per content node nanoid.';
COMMENT ON COLUMN collection_items.node_nanoid IS
    'Content node nanoid, pinned by assign-nanoids; no foreign key because hierarchical_content_nodes is unlogged.';

CREATE INDEX idx_collection_items_node ON collection_items (node_nanoid);

CREATE TABLE collection_shares (
    collection_id BIGINT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (collection_id, user_id)
);

COMMENT ON TABLE collection_shares IS
    'Users a shared collection is visible to; only active when the collection is published and visibility = shared.';

CREATE INDEX idx_collection_shares_user ON collection_shares (user_id);

-- trigger_collections_before_update_set_updated_at() is defined in sqls/functions.sql.
CREATE TRIGGER collections_set_updated_at
    BEFORE UPDATE ON collections
    FOR EACH ROW
    EXECUTE FUNCTION trigger_collections_before_update_set_updated_at();

COMMENT ON TRIGGER collections_set_updated_at ON collections IS
    'Sets collections.updated_at on every UPDATE so the column cannot go stale when a caller forgets it.';

CREATE TABLE sessions (
    id          TEXT                     NOT NULL PRIMARY KEY,
    user_id     TEXT                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at  TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE INDEX idx_sessions_user_id ON sessions (user_id);

CREATE TABLE invitations (
    id                       BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    token                    TEXT                     NOT NULL UNIQUE DEFAULT generate_nanoid(32),
    inviter_user_id          TEXT                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    firstname                TEXT,
    lastname                 TEXT,
    email                    TEXT,
    phone                    TEXT,
    locale                   TEXT,
    granted_invitation_quota INTEGER                  NOT NULL DEFAULT 0,
    created_at               TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    expires_at               TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW() + INTERVAL '15 days',
    accepted_at              TIMESTAMP WITH TIME ZONE,
    accepted_user_id         TEXT                     REFERENCES users(id) ON DELETE SET NULL,
    revoked_at               TIMESTAMP WITH TIME ZONE,
    email_requested          BOOLEAN                  NOT NULL DEFAULT FALSE,
    approved_at              TIMESTAMP WITH TIME ZONE,
    rejected_at              TIMESTAMP WITH TIME ZONE,
    moderation_expires_at    TIMESTAMP WITH TIME ZONE,
    moderation_note          TEXT,
    moderator_message        TEXT,
    moderated_by_user_id     TEXT                     REFERENCES users(id) ON DELETE SET NULL,
    inviter_notified_at      TIMESTAMP WITH TIME ZONE,

    CONSTRAINT invitations_names_pair_check
        CHECK (
            (firstname IS NULL AND lastname IS NULL)
            OR (
                firstname IS NOT NULL
                AND lastname IS NOT NULL
                AND BTRIM(firstname) <> ''
                AND BTRIM(lastname) <> ''
            )
        ),
    CONSTRAINT invitations_email_not_blank
        CHECK (email IS NULL OR BTRIM(email) <> ''),
    CONSTRAINT invitations_phone_not_blank
        CHECK (phone IS NULL OR BTRIM(phone) <> ''),
    CONSTRAINT invitations_locale_check
        CHECK (locale IS NULL OR locale IN ('en', 'fr')),
    CONSTRAINT invitations_granted_quota_check
        CHECK (granted_invitation_quota >= -1),
    CONSTRAINT invitations_accepted_pair_check
        CHECK (accepted_user_id IS NULL OR accepted_at IS NOT NULL),
    CONSTRAINT invitations_moderation_note_not_blank
        CHECK (moderation_note IS NULL OR BTRIM(moderation_note) <> ''),
    CONSTRAINT invitations_moderator_message_check
        CHECK (
            moderator_message IS NULL
            OR (BTRIM(moderator_message) <> '' AND length(moderator_message) <= 2000)
        )
);

CREATE INDEX idx_invitations_inviter_user_id
    ON invitations (inviter_user_id, created_at DESC);

CREATE UNIQUE INDEX idx_invitations_accepted_user_id
    ON invitations (accepted_user_id)
    WHERE accepted_user_id IS NOT NULL;

-- Narrows the quota count to invitations the inviter did not revoke. The
-- expiry and acceptance parts depend on now(), so they stay in the query.
CREATE INDEX idx_invitations_active_inviter
    ON invitations (inviter_user_id)
    WHERE revoked_at IS NULL;

CREATE TABLE invitation_email_sends (
    id            BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    invitation_id BIGINT                   NOT NULL REFERENCES invitations(id) ON DELETE CASCADE,
    recipient     TEXT                     NOT NULL,
    sent_at       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    CONSTRAINT invitation_email_sends_recipient_not_blank
        CHECK (BTRIM(recipient) <> '')
);

CREATE INDEX idx_invitation_email_sends_invitation
    ON invitation_email_sends (invitation_id, sent_at DESC);

COMMENT ON TABLE invitation_email_sends IS
    'One row per invitation email successfully sent. A first send and each resend add a row.';

COMMENT ON COLUMN invitation_email_sends.recipient IS
    'Email address the invitation was sent to at that time.';

COMMENT ON COLUMN invitation_email_sends.sent_at IS
    'Time the email was handed to the SMTP server.';

COMMENT ON TABLE invitations IS
    'Invitation links created by a user. inviter_user_id is the sender; accepted_user_id is the account created from the link.';

COMMENT ON COLUMN invitations.token IS
    'Capability secret carried by the invitation URL and stored in clear so the owner can copy the link again. Only the owner reads it from /invitations.';

COMMENT ON COLUMN invitations.firstname IS
    'First name entered by the inviter. NULL together with lastname for an accepted invitation recorded by the admin user sync, which has no name pair; display the account display_name or email instead.';

COMMENT ON COLUMN invitations.lastname IS
    'Last name entered by the inviter. NULL together with firstname for an accepted invitation recorded by the admin user sync; see firstname.';

COMMENT ON COLUMN invitations.locale IS
    'Language chosen by the inviter for the invited account; NULL means no preference and the base locale (en) applies. The accept form can override it for the account.';

COMMENT ON COLUMN invitations.granted_invitation_quota IS
    'Value copied to users.invitation_quota when the invitation is accepted: -1 = unlimited, 0 = not allowed, N > 0 = N active invitations.';

COMMENT ON COLUMN invitations.expires_at IS
    'Last moment the link can create an account. An expired invitation no longer counts against the inviter quota.';

COMMENT ON COLUMN invitations.accepted_user_id IS
    'Account created from this invitation; NULL while the invitation is pending, or when that account was deleted.';

COMMENT ON COLUMN invitations.revoked_at IS
    'Set when the inviter cancels the link; a revoked invitation no longer counts against the quota.';

COMMENT ON COLUMN invitations.email_requested IS
    'The inviter asked for the invitation email to be sent. When moderation is on, the approval sends it.';

COMMENT ON COLUMN invitations.approved_at IS
    'Time the invitation was approved: at creation for an administrator, otherwise when a moderator approves it. NULL means the invitation is still waiting, was rejected, or was recorded already accepted by the admin user sync.';

COMMENT ON COLUMN invitations.rejected_at IS
    'Time the admin rejected the invitation. A rejected invitation frees its quota slot.';

COMMENT ON COLUMN invitations.moderation_expires_at IS
    'Last moment the admin can approve the invitation. The link validity starts at approval.';

COMMENT ON COLUMN invitations.moderation_note IS
    'Optional reason shown to the inviter when the admin rejects the invitation.';

COMMENT ON COLUMN invitations.moderator_message IS
    'Optional message from the inviter to the moderator. Visible only on /admin/invitations and in the admin notification email.';

COMMENT ON COLUMN invitations.moderated_by_user_id IS
    'Administrator who approved or rejected the invitation; NULL when the invitation was approved at creation or when the decision came from the admin token API.';

COMMENT ON COLUMN invitations.inviter_notified_at IS
    'Time the approval notification was sent to the inviter.';

COMMENT ON INDEX idx_invitations_accepted_user_id IS
    'A user account comes from at most one invitation, so each user has at most one parent in the invitation tree.';

CREATE TABLE api_tokens (
    id          TEXT                     NOT NULL PRIMARY KEY,
    user_id     TEXT                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        TEXT                     NOT NULL,
    token_hash  TEXT                     NOT NULL UNIQUE,
    last_used   TIMESTAMP WITH TIME ZONE,
    expires_at  TIMESTAMP WITH TIME ZONE,
    created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_api_tokens_user_id ON api_tokens (user_id);
CREATE UNIQUE INDEX idx_api_tokens_user_id_name ON api_tokens (user_id, name);

-- OAuth 2.1 authorization for the MCP read-only endpoint. The application is
-- both the authorization server and the resource server. Clients register with
-- DCR; tokens are opaque and only their SHA-256 hash is stored.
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

-- Audit log for MCP read-only tool calls. See 00016_mcp_access_log.sql,
-- 00017_mcp_access_log_tool_details.sql and
-- 00019_mcp_access_log_client_session.sql for the meaning of the embedding_*,
-- vectorize_*, result_*, tool_arguments and session columns.
CREATE TABLE mcp_access_log (
    id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

    tool_name            TEXT NOT NULL,
    transport_session_id TEXT,
    client_session_id    TEXT CHECK (
        client_session_id IS NULL OR char_length(client_session_id) <= 255
    ),
    token_id             TEXT REFERENCES api_tokens(id) ON DELETE SET NULL,
    oauth_grant_id       TEXT REFERENCES oauth_grants(id) ON DELETE SET NULL,
    oauth_client_id      TEXT REFERENCES oauth_clients(id) ON DELETE SET NULL,
    oauth_client_name    TEXT,
    user_id              TEXT REFERENCES users(id) ON DELETE SET NULL,
    client_name          TEXT,
    client_version       TEXT,
    ip                   TEXT,

    query                TEXT NOT NULL,
    purpose              TEXT CHECK (purpose IS NULL OR char_length(purpose) <= 400),
    tool_arguments       JSONB NOT NULL DEFAULT '{}'::jsonb,
    success              BOOLEAN NOT NULL,
    error_stage          TEXT CHECK (error_stage IN ('validation', 'embedding', 'database')),

    duration_ms          INTEGER,
    embedding_ms         INTEGER,
    embedding_model      TEXT,
    vectorize_calls      INTEGER NOT NULL DEFAULT 0 CHECK (vectorize_calls >= 0),
    vectorize_cache_hits INTEGER NOT NULL DEFAULT 0 CHECK (vectorize_cache_hits >= 0),
    embedding_tokens     INTEGER NOT NULL DEFAULT 0 CHECK (embedding_tokens >= 0),
    embedding_cost_usd   NUMERIC(14, 8) NOT NULL DEFAULT 0 CHECK (embedding_cost_usd >= 0),

    input_chars          INTEGER,
    output_chars         INTEGER,
    result_count         INTEGER CHECK (result_count IS NULL OR result_count >= 0),
    result_total         INTEGER CHECK (result_total IS NULL OR result_total >= 0),
    result_meta          JSONB NOT NULL DEFAULT '{}'::jsonb,
    truncated            BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX idx_mcp_access_log_created_at
    ON mcp_access_log (created_at DESC);

CREATE INDEX idx_mcp_access_log_user_created_at
    ON mcp_access_log (user_id, created_at DESC);

CREATE TABLE password_reset_tokens (
    id         TEXT                     NOT NULL PRIMARY KEY,
    user_id    TEXT                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT                     NOT NULL UNIQUE,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    used       BOOLEAN                  NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_password_reset_tokens_user_id ON password_reset_tokens (user_id);

CREATE TABLE magic_link_tokens (
    id         TEXT                     NOT NULL PRIMARY KEY,
    user_id    TEXT                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT                     NOT NULL UNIQUE,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    used       BOOLEAN                  NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_magic_link_tokens_user_id ON magic_link_tokens (user_id);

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

-- Anti-brute-force: records sign-in attempts (password, magic link, sign-in
-- code and OPDS Basic auth) so the server can throttle repeated failures per
-- client IP and per email.
CREATE TABLE IF NOT EXISTS login_attempts (
    id           BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ip           TEXT         NOT NULL,
    email        TEXT         NOT NULL,
    action       TEXT         NOT NULL CHECK (action IN ('password', 'magic_link', 'opds', 'login_code')),
    success      BOOLEAN      NOT NULL,
    attempted_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_login_attempts_ip
    ON login_attempts (ip, attempted_at DESC);

CREATE INDEX IF NOT EXISTS idx_login_attempts_email
    ON login_attempts (email, attempted_at DESC);

COMMENT ON TABLE login_attempts IS
    'Sign-in attempts behind the throttle: failures are counted per client IP and per email within the application window; a successful password or sign-in code clears the rows for that IP and email, and OPDS authentication clears its own rows.';

-- ─────────────────────────────────────────────────────────────────────────────
-- Consent collection
-- ─────────────────────────────────────────────────────────────────────────────
-- The executable path is the migration 00040_consent.sql. The declarations live
-- in consent_config_versions; consent_answers is the proof.

CREATE TABLE consent_config_versions (
    id          BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    revision    TIMESTAMP WITH TIME ZONE NOT NULL,
    fingerprint TEXT                     NOT NULL,
    document    JSONB                    NOT NULL,
    applied_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    CONSTRAINT consent_config_versions_fingerprint_check
        CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    CONSTRAINT consent_config_versions_document_check
        CHECK (jsonb_typeof(document) = 'object')
);

CREATE INDEX idx_consent_config_versions_latest
    ON consent_config_versions (id DESC);

COMMENT ON TABLE consent_config_versions IS
    'Append-only consent configuration history. The latest row is the current configuration; older rows keep the exact document an answer can reference.';

COMMENT ON COLUMN consent_config_versions.revision IS
    'Human label of the configuration: the YAML revision when provided, otherwise the sync time. The grace uses applied_at and each consent availableAt, not this column.';

COMMENT ON COLUMN consent_config_versions.fingerprint IS
    'SHA-256 of the configuration content (system settings and consent policies), excluding the revision and the runtime availableAt. The latest row decides the current configuration; a retry of the same content inserts nothing.';

COMMENT ON COLUMN consent_config_versions.document IS
    'The parsed configuration: system settings, consents, content fingerprints, policies and each consent availableAt.';

COMMENT ON COLUMN consent_config_versions.applied_at IS
    'Time the configuration reached the database. The first row containing an id and version gives that version its availableAt.';

CREATE OR REPLACE FUNCTION trigger_consent_config_versions_after_insert_notify()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_notify('consent_config_changed', NEW.fingerprint);
    RETURN NEW;
END;
$$;

CREATE TRIGGER consent_config_versions_notify
AFTER INSERT ON consent_config_versions
FOR EACH ROW
EXECUTE FUNCTION trigger_consent_config_versions_after_insert_notify();

COMMENT ON TRIGGER consent_config_versions_notify ON consent_config_versions IS
    'Sends pg_notify on consent_config_changed so every application instance reloads the configuration.';

CREATE TABLE consent_answers (
    id                    BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id               TEXT                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    statement_id          TEXT                     NOT NULL,
    statement_version     INTEGER                  NOT NULL,
    statement_fingerprint TEXT                     NOT NULL,
    config_revision       TIMESTAMP WITH TIME ZONE NOT NULL,
    kind                  TEXT                     NOT NULL,
    accepted              BOOLEAN,
    option_id             TEXT,
    answered_at           TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    CONSTRAINT consent_answers_statement_id_check
        CHECK (statement_id ~ '^[a-z][a-z0-9_]{0,63}$'),
    CONSTRAINT consent_answers_version_check
        CHECK (statement_version >= 1),
    CONSTRAINT consent_answers_fingerprint_check
        CHECK (statement_fingerprint ~ '^[0-9a-f]{64}$'),
    CONSTRAINT consent_answers_kind_check
        CHECK (kind IN ('boolean', 'single_choice')),
    CONSTRAINT consent_answers_shape_check
        CHECK (
            (kind = 'boolean' AND accepted IS NOT NULL AND option_id IS NULL)
            OR (
                kind = 'single_choice'
                AND accepted IS NULL
                AND option_id IS NOT NULL
                AND BTRIM(option_id) <> ''
            )
        )
);

CREATE INDEX idx_consent_answers_user_statement
    ON consent_answers (user_id, statement_id, answered_at DESC, id DESC);

COMMENT ON TABLE consent_answers IS
    'Append-only consent proof. A change of mind inserts a new row; the current answer is the latest row per statement. The text itself stays in consent_config_versions.';

COMMENT ON COLUMN consent_answers.statement_version IS
    'Version read by the user. Only this value decides whether the answer is current; the content fingerprint and the config revision are audit data.';

COMMENT ON COLUMN consent_answers.statement_fingerprint IS
    'SHA-256 of the question content (title, description, document, options, kind) at answer time. It ties the answer to the exact text in consent_config_versions.';

COMMENT ON COLUMN consent_answers.config_revision IS
    'Revision of the configuration current when the user answered. Audit data; the grace uses applied_at and availableAt.';

CREATE TABLE user_activity (
    user_id         TEXT                     NOT NULL PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    last_seen_at    TIMESTAMP WITH TIME ZONE NOT NULL,
    last_browser_at TIMESTAMP WITH TIME ZONE
);

COMMENT ON TABLE user_activity IS
    'One row per user: the last authenticated activity, used by the activity throttle and the connection grace counters. Consent-gated presence history lives in activity_visits, activity_presence and activity_days. The row is written at most once per activity throttle.';

COMMENT ON COLUMN user_activity.last_browser_at IS
    'Last activity sample from a browser session; NULL when activity only came from API tokens. Used as the browser activity throttle so API traffic does not hide browser presence.';

CREATE TABLE consent_activity (
    user_id            TEXT                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    consent_id         TEXT                     NOT NULL,
    consent_version    INTEGER                  NOT NULL,
    connection_count   INTEGER                  NOT NULL DEFAULT 0,
    last_connection_at TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY (user_id, consent_id, consent_version),

    CONSTRAINT consent_activity_consent_id_check
        CHECK (consent_id ~ '^[a-z][a-z0-9_]{0,63}$'),
    CONSTRAINT consent_activity_version_check
        CHECK (consent_version >= 1),
    CONSTRAINT consent_activity_count_check
        CHECK (connection_count >= 0)
);

CREATE INDEX idx_consent_activity_form
    ON consent_activity (consent_id, consent_version);

COMMENT ON TABLE consent_activity IS
    'Connection counter per user, consent and version for a grace based on connections. Only the current version is kept; sync_consent_config deletes orphan rows.';

COMMENT ON COLUMN consent_activity.connection_count IS
    'Connections counted since the consent version became available. A new connection after the inactivity gap increments it. The threshold allows N grace connections; the next one makes the consent mandatory.';

CREATE TABLE activity_visits (
    id           BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      TEXT                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    started_at   TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    CONSTRAINT activity_visits_order_check
        CHECK (last_seen_at >= started_at)
);

CREATE INDEX idx_activity_visits_user_last_seen
    ON activity_visits (user_id, last_seen_at DESC);

CREATE INDEX idx_activity_visits_started_at
    ON activity_visits (started_at DESC);

COMMENT ON TABLE activity_visits IS
    'Presence visits for accounts at the precise consent level. A visit is a run of activity without a gap longer than 30 minutes. There is no automatic purge for now; rows are deleted when the account is deleted or the consent is lowered.';

COMMENT ON COLUMN activity_visits.started_at IS
    'First activity sample of the visit. Estimated to the activity throttle (5 minutes by default).';

COMMENT ON COLUMN activity_visits.last_seen_at IS
    'Latest activity sample of the visit. The visit duration is last_seen_at - started_at.';

CREATE TABLE activity_presence (
    visit_id     BIGINT                   NOT NULL REFERENCES activity_visits(id) ON DELETE CASCADE,
    bucket_start TIMESTAMP WITH TIME ZONE NOT NULL,

    PRIMARY KEY (visit_id, bucket_start),

    CONSTRAINT activity_presence_bucket_check
        CHECK (bucket_start = to_timestamp(floor(extract(epoch FROM bucket_start) / 900) * 900))
);

CREATE INDEX idx_activity_presence_bucket_start
    ON activity_presence (bucket_start);

COMMENT ON TABLE activity_presence IS
    '15-minute presence buckets of a precise visit. A bucket records that at least one activity sample fell in the slot; it is not a measure of continuous activity. Deleted with its visit.';

CREATE TABLE activity_days (
    user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day         DATE    NOT NULL,
    visit_count INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (user_id, day),

    CONSTRAINT activity_days_visit_count_check
        CHECK (visit_count >= 1)
);

CREATE INDEX idx_activity_days_day
    ON activity_days (day);

COMMENT ON TABLE activity_days IS
    'Daily active summary kept for accounts at the precise and daily consent levels. A row means the account was active on that day. Days are cut in Europe/Paris. Kept until the account is deleted or the consent is withdrawn.';

COMMENT ON COLUMN activity_days.day IS
    'Calendar day in Europe/Paris, not UTC.';

COMMENT ON COLUMN activity_days.visit_count IS
    'Number of visits started on that day. An active day that only continues a visit from the previous day gets a count of 1. No duration is stored at the daily level.';

CREATE TABLE activity_admin_views (
    admin_user_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_user_id TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    viewed_on      DATE    NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Europe/Paris')::DATE),
    view_count     INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (admin_user_id, target_user_id, viewed_on),

    CONSTRAINT activity_admin_views_count_check
        CHECK (view_count >= 1),
    CONSTRAINT activity_admin_views_distinct_check
        CHECK (admin_user_id <> target_user_id)
);

CREATE INDEX idx_activity_admin_views_target
    ON activity_admin_views (target_user_id, viewed_on DESC);

COMMENT ON TABLE activity_admin_views IS
    'Administrator consultations of a user activity page, grouped by day. Exposed to the target user on /my/activity. Kept until the account is deleted.';

COMMENT ON COLUMN activity_admin_views.view_count IS
    'Number of times the administrator opened the target activity page on that day.';

-- trigger_consent_answers_after_insert_prune_activity() is defined in sqls/functions.sql.
CREATE TRIGGER consent_answers_prune_activity
AFTER INSERT ON consent_answers
FOR EACH ROW
EXECUTE FUNCTION trigger_consent_answers_after_insert_prune_activity();

COMMENT ON TRIGGER consent_answers_prune_activity ON consent_answers IS
    'Deletes activity rows that the new access_visibility answer no longer allows: a downgrade to daily removes visits and presence; a withdrawal removes visits, presence and days.';

-- Asynchronous jobs and cron schedules.
-- The executable path is the migration 00046_jobs.sql; this file is the reference.
CREATE TABLE jobs (
    id           BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Job handler name, registered in JOB_HANDLERS.
    kind         TEXT                     NOT NULL,
    queue        TEXT                     NOT NULL DEFAULT 'default'
        CHECK (queue IN ('default', 'mail', 'import', 'pricing')),
    batch_id     BIGINT,
    payload      JSONB                    NOT NULL DEFAULT '{}'::jsonb,
    transient_payload JSONB               NOT NULL DEFAULT '{}'::jsonb,
    state        TEXT                     NOT NULL DEFAULT 'pending',
    run_at       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    attempts     INTEGER                  NOT NULL DEFAULT 0,
    max_attempts INTEGER                  NOT NULL DEFAULT 5,
    -- Time the current attempt was claimed; reset when the job returns to pending.
    started_at   TIMESTAMP WITH TIME ZONE,
    locked_at    TIMESTAMP WITH TIME ZONE,
    -- Worker identity, "<hostname>:<pid>:<8 hex chars>"; NULL unless running.
    locked_by    TEXT,
    last_error   TEXT,
    result       JSONB,
    created_at   TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    finished_at  TIMESTAMP WITH TIME ZONE,

    CONSTRAINT jobs_state_check
        CHECK (state IN ('pending', 'running', 'succeeded', 'failed')),
    CONSTRAINT jobs_max_attempts_check
        CHECK (max_attempts >= 1),
    CONSTRAINT jobs_attempts_check
        CHECK (attempts >= 0 AND attempts <= max_attempts),
    CONSTRAINT jobs_lock_check
        CHECK (
            (state = 'running' AND locked_at IS NOT NULL AND locked_by IS NOT NULL)
            OR (state <> 'running' AND locked_at IS NULL AND locked_by IS NULL)
        )
);

CREATE INDEX idx_jobs_pending_queue_run_at
    ON jobs (queue, run_at, id)
    WHERE state = 'pending';

CREATE INDEX idx_jobs_running_locked_at
    ON jobs (locked_at)
    WHERE state = 'running';

CREATE TABLE job_batches (
    id                         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    batch_key                  TEXT UNIQUE,
    kind                       TEXT NOT NULL,
    state                      TEXT NOT NULL DEFAULT 'running',
    cancel_pending_on_failure  BOOLEAN NOT NULL DEFAULT true,
    finalize_kind              TEXT NOT NULL,
    finalize_queue             TEXT NOT NULL DEFAULT 'default'
        CHECK (finalize_queue IN ('default', 'mail', 'import', 'pricing')),
    finalize_payload           JSONB NOT NULL DEFAULT '{}'::jsonb,
    finalize_job_id            BIGINT REFERENCES jobs(id) ON DELETE SET NULL,
    result                     JSONB NOT NULL DEFAULT '{}'::jsonb,
    error                      TEXT,
    created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at                TIMESTAMPTZ,

    CONSTRAINT job_batches_kind_check CHECK (length(btrim(kind)) > 0),
    CONSTRAINT job_batches_finalize_kind_check CHECK (length(btrim(finalize_kind)) > 0),
    CONSTRAINT job_batches_state_check
        CHECK (state IN ('running', 'finalizing', 'succeeded', 'failed', 'cancelled'))
);

ALTER TABLE jobs
    ADD CONSTRAINT jobs_batch_id_fkey
    FOREIGN KEY (batch_id) REFERENCES job_batches(id) ON DELETE SET NULL;

CREATE INDEX idx_jobs_batch_id
    ON jobs (batch_id)
    WHERE batch_id IS NOT NULL;

CREATE INDEX idx_job_batches_finalize_job_id
    ON job_batches (finalize_job_id)
    WHERE finalize_job_id IS NOT NULL;

COMMENT ON TABLE job_batches IS
    'Groups child jobs that share one finalizer job. The finalizer is enqueued once when no child job is pending or running.';
COMMENT ON COLUMN job_batches.id IS
    'Batch identifier referenced by jobs.batch_id.';
COMMENT ON COLUMN job_batches.batch_key IS
    'Optional idempotence key; a second call with the same key returns the existing batch. NULL allows duplicate batches.';
COMMENT ON COLUMN job_batches.kind IS
    'Kind of the child jobs in this batch.';
COMMENT ON COLUMN job_batches.state IS
    'running: children are active; finalizing: all children are terminal and the finalizer is enqueued; succeeded or failed: the finalizer ended; cancelled: the batch was stopped explicitly.';
COMMENT ON COLUMN job_batches.cancel_pending_on_failure IS
    'When true, the first terminal child failure stops the pending sibling jobs of the batch.';
COMMENT ON COLUMN job_batches.finalize_kind IS
    'Job kind enqueued once all child jobs are terminal.';
COMMENT ON COLUMN job_batches.finalize_queue IS
    'Queue of the finalizer job.';
COMMENT ON COLUMN job_batches.finalize_payload IS
    'JSON payload merged into the finalizer payload; batchId is always added.';
COMMENT ON COLUMN job_batches.finalize_job_id IS
    'Finalizer job created for this batch, or NULL before all children are terminal.';
COMMENT ON COLUMN job_batches.result IS
    'JSON summary of the child jobs when finalization starts: jobs, succeeded and failed counts.';
COMMENT ON COLUMN job_batches.error IS
    'First child failure error, or the terminal finalizer error, truncated to 2000 characters.';
COMMENT ON COLUMN job_batches.created_at IS
    'When the batch row was created.';
COMMENT ON COLUMN job_batches.updated_at IS
    'When the batch row last changed.';
COMMENT ON COLUMN job_batches.finished_at IS
    'When the batch reached succeeded, failed or cancelled.';

CREATE TABLE scheduled_tasks (
    name               TEXT                     PRIMARY KEY,
    -- Job handler name, registered in JOB_HANDLERS.
    kind               TEXT                     NOT NULL,
    queue              TEXT                     NOT NULL DEFAULT 'default'
        CHECK (queue IN ('default', 'mail', 'import', 'pricing')),
    cron               TEXT                     NOT NULL,
    timezone           TEXT                     NOT NULL DEFAULT 'UTC',
    payload            JSONB                    NOT NULL DEFAULT '{}'::jsonb,
    next_run_at        TIMESTAMP WITH TIME ZONE NOT NULL,
    last_occurrence_at TIMESTAMP WITH TIME ZONE,
    created_at         TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX idx_scheduled_tasks_next_run_at
    ON scheduled_tasks (next_run_at);

COMMENT ON TABLE jobs IS
    'Queue of asynchronous jobs: one row per job, claimed with FOR UPDATE SKIP LOCKED.';
COMMENT ON COLUMN jobs.kind IS
    'Job handler name, registered in JOB_HANDLERS.';
COMMENT ON COLUMN jobs.queue IS
    'Worker queue claimed by the matching worker loop: default, mail, import or pricing.';
COMMENT ON COLUMN jobs.batch_id IS
    'Child job batch, or NULL for a standalone job or a batch finalizer.';
COMMENT ON COLUMN jobs.payload IS
    'JSON input passed to the handler. Kept in the job history after the job ends.';
COMMENT ON COLUMN jobs.transient_payload IS
    'JSON input passed to the handler for this run only, such as a rendered email body or a link with a token. Cleared when the job succeeds or fails for good; kept across retries while the job is pending.';
COMMENT ON COLUMN jobs.state IS
    'pending: waiting or retrying; running: claimed; succeeded: finished; failed: attempts exhausted.';
COMMENT ON COLUMN jobs.run_at IS
    'Earliest time the job may be claimed, and the next retry time after a failure.';
COMMENT ON COLUMN jobs.attempts IS
    'Number of claims so far, incremented when a worker claims the job.';
COMMENT ON COLUMN jobs.max_attempts IS
    'Number of claims allowed, including the first run.';
COMMENT ON COLUMN jobs.started_at IS
    'Time the current attempt was claimed; reset when the job returns to pending.';
COMMENT ON COLUMN jobs.locked_at IS
    'Last heartbeat from the worker that owns the job; NULL unless state = running.';
COMMENT ON COLUMN jobs.locked_by IS
    'Worker identifier that claimed the job, formatted by the worker as "<hostname>:<pid>:<8 hex chars>"; it is an ownership token, not a process name. NULL unless state = running.';
COMMENT ON COLUMN jobs.last_error IS
    'Last failure message, truncated to 2000 characters by fail_job.';
COMMENT ON COLUMN jobs.result IS
    'JSON value returned by the handler on success.';
COMMENT ON COLUMN jobs.finished_at IS
    'Time the job reached succeeded or failed.';
COMMENT ON TABLE scheduled_tasks IS
    'Cron schedules owned by the worker; next_run_at is the compare-and-swap key that prevents duplicate occurrences.';
COMMENT ON COLUMN scheduled_tasks.queue IS
    'Job queue used for occurrences of this schedule.';
COMMENT ON COLUMN scheduled_tasks.next_run_at IS
    'Next occurrence to enqueue; the compare-and-swap key used by enqueue_due_scheduled_task.';
COMMENT ON COLUMN scheduled_tasks.last_occurrence_at IS
    'Scheduled occurrence that was last turned into a job, not the time the job ran.';

-- trigger_jobs_after_insert_notify() is defined in sqls/functions.sql.
CREATE TRIGGER jobs_notify_ready
AFTER INSERT ON jobs
FOR EACH ROW
EXECUTE FUNCTION trigger_jobs_after_insert_notify();

COMMENT ON TRIGGER jobs_notify_ready ON jobs IS
    'Sends pg_notify on jobs_ready so an idle worker claims the new job without waiting for the poll.';

CREATE TABLE site_daily_stats (
    day              DATE    NOT NULL PRIMARY KEY,
    active_users     INTEGER NOT NULL,
    active_users_7d  INTEGER NOT NULL,
    active_users_30d INTEGER NOT NULL,

    CONSTRAINT site_daily_stats_active_users_check
        CHECK (active_users >= 0),
    CONSTRAINT site_daily_stats_active_users_7d_check
        CHECK (active_users_7d >= active_users),
    CONSTRAINT site_daily_stats_active_users_30d_check
        CHECK (active_users_30d >= active_users_7d)
);

COMMENT ON TABLE site_daily_stats IS
    'Anonymous daily totals of active accounts, written by the stats.daily job. One row holds the accounts seen on that day (Europe/Paris), on the 7 days ending that day, and on the 30 days ending that day. No user identifier is stored.';

COMMENT ON COLUMN site_daily_stats.day IS
    'Calendar day in Europe/Paris, not UTC.';

COMMENT ON COLUMN site_daily_stats.active_users IS
    'Number of active accounts seen on that day.';

COMMENT ON COLUMN site_daily_stats.active_users_7d IS
    'Number of active accounts seen on the 7 days ending on that day.';

COMMENT ON COLUMN site_daily_stats.active_users_30d IS
    'Number of active accounts seen on the 30 days ending on that day.';

CREATE TABLE documents_search_events (
    id             BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    user_id        TEXT                     REFERENCES users(id) ON DELETE SET NULL,
    mode           TEXT                     NOT NULL,
    filter_authors BOOLEAN                  NOT NULL DEFAULT false,
    filter_title   BOOLEAN                  NOT NULL DEFAULT false,
    filter_kind    BOOLEAN                  NOT NULL DEFAULT false,
    content_scope  TEXT                     NOT NULL DEFAULT 'sources',
    result_count   INTEGER                  NOT NULL,
    duration_ms    INTEGER                  NOT NULL,

    CONSTRAINT documents_search_events_mode_check
        CHECK (mode IN ('keywords', 'semantic', 'filters')),
    CONSTRAINT documents_search_events_content_scope_check
        CHECK (content_scope IN ('all', 'sources', 'derivatives')),
    CONSTRAINT documents_search_events_result_count_check
        CHECK (result_count >= 0),
    CONSTRAINT documents_search_events_duration_ms_check
        CHECK (duration_ms >= 0)
);

CREATE INDEX idx_documents_search_events_created_at
    ON documents_search_events (created_at DESC);

CREATE INDEX idx_documents_search_events_user_created_at
    ON documents_search_events (user_id, created_at DESC)
    WHERE user_id IS NOT NULL;

COMMENT ON TABLE documents_search_events IS
    'Manually searched counters on /documents. One row records the search mode, the active filters, the result count and the server duration. user_id is set only when usage_visibility consent is detailed. No IP address and no search text is stored.';

COMMENT ON COLUMN documents_search_events.user_id IS
    'Account when the user shares usage details with usage_visibility = detailed. NULL for anonymous rows. ON DELETE SET NULL keeps the anonymous counter after account deletion.';

COMMENT ON COLUMN documents_search_events.mode IS
    'keywords: full-text query; semantic: query with the semantic mode enabled; filters: filter-only search without a query.';

COMMENT ON COLUMN documents_search_events.content_scope IS
    'Content scope selected on the page: all, sources or derivatives.';

CREATE TABLE document_access_daily_stats (
    node_slug    TEXT    NOT NULL,
    day          DATE    NOT NULL,
    channel      TEXT    NOT NULL,
    access_count INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (node_slug, day, channel),

    CONSTRAINT document_access_daily_stats_channel_check
        CHECK (channel IN ('page', 'markdown', 'source_file', 'opds')),
    CONSTRAINT document_access_daily_stats_access_count_check
        CHECK (access_count > 0)
);

CREATE INDEX idx_document_access_daily_stats_day
    ON document_access_daily_stats (day);

COMMENT ON TABLE document_access_daily_stats IS
    'Anonymous daily document access counters, one row per document node_slug, Europe/Paris day and channel. node_slug is the stable slug of hierarchical_content_nodes; there is no foreign key because the corpus table is unlogged. No user identifier is stored.';

COMMENT ON COLUMN document_access_daily_stats.node_slug IS
    'Slug of the accessed content node in hierarchical_content_nodes. The slug stays stable across a corpus re-import.';

COMMENT ON COLUMN document_access_daily_stats.channel IS
    'page: document page view; markdown: Markdown export; source_file: EPUB or PDF source file download; opds: OPDS download.';

CREATE TABLE document_reading_daily_stats (
    node_slug        TEXT    NOT NULL,
    day              DATE    NOT NULL,
    read_seconds     INTEGER NOT NULL DEFAULT 0,
    reading_sessions INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (node_slug, day),

    CONSTRAINT document_reading_daily_stats_read_seconds_check
        CHECK (read_seconds >= 0),
    CONSTRAINT document_reading_daily_stats_reading_sessions_check
        CHECK (reading_sessions >= 0)
);

CREATE INDEX idx_document_reading_daily_stats_day
    ON document_reading_daily_stats (day);

COMMENT ON TABLE document_reading_daily_stats IS
    'Anonymous daily reading time counters per document node_slug and Europe/Paris day. The browser timer counts only visible-tab time and stops after 5 minutes without interaction. No user identifier is stored.';

COMMENT ON COLUMN document_reading_daily_stats.node_slug IS
    'Slug of the read content node in hierarchical_content_nodes. There is no foreign key because the corpus table is unlogged.';

COMMENT ON COLUMN document_reading_daily_stats.read_seconds IS
    'Total visible reading seconds reported by the browser for this document and day.';

COMMENT ON COLUMN document_reading_daily_stats.reading_sessions IS
    'Number of reading timer reports recorded for this document and day.';

CREATE TABLE user_document_access_daily_stats (
    user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day          DATE    NOT NULL,
    channel      TEXT    NOT NULL,
    access_count INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (user_id, day, channel),

    CONSTRAINT user_document_access_daily_stats_channel_check
        CHECK (channel IN ('page', 'markdown', 'source_file', 'opds')),
    CONSTRAINT user_document_access_daily_stats_access_count_check
        CHECK (access_count > 0)
);

CREATE INDEX idx_user_document_access_daily_stats_day
    ON user_document_access_daily_stats (day);

COMMENT ON TABLE user_document_access_daily_stats IS
    'Per-user daily document access counters, written only when usage_visibility consent is detailed. No document slug or title is stored. Rows are deleted with the account.';

CREATE TABLE user_document_reading_daily_stats (
    user_id          TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day              DATE    NOT NULL,
    read_seconds     INTEGER NOT NULL DEFAULT 0,
    reading_sessions INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (user_id, day),

    CONSTRAINT user_document_reading_daily_stats_read_seconds_check
        CHECK (read_seconds >= 0),
    CONSTRAINT user_document_reading_daily_stats_reading_sessions_check
        CHECK (reading_sessions >= 0)
);

CREATE INDEX idx_user_document_reading_daily_stats_day
    ON user_document_reading_daily_stats (day);

COMMENT ON TABLE user_document_reading_daily_stats IS
    'Per-user daily reading time counters, written only when usage_visibility consent is detailed. No document slug or title is stored. Rows are deleted with the account.';

-- trigger_consent_answers_after_insert_prune_usage() is defined in sqls/functions.sql.
CREATE TRIGGER consent_answers_prune_usage
AFTER INSERT ON consent_answers
FOR EACH ROW
EXECUTE FUNCTION trigger_consent_answers_after_insert_prune_usage();

COMMENT ON TRIGGER consent_answers_prune_usage ON consent_answers IS
    'Deletes per-user usage counters and anonymizes search events when a usage_visibility answer is not detailed.';

CREATE TABLE model_prices (
    provider                          TEXT         NOT NULL,
    model                             TEXT         NOT NULL,
    billing_basis                     TEXT         NOT NULL DEFAULT 'list_price',
    price_per_million_input_usd       NUMERIC(14, 8),
    price_per_million_output_usd      NUMERIC(14, 8),
    price_per_million_cached_input_usd NUMERIC(14, 8),
    price_per_audio_minute_usd        NUMERIC(14, 8),
    source                            TEXT         NOT NULL,
    fetched_at                        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at                        TIMESTAMPTZ  NOT NULL DEFAULT now(),

    CONSTRAINT model_prices_billing_basis_check
        CHECK (billing_basis IN ('list_price', 'batch')),
    CONSTRAINT model_prices_source_check
        CHECK (source IN ('models.dev', 'litellm', 'manual')),
    CONSTRAINT model_prices_price_per_million_input_usd_check
        CHECK (price_per_million_input_usd >= 0),
    CONSTRAINT model_prices_price_per_million_output_usd_check
        CHECK (price_per_million_output_usd >= 0),
    CONSTRAINT model_prices_price_per_million_cached_input_usd_check
        CHECK (price_per_million_cached_input_usd >= 0),
    CONSTRAINT model_prices_price_per_audio_minute_usd_check
        CHECK (price_per_audio_minute_usd >= 0),
    UNIQUE (provider, model, billing_basis)
);

COMMENT ON TABLE model_prices IS
    'Current prices per model used to freeze the price on each cost_entries row. The daily pricing.refresh job updates rows from models.dev and LiteLLM; a row with source = manual is never overwritten.';

COMMENT ON COLUMN model_prices.provider IS
    'Provider identifier used by the application, for example voyage, openai or mistral.';
COMMENT ON COLUMN model_prices.model IS
    'Model identifier sent to the provider API.';
COMMENT ON COLUMN model_prices.billing_basis IS
    'Price basis of the call: list_price for synchronous calls or batch for batch pricing.';
COMMENT ON COLUMN model_prices.price_per_million_input_usd IS
    'Price in USD per million input tokens, frozen on cost_entries when a call is recorded. NULL when the source gives no input price.';
COMMENT ON COLUMN model_prices.price_per_million_output_usd IS
    'Price in USD per million output tokens, frozen on cost_entries when a call is recorded. NULL when the source gives no output price.';
COMMENT ON COLUMN model_prices.price_per_million_cached_input_usd IS
    'Price in USD per million cached input tokens, frozen on cost_entries when a call is recorded. NULL when the source gives no cached input price.';
COMMENT ON COLUMN model_prices.price_per_audio_minute_usd IS
    'Price in USD per minute of audio for a transcription model, frozen on cost_entries when a call is recorded. NULL when the source gives no audio price.';
COMMENT ON COLUMN model_prices.source IS
    'Source of the row: models.dev or litellm from the refresh job, manual for rows the refresh never overwrites.';
COMMENT ON COLUMN model_prices.fetched_at IS
    'Time the source rows used for this price were fetched. Updated by pricing.refresh; initial time for manual rows.';
COMMENT ON COLUMN model_prices.updated_at IS
    'Time the price row last changed.';

CREATE TABLE imports (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    source_file_name TEXT,
    source_content_type TEXT,
    source_byte_size BIGINT,
    source_sha256 TEXT NOT NULL,
    source_object_key TEXT,
    source_url TEXT,
    root_nanoid TEXT NOT NULL UNIQUE,
    title TEXT,
    title_slug TEXT,
    root_slug TEXT,
    state TEXT NOT NULL DEFAULT 'pending',
    pause_at_stage TEXT,
    max_documents INT,
    max_chunks_per_document INT,
    pause_now_requested_at TIMESTAMPTZ,
    slug_conflict_root_nanoid TEXT,
    slug_confirmed_at TIMESTAMPTZ,
    authors_confirmation_required BOOLEAN NOT NULL DEFAULT FALSE,
    confirmed_authors TEXT[],
    speaker_attribution TEXT,
    root_deleted_at TIMESTAMPTZ,
    last_error TEXT,
    requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT imports_source_byte_size_check CHECK (source_byte_size > 0),
    CONSTRAINT imports_source_sha256_check CHECK (source_sha256 ~ '^sha256:[0-9a-f]{64}$'),
    CONSTRAINT imports_source_content_type_check
        CHECK (source_content_type IN ('application/epub+zip', 'application/pdf')),
    CONSTRAINT imports_root_nanoid_check CHECK (root_nanoid ~ '^[0-9a-z]{10}$'),
    CONSTRAINT imports_state_check
        CHECK (state IN (
            'pending', 'running', 'waiting_confirmation', 'paused', 'succeeded', 'failed', 'cancelled'
        )),
    CONSTRAINT imports_pause_at_stage_check
        CHECK (pause_at_stage IS NULL OR pause_at_stage IN (
            'metadata', 'markdown', 'chunks', 'embeddings', 'index'
        )),
    CONSTRAINT imports_max_documents_check CHECK (max_documents IS NULL OR max_documents > 0),
    CONSTRAINT imports_max_chunks_per_document_check
        CHECK (max_chunks_per_document IS NULL OR max_chunks_per_document > 0),
    CONSTRAINT imports_source_url_check
        CHECK (source_url ~ '^https://www\.youtube\.com/watch\?v=[A-Za-z0-9_-]{11}$'),
    CONSTRAINT imports_source_file_or_url_check
        CHECK (
            CASE
                WHEN source_url IS NULL THEN
                    num_nulls(source_file_name, source_content_type, source_byte_size, source_object_key) = 0
                ELSE
                    num_nonnulls(source_file_name, source_content_type, source_byte_size, source_object_key) = 0
            END
        ),
    CONSTRAINT imports_confirmed_authors_check
        CHECK (confirmed_authors IS NULL OR cardinality(confirmed_authors) > 0),
    CONSTRAINT imports_speaker_attribution_check
        CHECK (
            CASE
                WHEN source_url IS NULL THEN speaker_attribution IS NULL
                ELSE speaker_attribution IS NOT NULL AND speaker_attribution IN ('text', 'none')
            END
        )
);

CREATE UNIQUE INDEX idx_imports_active_source_sha256
    ON imports (source_sha256)
    WHERE root_deleted_at IS NULL;

CREATE INDEX idx_imports_created_at
    ON imports (created_at DESC, id DESC);

CREATE INDEX idx_imports_owner_created_at
    ON imports (owner_user_id, created_at DESC)
    WHERE owner_user_id IS NOT NULL;

COMMENT ON TABLE imports IS
    'One source, an uploaded EPUB or PDF file or a YouTube video, and its import pipeline state. An uploaded file lives in the imports bucket; root_nanoid is the stable root node identity assigned at creation.';

COMMENT ON COLUMN imports.owner_user_id IS
    'Account that uploaded the import; the configured admin account for the admin token. NULL when the account is deleted.';
COMMENT ON COLUMN imports.source_file_name IS
    'Original file name of the uploaded source file. NULL for a YouTube video.';
COMMENT ON COLUMN imports.source_content_type IS
    'Uploaded source media type: application/epub+zip or application/pdf. NULL for a YouTube video.';
COMMENT ON COLUMN imports.source_byte_size IS
    'Uploaded source size in bytes, checked against the streamed object. NULL for a YouTube video.';
COMMENT ON COLUMN imports.source_sha256 IS
    'Fingerprint of the source in sha256:<hex> format: the SHA-256 of the uploaded file, or of the text youtube:<video id>. The same fingerprint cannot exist in another active import.';
COMMENT ON COLUMN imports.source_object_key IS
    'Object key of the source file in the imports bucket: imports/<import-id>/source/<file-name>. NULL for a YouTube video.';
COMMENT ON COLUMN imports.source_url IS
    'Canonical URL of the YouTube video: https://www.youtube.com/watch?v=<video id>. NULL for an uploaded file.';
COMMENT ON COLUMN imports.root_nanoid IS
    'Stable root content node nanoid assigned when the import is created.';
COMMENT ON COLUMN imports.title IS
    'Work title extracted by the metadata stage.';
COMMENT ON COLUMN imports.title_slug IS
    'Readable slug derived from the title by the metadata stage.';
COMMENT ON COLUMN imports.root_slug IS
    'Final root node slug: <root_nanoid>-<title_slug>.';
COMMENT ON COLUMN imports.state IS
    'pending: queued or waiting for a worker; running: a stage is executing; waiting_confirmation: a readable slug conflict or the proposed authors await admin confirmation; paused: stopped before a stage or by a pause now request; succeeded: all stages succeeded or skipped; failed: a stage failed; cancelled: an administrator cancelled the import.';
COMMENT ON COLUMN imports.pause_at_stage IS
    'Stage before which the pipeline will stop; NULL when no pause was requested.';
COMMENT ON COLUMN imports.max_documents IS
    'Maximum number of Markdown content documents kept by the markdown stage for an administrator test import; NULL keeps every document. Parent 00-index.md pages required by the book tree are kept.';
COMMENT ON COLUMN imports.max_chunks_per_document IS
    'Maximum number of chunks per document written by the chunks stage for an administrator test import; NULL keeps every chunk.';
COMMENT ON COLUMN imports.pause_now_requested_at IS
    'When set, the worker pauses the running stage at its next checkpoint and the import becomes paused; cleared by resume.';
COMMENT ON COLUMN imports.slug_conflict_root_nanoid IS
    'Root nanoid of another active book with the same readable title slug and a different source fingerprint.';
COMMENT ON COLUMN imports.slug_confirmed_at IS
    'When the admin confirmed that the readable slug conflict may continue; NULL after metadata until confirmed.';
COMMENT ON COLUMN imports.authors_confirmation_required IS
    'True when the metadata stage proposed no author or an author that the corpus does not know, until an administrator confirms the authors.';
COMMENT ON COLUMN imports.confirmed_authors IS
    'Authors that an administrator confirmed or corrected. They replace the proposed authors and survive a rerun. NULL when nobody confirmed them.';
COMMENT ON COLUMN imports.speaker_attribution IS
    'How the names of the speakers are found in a dialogue video: text means that a model deduces them from the transcript, none means that the document has no names. NULL for an uploaded file.';
COMMENT ON COLUMN imports.root_deleted_at IS
    'When the imported book was deleted; cleared when the index stage recreates the book. The import, its stages and its cache remain as history.';
COMMENT ON COLUMN imports.last_error IS
    'Last failure message of the import, truncated to 2000 characters.';
COMMENT ON COLUMN imports.requested_at IS
    'When the latest import request was received, including upload time. Reset by rerun_import_from_stage; the displayed total duration runs from requested_at to finished_at.';
COMMENT ON COLUMN imports.created_at IS
    'When the import row was created.';
COMMENT ON COLUMN imports.started_at IS
    'When the first stage started for this import.';
COMMENT ON COLUMN imports.finished_at IS
    'When the import reached succeeded, failed or cancelled.';
COMMENT ON COLUMN imports.updated_at IS
    'When the import row last changed.';

-- trigger_imports_before_update_set_updated_at() is defined in sqls/functions.sql.
CREATE TRIGGER imports_set_updated_at
    BEFORE UPDATE ON imports
    FOR EACH ROW
    EXECUTE FUNCTION trigger_imports_before_update_set_updated_at();

COMMENT ON TRIGGER imports_set_updated_at ON imports IS
    'Sets imports.updated_at on every UPDATE so the column cannot go stale when a caller forgets it.';

CREATE TABLE import_stages (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    import_id BIGINT NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
    stage TEXT NOT NULL,
    position SMALLINT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending',
    cache_key TEXT,
    artifact_prefix TEXT,
    batch_id BIGINT REFERENCES job_batches(id) ON DELETE SET NULL,
    result JSONB NOT NULL DEFAULT '{}'::jsonb,
    progress JSONB,
    error TEXT,
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT import_stages_stage_check CHECK (stage IN (
        'metadata', 'markdown', 'chunks', 'embeddings', 'index'
    )),
    CONSTRAINT import_stages_position_check CHECK (position BETWEEN 1 AND 5),
    CONSTRAINT import_stages_state_check
        CHECK (state IN ('pending', 'running', 'paused', 'succeeded', 'failed', 'skipped')),
    CONSTRAINT import_stages_import_stage_key UNIQUE (import_id, stage),
    CONSTRAINT import_stages_import_position_key UNIQUE (import_id, position)
);

CREATE INDEX idx_import_stages_import_position
    ON import_stages (import_id, position);

COMMENT ON TABLE import_stages IS
    'One row per pipeline stage for an import. The five rows are created with the import.';
COMMENT ON COLUMN import_stages.import_id IS
    'Import that owns this stage.';
COMMENT ON COLUMN import_stages.stage IS
    'Pipeline stage name.';
COMMENT ON COLUMN import_stages.position IS
    'Stage order from 1 (metadata) to 5 (index).';
COMMENT ON COLUMN import_stages.state IS
    'pending: not started; running: executing; paused: paused by a scheduled pause or pause now request; succeeded: finished; failed: failed; skipped: without a handler or cancelled.';
COMMENT ON COLUMN import_stages.cache_key IS
    'Cache key of the stage: hash of the source hash, stage, options and pipeline code version.';
COMMENT ON COLUMN import_stages.artifact_prefix IS
    'Prefix of the stage artifacts in the imports bucket cache.';
COMMENT ON COLUMN import_stages.batch_id IS
    'Last job batch dispatched by this stage, or NULL before the first batch and for sequential stages.';
COMMENT ON COLUMN import_stages.result IS
    'JSONB summary returned by the stage; artifacts are listed here for the CLI and web interface.';
COMMENT ON COLUMN import_stages.progress IS
    'Progress of the current or last attempt: step, and for a step with a known length done and total. NULL before the first report. The worker writes it at most every two seconds.';
COMMENT ON COLUMN import_stages.error IS
    'Last failure message of the stage, truncated to 2000 characters.';
COMMENT ON COLUMN import_stages.started_at IS
    'When the current or last attempt of the stage started.';
COMMENT ON COLUMN import_stages.finished_at IS
    'When the stage reached succeeded, failed or skipped.';
COMMENT ON COLUMN import_stages.created_at IS
    'When the stage row was created.';
COMMENT ON COLUMN import_stages.updated_at IS
    'When the stage row last changed.';

-- trigger_import_stages_before_update_set_updated_at() is defined in sqls/functions.sql.
CREATE TRIGGER import_stages_set_updated_at
    BEFORE UPDATE ON import_stages
    FOR EACH ROW
    EXECUTE FUNCTION trigger_import_stages_before_update_set_updated_at();

COMMENT ON TRIGGER import_stages_set_updated_at ON import_stages IS
    'Sets import_stages.updated_at on every UPDATE so the column cannot go stale when a caller forgets it.';

CREATE TABLE import_tasks (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    stage_id BIGINT NOT NULL REFERENCES import_stages(id) ON DELETE CASCADE,
    parent_task_id BIGINT REFERENCES import_tasks(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    title TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending',
    cache_key TEXT,
    result JSONB NOT NULL DEFAULT '{}'::jsonb,
    error TEXT,
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT import_tasks_position_check CHECK (position >= 0),
    CONSTRAINT import_tasks_title_check CHECK (length(btrim(title)) > 0),
    CONSTRAINT import_tasks_state_check
        CHECK (state IN ('pending', 'running', 'paused', 'succeeded', 'failed', 'skipped')),
    CONSTRAINT import_tasks_stage_position_key UNIQUE (stage_id, position)
);

CREATE INDEX idx_import_tasks_stage_position
    ON import_tasks (stage_id, position);

CREATE INDEX idx_import_tasks_parent_task_id
    ON import_tasks (parent_task_id)
    WHERE parent_task_id IS NOT NULL;

COMMENT ON TABLE import_tasks IS
    'Child tasks created by an import stage for its units of work: one per Markdown file, LLM batch or embedding batch. The tree is grouped under import_stages and deleted with its stage.';
COMMENT ON COLUMN import_tasks.stage_id IS
    'Import stage that owns this task.';
COMMENT ON COLUMN import_tasks.parent_task_id IS
    'Optional parent task when a stage reports grouped work; NULL for a top-level task.';
COMMENT ON COLUMN import_tasks.position IS
    'Stable zero-based position of the task in its stage; identifies the task across retries.';
COMMENT ON COLUMN import_tasks.title IS
    'Human-readable title shown in the import tree, for example a file path or batch label.';
COMMENT ON COLUMN import_tasks.state IS
    'pending: not started; running: executing; paused: interrupted; succeeded: finished; failed: failed; skipped: nothing to do.';
COMMENT ON COLUMN import_tasks.cache_key IS
    'Content-addressed key of the task work, reused to explain a cache hit.';
COMMENT ON COLUMN import_tasks.result IS
    'JSONB summary of the task work, including cache_hit and processed counts.';
COMMENT ON COLUMN import_tasks.error IS
    'Last failure message of the task, truncated to 2000 characters.';
COMMENT ON COLUMN import_tasks.started_at IS
    'When the current or last attempt of the task started.';
COMMENT ON COLUMN import_tasks.finished_at IS
    'When the task reached succeeded, failed or skipped.';
COMMENT ON COLUMN import_tasks.created_at IS
    'When the task row was created.';
COMMENT ON COLUMN import_tasks.updated_at IS
    'When the task row last changed.';

-- trigger_import_tasks_before_update_set_updated_at() is defined in sqls/functions.sql.
CREATE TRIGGER import_tasks_set_updated_at
    BEFORE UPDATE ON import_tasks
    FOR EACH ROW
    EXECUTE FUNCTION trigger_import_tasks_before_update_set_updated_at();

COMMENT ON TRIGGER import_tasks_set_updated_at ON import_tasks IS
    'Sets import_tasks.updated_at on every UPDATE so the column cannot go stale when a caller forgets it.';

CREATE TABLE cost_entries (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    import_id BIGINT REFERENCES imports(id) ON DELETE SET NULL,
    stage_id BIGINT REFERENCES import_stages(id) ON DELETE SET NULL,
    origin TEXT NOT NULL,
    operation TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cached_input_tokens INTEGER NOT NULL DEFAULT 0,
    audio_seconds NUMERIC(12, 3) NOT NULL DEFAULT 0,
    price_per_million_input_usd NUMERIC(14, 8),
    price_per_million_output_usd NUMERIC(14, 8),
    price_per_million_cached_input_usd NUMERIC(14, 8),
    price_per_audio_minute_usd NUMERIC(14, 8),
    billing_basis TEXT NOT NULL DEFAULT 'list_price',
    amount_usd NUMERIC(14, 8),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT cost_entries_input_tokens_check
        CHECK (input_tokens >= 0),
    CONSTRAINT cost_entries_output_tokens_check
        CHECK (output_tokens >= 0),
    CONSTRAINT cost_entries_cached_input_tokens_check
        CHECK (cached_input_tokens >= 0),
    CONSTRAINT cost_entries_audio_seconds_check
        CHECK (audio_seconds >= 0),
    CONSTRAINT cost_entries_billing_basis_check
        CHECK (billing_basis IN ('list_price', 'batch')),
    CONSTRAINT cost_entries_amount_usd_check
        CHECK (amount_usd IS NULL OR amount_usd >= 0)
);

CREATE INDEX idx_cost_entries_created_at
    ON cost_entries (created_at DESC, id DESC);

CREATE INDEX idx_cost_entries_user_created_at
    ON cost_entries (user_id, created_at DESC)
    WHERE user_id IS NOT NULL;

CREATE INDEX idx_cost_entries_import_created_at
    ON cost_entries (import_id, created_at DESC)
    WHERE import_id IS NOT NULL;

CREATE INDEX idx_cost_entries_stage_id
    ON cost_entries (stage_id)
    WHERE stage_id IS NOT NULL;

COMMENT ON TABLE cost_entries IS
    'Append-only ledger of paid provider calls: one row per provider call, with the price frozen at call time and the amount in USD.';

COMMENT ON COLUMN cost_entries.user_id IS
    'Account attributed to the paid call: session user, MCP token owner or configured admin account for admin endpoints. NULL when the account was deleted or no account is known.';
COMMENT ON COLUMN cost_entries.import_id IS
    'Import that caused the paid call, when the call belongs to an import; NULL otherwise.';
COMMENT ON COLUMN cost_entries.stage_id IS
    'Import stage that caused the paid call, when the call belongs to a stage; NULL otherwise.';
COMMENT ON COLUMN cost_entries.origin IS
    'Where the call came from: web_search, mcp, admin_embeddings or import.';
COMMENT ON COLUMN cost_entries.operation IS
    'Paid operation name, for example embedding.';
COMMENT ON COLUMN cost_entries.provider IS
    'Provider identifier sent to the API; matches model_prices.provider for the frozen price.';
COMMENT ON COLUMN cost_entries.model IS
    'Model identifier sent to the provider API; matches model_prices.model for the frozen price.';
COMMENT ON COLUMN cost_entries.input_tokens IS
    'Input tokens consumed by the call, as reported by the provider.';
COMMENT ON COLUMN cost_entries.output_tokens IS
    'Output tokens consumed by the call, as reported by the provider.';
COMMENT ON COLUMN cost_entries.cached_input_tokens IS
    'Input tokens served from the provider cache, as reported by the provider.';
COMMENT ON COLUMN cost_entries.audio_seconds IS
    'Seconds of audio billed by a transcription call. 0 for a call billed by tokens.';
COMMENT ON COLUMN cost_entries.price_per_million_input_usd IS
    'Frozen input price per million tokens in USD read from model_prices at call time; NULL when no price was found.';
COMMENT ON COLUMN cost_entries.price_per_million_output_usd IS
    'Frozen output price per million tokens in USD read from model_prices at call time; NULL when no price was found.';
COMMENT ON COLUMN cost_entries.price_per_million_cached_input_usd IS
    'Frozen cached input price per million tokens in USD read from model_prices at call time; NULL when no price was found.';
COMMENT ON COLUMN cost_entries.price_per_audio_minute_usd IS
    'Frozen price per minute of audio in USD read from model_prices at call time; NULL when no audio price was found.';
COMMENT ON COLUMN cost_entries.billing_basis IS
    'Price basis used for the call: list_price or batch.';
COMMENT ON COLUMN cost_entries.amount_usd IS
    'Computed cost in USD from the token counts and frozen prices; NULL when a required price was missing.';
COMMENT ON COLUMN cost_entries.created_at IS
    'When the cost entry was written.';
