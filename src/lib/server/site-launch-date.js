import { logger } from "#lib/server/logger.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parsePublicLaunchDate(raw) {
    if (typeof raw !== "string") {
        return null;
    }

    const value = raw.trim();

    if (!DATE_RE.test(value)) {
        return null;
    }

    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));

    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        return null;
    }

    return value;
}

export function readPublicLaunchDate() {
    const raw = process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_PUBLIC_LAUNCH_DATE;

    if (raw === undefined || raw.trim() === "") {
        return null;
    }

    const value = parsePublicLaunchDate(raw);

    if (!value) {
        logger.warn({ value: raw }, "Ignoring invalid public launch date");
    }

    return value;
}
