// Helpers shared by the browser, the SvelteKit server and the job worker for
// the optional Rustrak error tracking integration.

export const RUSTRAK_TUNNEL_PATH = "/-/sentry-tunnel";

export const RUSTRAK_DATA_COLLECTION = {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    stackFrameVariables: false,
    frameContextLines: 5,
};

export function parseRustrakDsn(dsn) {
    if (typeof dsn !== "string" || dsn.trim() === "") {
        return null;
    }

    let parsed;

    try {
        parsed = new URL(dsn.trim());
    } catch {
        return null;
    }

    const key = decodeURIComponent(parsed.username);
    const projectId = parsed.pathname.replace(/^\/+/u, "").replace(/\/+$/u, "");

    if (!key || !/^\d+$/u.test(projectId)) {
        return null;
    }

    return {
        key,
        projectId,
        protocol: parsed.protocol,
        host: parsed.host,
    };
}

export function isRustrakConfigured(dsn) {
    return parseRustrakDsn(dsn) !== null;
}

// Rebuilds the canonical DSN with the internal URL. When no internal URL is
// set, the canonical DSN is returned unchanged.
export function rustrakInternalDsn(dsn, internalUrl) {
    const parsed = parseRustrakDsn(dsn);

    if (!parsed) {
        return "";
    }

    const internalBase = normalizeBaseUrl(internalUrl);

    if (!internalBase) {
        return dsn.trim();
    }

    const target = new URL(internalBase);
    target.username = parsed.key;
    target.pathname = `/${parsed.projectId}`;

    return target.toString();
}

export function rustrakInternalBaseUrl(dsn, internalUrl) {
    const internalBase = normalizeBaseUrl(internalUrl);

    if (internalBase) {
        return internalBase;
    }

    const parsed = parseRustrakDsn(dsn);

    return parsed ? `${parsed.protocol}//${parsed.host}` : "";
}

function normalizeBaseUrl(value) {
    if (typeof value !== "string" || value.trim() === "") {
        return "";
    }

    try {
        const parsed = new URL(value.trim());

        return parsed.origin;
    } catch {
        return "";
    }
}

export function shouldCaptureRustrakStatus(status) {
    return status === undefined || status === null || status >= 500;
}

function sanitizeUrl(value) {
    if (typeof value !== "string" || value === "") {
        return value;
    }

    const withoutHash = value.split("#")[0];
    const withoutQuery = withoutHash.split("?")[0];

    return withoutQuery.replace(/\/invitations\/accept\/[^/]+/gu, "/invitations/accept/[token]");
}

function sanitizeBreadcrumb(breadcrumb) {
    if (!breadcrumb || typeof breadcrumb !== "object") {
        return breadcrumb;
    }

    if (breadcrumb.category === "console") {
        return null;
    }

    const copy = { ...breadcrumb };

    if (copy.data && typeof copy.data === "object") {
        const data = { ...copy.data };
        delete data.body;
        delete data.headers;
        delete data.cookies;
        delete data.query;

        for (const key of ["url", "from", "to", "path"]) {
            if (typeof data[key] === "string") {
                data[key] = sanitizeUrl(data[key]);
            }
        }

        copy.data = data;
    }

    return copy;
}

export function scrubRustrakEvent(event) {
    if (!event || typeof event !== "object") {
        return event;
    }

    delete event.user;
    delete event.server_name;
    delete event.extra;

    if (event.request && typeof event.request === "object") {
        delete event.request.cookies;
        delete event.request.data;
        delete event.request.query_string;
        delete event.request.headers;
        delete event.request.env;

        if (typeof event.request.url === "string") {
            event.request.url = sanitizeUrl(event.request.url);
        }
    }

    if (typeof event.transaction === "string") {
        event.transaction = sanitizeUrl(event.transaction);
    }

    if (Array.isArray(event.breadcrumbs)) {
        event.breadcrumbs = event.breadcrumbs
            .map((breadcrumb) => sanitizeBreadcrumb(breadcrumb))
            .filter((breadcrumb) => breadcrumb !== null);
    }

    return event;
}

function normalizeRelease(release) {
    if (typeof release !== "string" || release.trim() === "" || release === "unknown") {
        return undefined;
    }

    return release.trim();
}

export function buildRustrakInitOptions({ dsn, environment, release, internalUrl, tunnel, service, runtime }) {
    const parsed = parseRustrakDsn(dsn);

    if (!parsed) {
        return null;
    }

    const browser = typeof tunnel === "string" && tunnel !== "";
    const effectiveDsn = browser ? dsn.trim() : rustrakInternalDsn(dsn, internalUrl);

    if (!effectiveDsn) {
        return null;
    }

    return {
        dsn: effectiveDsn,
        environment: environment?.trim() || "production",
        release: normalizeRelease(release),
        ...(browser ? { tunnel } : {}),
        sendDefaultPii: false,
        includeServerName: false,
        maxBreadcrumbs: 20,
        dataCollection: RUSTRAK_DATA_COLLECTION,
        beforeSend: (event) => scrubRustrakEvent(event),
        beforeBreadcrumb: (breadcrumb) => sanitizeBreadcrumb(breadcrumb),
        initialScope: {
            tags: {
                ...(service ? { service } : {}),
                ...(runtime ? { runtime } : {}),
            },
        },
    };
}
