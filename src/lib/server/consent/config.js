import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { locales as appLocales } from "#lib/paraglide/runtime.js";
import { onShutdown } from "#lib/server/lifecycle.js";
import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { fingerprint, parseConsentConfig } from "./config-parse.js";
import { mergeConsentAvailability } from "./plan.js";
import { getStoredConsentConfig, syncConsentConfig } from "./store.js";

// The runtime configuration is the latest consent_config_versions row. At boot,
// when the database is empty, a mounted YAML file is parsed and synchronized so
// the first deployment works without a manual step. The file is ignored as soon
// as the database has a configuration; changes then go through consent:sync.
//
// The cache has a short TTL as a safety net; the normal reload path is the
// consent_config_changed notification sent by the database trigger.

export { resolveConsent, resolveConsents } from "./config-parse.js";

const TTL_MS = 5 * 60 * 1000;
const CONSENT_CONFIG_ENV = "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_CONSENT_CONFIG";

export const EMPTY_CONSENT_CONFIG = Object.freeze({
    revision: null,
    connectionGapHours: 2,
    activityThrottleMinutes: 5,
    bannerSnoozeMinutes: 30,
    consents: [],
    consentsFingerprint: fingerprint([]),
    fingerprint: fingerprint({
        connectionGapHours: 2,
        activityThrottleMinutes: 5,
        bannerSnoozeMinutes: 30,
        consents: [],
    }),
});

let cached = null;
let cachedAt = 0;
let pending = null;
let listen = null;

async function loadConfig() {
    const stored = await getStoredConsentConfig();

    if (stored) {
        return stored.document;
    }

    const configuredPath = process.env[CONSENT_CONFIG_ENV];

    if (!configuredPath) {
        logger.info(`${CONSENT_CONFIG_ENV} is not set; consent collection is disabled`);
        return EMPTY_CONSENT_CONFIG;
    }

    const absolutePath = resolve(configuredPath);
    let raw;

    try {
        raw = readFileSync(absolutePath, "utf8");
    } catch (error) {
        throw new Error(`Cannot read the consent configuration at ${absolutePath}: ${error.message}`, {
            cause: error,
        });
    }

    const result = parseConsentConfig(raw, { locales: appLocales });

    if (!result.ok) {
        const details = result.errors.map((error) => `- ${error.path}: ${error.message}`).join("\n");
        throw new Error(`Invalid consent configuration at ${absolutePath}:\n${details}`);
    }

    const now = new Date().toISOString();
    const config = { ...result.config, revision: result.config.revision ?? now };
    const merged = mergeConsentAvailability(config, null, now);
    const synced = await syncConsentConfig({
        revision: config.revision,
        fingerprint: config.fingerprint,
        document: merged,
    });
    const current = await getStoredConsentConfig();

    logger.info(
        {
            path: absolutePath,
            revision: config.revision,
            fingerprint: config.fingerprint,
            changed: synced.changed,
        },
        "Consent configuration synchronized from the mounted file",
    );

    return current?.document ?? merged;
}

export async function getConsentConfig() {
    if (cached && Date.now() - cachedAt < TTL_MS) {
        return cached;
    }

    if (pending) {
        return pending;
    }

    pending = loadConfig()
        .then((config) => {
            cached = config;
            cachedAt = Date.now();
            return config;
        })
        .finally(() => {
            pending = null;
        });

    return pending;
}

export async function reloadConsentConfig() {
    const config = await loadConfig();
    cached = config;
    cachedAt = Date.now();
    return config;
}

export async function startConsentConfigListener() {
    if (listen) {
        return;
    }

    listen = await sql.listen("consent_config_changed", () => {
        reloadConsentConfig().catch((error) => {
            logger.error({ error }, "Failed to reload the consent configuration");
        });
    });

    onShutdown(() => listen?.unlisten());
    import.meta.hot?.dispose(() => {
        listen?.unlisten();
        listen = null;
    });
}

export function resetConsentConfigCache() {
    cached = null;
    cachedAt = 0;
    pending = null;
}
