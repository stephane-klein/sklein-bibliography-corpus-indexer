-- Lets a transcription model have a price per minute of audio.

ALTER TABLE model_prices
    ADD COLUMN price_per_audio_minute_usd NUMERIC(14, 8),
    ADD CONSTRAINT model_prices_price_per_audio_minute_usd_check
        CHECK (price_per_audio_minute_usd >= 0);

COMMENT ON COLUMN model_prices.price_per_audio_minute_usd IS
    'Price in USD per minute of audio for a transcription model, frozen on cost_entries when a call is recorded. NULL when the source gives no audio price.';

ALTER TABLE cost_entries
    ADD COLUMN audio_seconds NUMERIC(12, 3) NOT NULL DEFAULT 0,
    ADD COLUMN price_per_audio_minute_usd NUMERIC(14, 8),
    ADD CONSTRAINT cost_entries_audio_seconds_check
        CHECK (audio_seconds >= 0);

COMMENT ON COLUMN cost_entries.audio_seconds IS
    'Seconds of audio billed by a transcription call. 0 for a call billed by tokens.';
COMMENT ON COLUMN cost_entries.price_per_audio_minute_usd IS
    'Frozen price per minute of audio in USD read from model_prices at call time; NULL when no audio price was found.';
