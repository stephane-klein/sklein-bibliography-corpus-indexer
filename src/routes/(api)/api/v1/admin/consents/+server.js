import { locales } from "#lib/paraglide/runtime.js";
import { parseConsentConfig } from "#lib/server/consent/config-parse.js";
import { reloadConsentConfig } from "#lib/server/consent/config.js";
import { mergeConsentAvailability } from "#lib/server/consent/plan.js";
import { getStoredConsentConfig, syncConsentConfig } from "#lib/server/consent/store.js";
import { problem } from "#lib/server/problem.js";
import { requireAdminToken } from "../_helpers.js";

const MAX_BYTES = 256 * 1024;

export async function PUT(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const raw = await event.request.text();

    if (raw.length > MAX_BYTES) {
        return problem(413, "The YAML file is larger than 256 kB", event.request.url);
    }

    const parsed = parseConsentConfig(raw, { locales });

    if (!parsed.ok) {
        const detail = parsed.errors.map((error) => `${error.path}: ${error.message}`).join("; ");
        return problem(400, detail, event.request.url);
    }

    const now = new Date().toISOString();
    const config = { ...parsed.config, revision: parsed.config.revision ?? now };
    const current = await getStoredConsentConfig();
    const document = mergeConsentAvailability(config, current?.document ?? null, now);
    const result = await syncConsentConfig({
        revision: config.revision,
        fingerprint: config.fingerprint,
        document,
    });

    // Apply the change on this instance now; the trigger notifies the others.
    await reloadConsentConfig();

    return Response.json({ data: result });
}
