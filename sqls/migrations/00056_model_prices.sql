-- Current prices per model used when a paid call records its cost. Rows come
-- from models.dev and LiteLLM; source = 'manual' rows are seeded here and are
-- never overwritten by the daily pricing.refresh job.

CREATE TABLE model_prices (
    provider                          TEXT         NOT NULL,
    model                             TEXT         NOT NULL,
    billing_basis                     TEXT         NOT NULL DEFAULT 'list_price',
    price_per_million_input_usd       NUMERIC(14, 8),
    price_per_million_output_usd      NUMERIC(14, 8),
    price_per_million_cached_input_usd NUMERIC(14, 8),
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
COMMENT ON COLUMN model_prices.source IS
    'Source of the row: models.dev or litellm from the refresh job, manual for rows the refresh never overwrites.';
COMMENT ON COLUMN model_prices.fetched_at IS
    'Time the source rows used for this price were fetched. Updated by pricing.refresh; initial time for manual rows.';
COMMENT ON COLUMN model_prices.updated_at IS
    'Time the price row last changed.';

INSERT INTO model_prices (
    provider,
    model,
    billing_basis,
    price_per_million_input_usd,
    price_per_million_output_usd,
    price_per_million_cached_input_usd,
    source
)
VALUES
    ('voyage', 'voyage-4', 'list_price', 0.06, NULL, NULL, 'manual'),
    ('voyage', 'voyage-4-lite', 'list_price', 0.02, NULL, NULL, 'manual');
