-- Append-only ledger of paid provider calls. Each row keeps the price that
-- model_prices held when the call was recorded, so a later price refresh does
-- not change past costs.

CREATE TABLE cost_entries (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    origin TEXT NOT NULL,
    operation TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    cached_input_tokens INTEGER NOT NULL DEFAULT 0,
    price_per_million_input_usd NUMERIC(14, 8),
    price_per_million_output_usd NUMERIC(14, 8),
    price_per_million_cached_input_usd NUMERIC(14, 8),
    billing_basis TEXT NOT NULL DEFAULT 'list_price',
    amount_usd NUMERIC(14, 8),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT cost_entries_input_tokens_check
        CHECK (input_tokens >= 0),
    CONSTRAINT cost_entries_output_tokens_check
        CHECK (output_tokens >= 0),
    CONSTRAINT cost_entries_cached_input_tokens_check
        CHECK (cached_input_tokens >= 0),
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

COMMENT ON TABLE cost_entries IS
    'Append-only ledger of paid provider calls: one row per provider call, with the price frozen at call time and the amount in USD.';

COMMENT ON COLUMN cost_entries.user_id IS
    'Account attributed to the paid call: session user, MCP token owner or configured admin account for admin endpoints. NULL when the account was deleted or no account is known.';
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
COMMENT ON COLUMN cost_entries.price_per_million_input_usd IS
    'Frozen input price per million tokens in USD read from model_prices at call time; NULL when no price was found.';
COMMENT ON COLUMN cost_entries.price_per_million_output_usd IS
    'Frozen output price per million tokens in USD read from model_prices at call time; NULL when no price was found.';
COMMENT ON COLUMN cost_entries.price_per_million_cached_input_usd IS
    'Frozen cached input price per million tokens in USD read from model_prices at call time; NULL when no price was found.';
COMMENT ON COLUMN cost_entries.billing_basis IS
    'Price basis used for the call: list_price or batch.';
COMMENT ON COLUMN cost_entries.amount_usd IS
    'Computed cost in USD from the token counts and frozen prices; NULL when a required price was missing.';
COMMENT ON COLUMN cost_entries.created_at IS
    'When the cost entry was written.';
