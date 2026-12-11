import { createHash } from "node:crypto";
import * as yaml from "js-yaml";

// Pure parsing and validation of the consent YAML file. The loader reads the
// file and the database; this module stays free of filesystem, environment and
// database access so the tests and the validation CLI can call it.
//
// A consent is one question with one answer: a boolean or a single choice. The
// content fingerprint covers the question the user read. The policy (required,
// grace, default, refusal_blocks) is applied by the database and is not part of
// the validity of an answer: only `version` asks for a new answer.

const SLUG = /^[a-z][a-z0-9_]{0,63}$/;
const FINGERPRINT = /^[0-9a-f]{64}$/;
const CONSENT_KINDS = ["boolean", "single_choice"];

const CONSENT_KEYS = [
    "id",
    "version",
    "kind",
    "required",
    "refusal_blocks",
    "grace",
    "default",
    "title",
    "description",
    "document",
    "options",
];

const SYSTEM_DEFAULTS = {
    connection_gap_hours: 2,
    activity_throttle_minutes: 5,
    banner_snooze_minutes: 30,
};

const SYSTEM_BOUNDS = {
    connection_gap_hours: { min: 1, max: 72 },
    activity_throttle_minutes: { min: 1, max: 60 },
    banner_snooze_minutes: { min: 1, max: 1440 },
};

const isPlainObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

const sortKeys = (value) => {
    if (Array.isArray(value)) {
        return value.map(sortKeys);
    }

    if (isPlainObject(value)) {
        return Object.fromEntries(
            Object.keys(value)
                .sort()
                .map((key) => [key, sortKeys(value[key])]),
        );
    }

    return value;
};

const canonicalJson = (value) => JSON.stringify(sortKeys(value));

const fingerprint = (value) => createHash("sha256").update(canonicalJson(value)).digest("hex");

const addError = (errors, path, message) => {
    errors.push({ path, message });
};

const checkKeys = (object, allowed, path, errors) => {
    for (const key of Object.keys(object)) {
        if (!allowed.includes(key)) {
            addError(errors, `${path}.${key}`, "unknown key");
        }
    }
};

const readTextMap = (value, path, errors, { locales, required }) => {
    if (value === undefined || value === null) {
        if (required) {
            addError(errors, path, "is required");
        }
        return null;
    }

    if (!isPlainObject(value)) {
        addError(errors, path, "must be a mapping of locale to text");
        return null;
    }

    const map = {};

    for (const [locale, text] of Object.entries(value)) {
        if (!locales.includes(locale)) {
            addError(errors, `${path}.${locale}`, `unknown locale "${locale}"`);
            continue;
        }

        if (typeof text !== "string" || text.trim() === "") {
            addError(errors, `${path}.${locale}`, "must be a non-empty string");
            continue;
        }

        map[locale] = text;
    }

    if (required && !map.en) {
        addError(errors, `${path}.en`, "is required");
    }

    return Object.keys(map).length > 0 ? map : null;
};

const readSlug = (value, path, errors) => {
    if (typeof value !== "string" || !SLUG.test(value)) {
        addError(errors, path, "must match ^[a-z][a-z0-9_]{0,63}$");
        return null;
    }

    return value;
};

const readPositiveInteger = (value, path, errors) => {
    if (!Number.isInteger(value) || value < 1) {
        addError(errors, path, "must be an integer greater than or equal to 1");
        return null;
    }

    return value;
};

const readBoolean = (value, path, errors) => {
    if (typeof value !== "boolean") {
        addError(errors, path, "must be true or false");
        return null;
    }

    return value;
};

const readPicklist = (value, allowed, path, errors) => {
    if (!allowed.includes(value)) {
        addError(errors, path, `must be one of: ${allowed.join(", ")}`);
        return null;
    }

    return value;
};

const readOptionalDateTime = (value, path, errors) => {
    if (value === undefined || value === null) {
        return null;
    }

    let date = null;

    if (value instanceof Date) {
        date = value;
    } else if (typeof value === "string" && value.trim() !== "") {
        date = new Date(value);
    }

    if (!date || Number.isNaN(date.getTime())) {
        addError(errors, path, "must be an ISO 8601 datetime");
        return null;
    }

    return date.toISOString();
};

const readSystemInteger = (value, key, errors) => {
    const { min, max } = SYSTEM_BOUNDS[key];

    if (value === undefined || value === null) {
        return SYSTEM_DEFAULTS[key];
    }

    if (!Number.isInteger(value) || value < min || value > max) {
        addError(errors, `$.${key}`, `must be an integer between ${min} and ${max}`);
        return SYSTEM_DEFAULTS[key];
    }

    return value;
};

const readUrl = (value, path, errors) => {
    if (typeof value !== "string" || value.trim() === "") {
        addError(errors, path, "must be a non-empty URL or path");
        return null;
    }

    const url = value.trim();

    if (!/^https?:\/\/[^\s]+$/.test(url) && !/^\/(?!\/)[^\s]*$/.test(url)) {
        addError(errors, path, "must be an http(s) URL or a local path starting with /");
        return null;
    }

    return url;
};

const parseOptions = (value, path, errors, locales) => {
    if (!Array.isArray(value)) {
        addError(errors, path, "must be an array of options");
        return [];
    }

    const seen = new Set();
    const options = [];

    value.forEach((rawOption, index) => {
        const optionPath = `${path}[${index}]`;

        if (!isPlainObject(rawOption)) {
            addError(errors, optionPath, "must be a mapping");
            return;
        }

        checkKeys(rawOption, ["id", "label"], optionPath, errors);

        const id = readSlug(rawOption.id, `${optionPath}.id`, errors);
        const label = readTextMap(rawOption.label, `${optionPath}.label`, errors, { locales, required: true });

        if (id && seen.has(id)) {
            addError(errors, `${optionPath}.id`, `duplicate option id "${id}"`);
        }

        if (id) {
            seen.add(id);
        }

        if (id && label) {
            options.push({ id, label });
        }
    });

    return options;
};

const parseDocument = (value, path, errors, locales) => {
    if (value === undefined || value === null) {
        return null;
    }

    if (!isPlainObject(value)) {
        addError(errors, path, "must be a mapping");
        return null;
    }

    checkKeys(value, ["url", "label"], path, errors);

    const url = readUrl(value.url, `${path}.url`, errors);
    const label = readTextMap(value.label, `${path}.label`, errors, { locales, required: true });

    return url && label ? { url, label } : null;
};

const parseGrace = (value, path, errors, required) => {
    if (value === undefined || value === null) {
        return null;
    }

    if (!isPlainObject(value)) {
        addError(errors, path, "must be a mapping with days or connections");
        return null;
    }

    checkKeys(value, ["days", "connections"], path, errors);

    const hasDays = Object.hasOwn(value, "days");
    const hasConnections = Object.hasOwn(value, "connections");

    if (hasDays === hasConnections) {
        addError(errors, path, "needs exactly one of days or connections");
        return null;
    }

    const key = hasDays ? "days" : "connections";
    const amount = readPositiveInteger(value[key], `${path}.${key}`, errors);

    if (required !== true) {
        addError(errors, path, "requires required: true");
    }

    return amount ? { kind: key, [key]: amount } : null;
};

const parseDefault = (value, path, errors, kind, options, required, grace) => {
    if (value === undefined || value === null) {
        if (grace) {
            addError(errors, path, "is required when a grace is set");
        }
        return null;
    }

    if (required === true && !grace) {
        addError(errors, path, "is not allowed for an immediate required consent");
        return null;
    }

    if (typeof value !== "string" || value.trim() === "") {
        addError(errors, path, "must be a non-empty string");
        return null;
    }

    if (kind === "boolean") {
        if (value !== "accepted" && value !== "refused") {
            addError(errors, path, "must be accepted or refused");
            return null;
        }

        return value;
    }

    if (!options.some((option) => option.id === value)) {
        addError(errors, path, "must be one of the options");
        return null;
    }

    return value;
};

const parseConsent = (raw, path, errors, locales, seenIds) => {
    if (!isPlainObject(raw)) {
        addError(errors, path, "must be a mapping");
        return null;
    }

    checkKeys(raw, CONSENT_KEYS, path, errors);

    const id = readSlug(raw.id, `${path}.id`, errors);

    if (id && seenIds.has(id)) {
        addError(errors, `${path}.id`, `duplicate consent id "${id}"`);
    }

    if (id) {
        seenIds.add(id);
    }

    const version = readPositiveInteger(raw.version, `${path}.version`, errors);
    const kind = readPicklist(raw.kind, CONSENT_KINDS, `${path}.kind`, errors);
    const required = readBoolean(raw.required, `${path}.required`, errors);
    const refusalBlocks =
        raw.refusal_blocks === undefined ? false : readBoolean(raw.refusal_blocks, `${path}.refusal_blocks`, errors);
    const grace = parseGrace(raw.grace, `${path}.grace`, errors, required);
    const title = readTextMap(raw.title, `${path}.title`, errors, { locales, required: true });
    const description = readTextMap(raw.description, `${path}.description`, errors, { locales, required: false });
    const document = parseDocument(raw.document, `${path}.document`, errors, locales);
    const options = kind === "single_choice" ? parseOptions(raw.options, `${path}.options`, errors, locales) : [];
    const defaultValue = parseDefault(raw.default, `${path}.default`, errors, kind, options, required, grace);

    if (kind === "boolean" && raw.options !== undefined) {
        addError(errors, `${path}.options`, "is only allowed for kind single_choice");
    }

    if (kind === "single_choice" && options.length < 2) {
        addError(errors, `${path}.options`, "needs at least two valid options");
    }

    if (refusalBlocks === true && kind !== "boolean") {
        addError(errors, `${path}.refusal_blocks`, "is only allowed for kind boolean");
    }

    if (refusalBlocks === true && required !== true) {
        addError(errors, `${path}.refusal_blocks`, "requires required: true");
    }

    if (!id || !version || !kind || required === null || !title) {
        return null;
    }

    const content = { id, kind, title, description, document, options };

    return {
        id,
        version,
        kind,
        required,
        refusalBlocks: refusalBlocks === true,
        grace,
        default: defaultValue,
        title,
        description,
        document,
        options,
        contentFingerprint: fingerprint(content),
        availableAt: null,
    };
};

export function parseConsentConfig(raw, { locales = ["en"] } = {}) {
    const errors = [];
    let document;

    try {
        document = yaml.load(raw);
    } catch (error) {
        return { ok: false, errors: [{ path: "$", message: `YAML error: ${error.message}` }] };
    }

    if (!isPlainObject(document)) {
        return { ok: false, errors: [{ path: "$", message: "must be a YAML mapping" }] };
    }

    checkKeys(
        document,
        ["revision", "connection_gap_hours", "activity_throttle_minutes", "banner_snooze_minutes", "consents"],
        "$",
        errors,
    );

    const revision = readOptionalDateTime(document.revision, "$.revision", errors);
    const connectionGapHours = readSystemInteger(document.connection_gap_hours, "connection_gap_hours", errors);
    const activityThrottleMinutes = readSystemInteger(
        document.activity_throttle_minutes,
        "activity_throttle_minutes",
        errors,
    );
    const bannerSnoozeMinutes = readSystemInteger(document.banner_snooze_minutes, "banner_snooze_minutes", errors);

    const consentsRaw = document.consents === undefined ? [] : document.consents;

    if (!Array.isArray(consentsRaw)) {
        addError(errors, "$.consents", "must be an array");
    }

    const consents = [];

    if (Array.isArray(consentsRaw)) {
        const seenIds = new Set();
        consentsRaw.forEach((rawConsent, index) => {
            const consent = parseConsent(rawConsent, `$.consents[${index}]`, errors, locales, seenIds);

            if (consent) {
                consents.push(consent);
            }
        });
    }

    if (errors.length > 0) {
        return { ok: false, errors };
    }

    const config = {
        revision,
        connectionGapHours,
        activityThrottleMinutes,
        bannerSnoozeMinutes,
        consents,
        consentsFingerprint: fingerprint(
            consents
                .map((consent) => ({ id: consent.id, version: consent.version }))
                .sort((a, b) => a.id.localeCompare(b.id)),
        ),
        // The revision and availableAt are runtime labels, not content.
        fingerprint: fingerprint({
            connectionGapHours,
            activityThrottleMinutes,
            bannerSnoozeMinutes,
            consents,
        }),
    };

    return { ok: true, config };
}

const pickText = (map, locale) => map?.[locale] ?? map?.en ?? null;

export function resolveConsent(consent, locale) {
    const defaultLabel =
        consent.default === null
            ? null
            : consent.kind === "boolean"
              ? consent.default
              : (consent.options.find((option) => option.id === consent.default)?.label?.[locale] ??
                consent.options.find((option) => option.id === consent.default)?.label?.en ??
                consent.default);

    return {
        id: consent.id,
        version: consent.version,
        kind: consent.kind,
        required: consent.required,
        refusalBlocks: consent.refusalBlocks,
        grace: consent.grace,
        default: consent.default,
        defaultLabel,
        title: pickText(consent.title, locale),
        description: pickText(consent.description, locale),
        document: consent.document
            ? { url: consent.document.url, label: pickText(consent.document.label, locale) }
            : null,
        options: consent.options.map((option) => ({ id: option.id, label: pickText(option.label, locale) })),
        contentFingerprint: consent.contentFingerprint,
        availableAt: consent.availableAt,
    };
}

export function resolveConsents(consents, locale) {
    return consents.map((consent) => resolveConsent(consent, locale));
}

export { canonicalJson, fingerprint };
export const CONSENT_FINGERPRINT_PATTERN = FINGERPRINT;
