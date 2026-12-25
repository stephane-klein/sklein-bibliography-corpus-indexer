import { sequence } from "@sveltejs/kit/hooks";
import { redirect } from "@sveltejs/kit";
import * as Sentry from "@sentry/sveltekit";
import { dev } from "$app/env";
import { PUBLIC_RUSTRAK_DSN } from "$app/env/public";
import { getTextDirection, serverAsyncLocalStorage, toLocale } from "#lib/paraglide/runtime.js";
import { paraglideMiddleware } from "#lib/paraglide/server.js";
import { SESSION_COOKIE_NAME, setSessionCookie, validateApiToken, validateSession } from "#lib/server/auth/index.js";
import { getAppOrigin } from "#lib/server/app-origin.js";
import { getConsentConfig, startConsentConfigListener } from "#lib/server/consent/config.js";
import { getConsentGateState, recordUserActivity } from "#lib/server/consent/store.js";
import { shouldRedirectToConsentWelcome } from "#lib/server/consent/welcome.js";
import { isCsrfForbidden } from "#lib/server/csrf.js";
import { logger } from "#lib/server/logger.js";
import { renderDuration } from "#lib/server/metrics.js";
import {
    ACCESS_TOKEN_PREFIX,
    AUTHORIZATION_CODE_PREFIX,
    CLIENT_SECRET_PREFIX,
    REFRESH_TOKEN_PREFIX,
} from "#lib/server/oauth/config.js";
import { validateOAuthAccessToken } from "#lib/server/oauth/store.js";
import { sql } from "#lib/server/pg.js";
import { runWithMetrics as runWithPgMetrics, summarize as summarizePgMetrics } from "#lib/server/pg-metrics.js";
import { runWithMetrics as runWithS3Metrics, summarize as summarizeS3Metrics } from "#lib/server/s3-metrics.js";
import { installShutdown, onShutdown } from "#lib/server/lifecycle.js";
import { startJobWorker } from "#lib/server/jobs/worker.js";
import { isRustrakConfigured, shouldCaptureRustrakStatus } from "#lib/shared/rustrak.js";
import { logAutheliaConfig } from "#lib/server/auth/oidc.js";
import { problem } from "#lib/server/problem.js";
import { verifySmtpConnection } from "#lib/server/email/mailer.js";

export const init = async () => {
    installShutdown({ dev });
    if (isRustrakConfigured(PUBLIC_RUSTRAK_DSN)) {
        onShutdown(() => Sentry.flush(2000).catch(() => false));
    }
    logAutheliaConfig();
    verifySmtpConnection();

    if (process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_WORKER_MODE === "in-process") {
        startJobWorker()
            .then((worker) => {
                logger.info({ workerId: worker.workerId }, "Job worker started in the web process");
            })
            .catch((error) => {
                logger.error({ error }, "Failed to start the job worker");
            });
    }

    // An invalid mounted file stops the process at boot, before the first
    // request. The listener then reloads every change written in the database.
    await getConsentConfig();
    await startConsentConfigListener();
};

const LOCALE_COOKIE = "locale";
const COOKIE_OPTS = { path: "/", maxAge: 34560000, sameSite: "lax", httpOnly: false };

function isMcpReadonlyPath(pathname) {
    const normalized = pathname.length > 1 ? pathname.replace(/\/+$/u, "") : pathname;

    return normalized === "/mcp/readonly";
}

function isOAuthOnlyPrefix(raw) {
    return (
        raw.startsWith(REFRESH_TOKEN_PREFIX) ||
        raw.startsWith(AUTHORIZATION_CODE_PREFIX) ||
        raw.startsWith(CLIENT_SECRET_PREFIX)
    );
}

// SvelteKit's built-in CSRF check is disabled in vite.config.js because the
// OAuth token endpoint receives a form POST without an Origin header. This
// handler reproduces the check and exempts only the cookie-less protocol
// endpoints and the Bearer-only MCP endpoint.
function csrfHandle({ event, resolve }) {
    if (
        isCsrfForbidden({
            method: event.request.method,
            contentType: event.request.headers.get("content-type"),
            origin: event.request.headers.get("origin"),
            appOrigin: getAppOrigin(),
            pathname: event.url.pathname,
        })
    ) {
        return new Response("Cross-site POST form submissions are forbidden", { status: 403 });
    }

    return resolve(event);
}

async function authHandle({ event, resolve }) {
    if (event.route.id?.includes("(infra)")) {
        return resolve(event);
    }

    event.locals.user = null;
    event.locals.authMethod = null;
    event.locals.authKind = null;
    event.locals.apiTokenId = null;
    event.locals.oauthGrantId = null;
    event.locals.oauthClientId = null;
    event.locals.oauthClientName = null;
    event.locals.oauthAccessTokenId = null;
    event.locals.oauthScopes = null;
    event.locals.oauthResource = null;
    event.locals.lastSeenAt = null;
    event.locals.authFailure = null;

    // API token requests update the security activity, but they are not browser
    // presence and must not enter the consent-gated activity history.
    let browserSession = false;
    const sessionId = event.cookies.get(SESSION_COOKIE_NAME);

    if (sessionId) {
        const session = await validateSession(sessionId);

        if (session) {
            if (session.renewed) {
                setSessionCookie(event.cookies, session.id);
            }

            event.locals.user = session.user;
            event.locals.authMethod = "session";
            event.locals.authKind = "session";
            event.locals.lastSeenAt = session.lastSeenAt;
            browserSession = true;
        } else {
            event.cookies.delete(SESSION_COOKIE_NAME, { path: "/" });
        }
    }

    if (!event.locals.user) {
        const authHeader = event.request.headers.get("Authorization");

        if (authHeader?.startsWith("Bearer ")) {
            const raw = authHeader.slice(7);

            if (raw.startsWith(ACCESS_TOKEN_PREFIX)) {
                // An OAuth access token is scoped to the MCP resource. Do not
                // let it authenticate a page or a general API route.
                if (isMcpReadonlyPath(event.url.pathname)) {
                    const token = await validateOAuthAccessToken(raw);

                    if (token) {
                        event.locals.user = token.user;
                        event.locals.authMethod = "bearer";
                        event.locals.authKind = "oauth";
                        event.locals.oauthGrantId = token.grantId;
                        event.locals.oauthClientId = token.clientId;
                        event.locals.oauthClientName = token.clientName;
                        event.locals.oauthAccessTokenId = token.id;
                        event.locals.oauthScopes = token.scopes;
                        event.locals.oauthResource = token.resource;
                        event.locals.lastSeenAt = token.lastSeenAt;
                    } else {
                        event.locals.authFailure = "invalid";
                    }
                } else {
                    event.locals.authFailure = "invalid";
                }
            } else if (isOAuthOnlyPrefix(raw)) {
                event.locals.authFailure = "invalid";
            } else {
                const token = await validateApiToken(raw);

                if (token?.expired) {
                    event.locals.authFailure = "expired";
                } else if (token) {
                    event.locals.user = token.user;
                    event.locals.authMethod = "bearer";
                    event.locals.authKind = "api_token";
                    event.locals.apiTokenId = token.id;
                    event.locals.lastSeenAt = token.lastSeenAt;
                }
            }
        }
    }

    const user = event.locals.user;

    if (user) {
        const config = await getConsentConfig();
        const lastSeenAt = event.locals.lastSeenAt;
        const throttleMs = config.activityThrottleMinutes * 60 * 1000;
        const activityIsStale = !lastSeenAt || Date.now() - new Date(lastSeenAt).getTime() >= throttleMs;

        if (activityIsStale) {
            await recordUserActivity(user.id, config.connectionGapHours, browserSession);
        }
    }

    const rawCookieLocale = event.cookies.get(LOCALE_COOKIE);
    const effectiveLocale = toLocale(rawCookieLocale) ?? toLocale(event.locals.user?.locale);

    if (effectiveLocale) {
        event.locals.effectiveLocale = effectiveLocale;
        event.cookies.set(LOCALE_COOKIE, effectiveLocale, COOKIE_OPTS);
    } else if (rawCookieLocale) {
        event.cookies.delete(LOCALE_COOKIE, { path: "/" });
    }

    const route = event.route.id;

    if (route?.includes("(infra)")) {
        return resolve(event);
    }

    const end = renderDuration.startTimer({ route: route ?? "unknown" });
    const response = await resolve(event);

    end();

    return response;
}

// The invitation link opens in the language chosen by the inviter. The form
// then offers a preferred language field, preset to that value, for the account.
// The paraglide middleware runs after this handler, so it renders the current
// request in the invitation language.
async function acceptInvitationLocaleHandle({ event, resolve }) {
    if (!event.url.pathname.startsWith("/invitations/accept/")) {
        return resolve(event);
    }

    const token = event.params.token;
    if (!token) {
        return resolve(event);
    }

    const [invitation] = await sql`
        SELECT locale FROM invitations WHERE token = ${token}
    `;
    const locale = toLocale(invitation?.locale);

    if (locale) {
        event.locals.effectiveLocale = locale;
        event.cookies.set(LOCALE_COOKIE, locale, COOKIE_OPTS);
    }

    return resolve(event);
}

// Keeps an account created by signup or invitation acceptance on the one-time
// welcome screen until it is completed. The account's completion date is read
// from the session, so the gate adds no query. Page routes are covered; the API
// keeps the recurring consent gate below. Existing accounts are marked complete
// by the migration and never enter this gate.
async function consentWelcomeHandle({ event, resolve }) {
    if (
        shouldRedirectToConsentWelcome({
            user: event.locals.user,
            routeId: event.route.id,
            pathname: event.url.pathname,
        })
    ) {
        const returnTo = `${event.url.pathname}${event.url.search}`;

        throw redirect(303, `/consent/welcome?returnTo=${encodeURIComponent(returnTo)}`);
    }

    return resolve(event);
}

// Blocks the private area, the MCP API and the authenticated API until every
// blocking consent is satisfied. The check covers form actions too, because a
// layout load never runs for a POST. The consent pages themselves are exempt,
// otherwise the user could never answer. The gate summary is kept in locals so
// the private layout can render the pending banner without a second query.
//
// OPDS authenticates with HTTP Basic inside the route, after this hook. The
// OPDS clients therefore get their own check in requireOpdsUser.
const API_DOC_PATHS = new Set(["/api/reference", "/api/v1/openapi.json"]);

async function consentHandle({ event, resolve }) {
    const user = event.locals.user;

    if (!user) {
        return resolve(event);
    }

    const route = event.route.id;

    if (!route) {
        return resolve(event);
    }

    if (route.includes("(infra)") || route.includes("/(consent)")) {
        return resolve(event);
    }

    const isPrivate = route.startsWith("/(private)");
    const isMcpApi = route.startsWith("/(mcp)/mcp/readonly");
    const isApi = route.startsWith("/(api)");
    const isOAuthAuthorize = route === "/(oauth)/oauth/authorize";

    if (!isPrivate && !isMcpApi && !isApi && !isOAuthAuthorize) {
        return resolve(event);
    }

    if (route === "/(private)/logout") {
        return resolve(event);
    }

    if (isApi && API_DOC_PATHS.has(event.url.pathname)) {
        return resolve(event);
    }

    const config = await getConsentConfig();

    if (config.consents.length === 0) {
        return resolve(event);
    }

    const gate = await getConsentGateState(user.id, event.locals.effectiveLocale ?? "en");

    event.locals.consentGate = gate;

    if (!gate.blocking) {
        return resolve(event);
    }

    // A browser that opens an API page, such as the OPDS documentation page,
    // is redirected to the consent form. A program gets a problem response.
    const wantsHtml = event.request.headers.get("accept")?.includes("text/html") ?? false;

    if ((isApi || isMcpApi || isOAuthAuthorize) && !wantsHtml) {
        return problem(403, "Consent required", event.request.url);
    }

    const returnTo = `${event.url.pathname}${event.url.search}`;

    throw redirect(303, `/consent?returnTo=${encodeURIComponent(returnTo)}`);
}

const paraglideHandle = ({ event, resolve }) =>
    paraglideMiddleware(event.request, ({ request, locale }) => {
        event.request = request;

        const effectiveLocale = event.locals.effectiveLocale || locale;
        const outerStore = serverAsyncLocalStorage.getStore();

        return serverAsyncLocalStorage.run({ ...outerStore, locale: effectiveLocale }, () =>
            resolve(event, {
                transformPageChunk: ({ html }) =>
                    html
                        .replace("%paraglide.lang%", effectiveLocale)
                        .replace("%paraglide.dir%", getTextDirection(effectiveLocale)),
            }),
        );
    });

async function metricsHandle({ event, resolve }) {
    return runWithS3Metrics(() =>
        runWithPgMetrics(async () => {
            const t0 = performance.now();

            const response = await resolve(event);

            const t1 = performance.now();
            const pgMetrics = summarizePgMetrics();
            const s3Metrics = summarizeS3Metrics();
            const phase = event.isDataRequest ? "csr" : "ssr";
            const timings = [];

            // Server-Timing header is the transmission channel to TechInfoPopup
            // (not the idiomatic SvelteKit +page.server.js loader approach,
            // because these metrics belong to the request lifecycle itself,
            // not to any specific route)
            if (pgMetrics) {
                timings.push(`${phase}-pgcount;dur=${pgMetrics.sqlQueryCount}`);
                timings.push(`${phase}-pgtime;dur=${pgMetrics.totalQueryMs.toFixed(1)}`);
            }

            if (s3Metrics) {
                timings.push(`${phase}-s3count;dur=${s3Metrics.count}`);
                timings.push(`${phase}-s3time;dur=${s3Metrics.totalMs.toFixed(1)}`);
            }

            timings.push(`${phase}-processing;dur=${(t1 - t0).toFixed(1)}`);

            response.headers.set("Server-Timing", timings.join(", "));

            return response;
        }),
    );
}

/** @type {import('@sveltejs/kit/hooks').Handle} */
async function requestHandler({ event, resolve }) {
    const response = await resolve(event);

    // Prevent the one-time magic-login token (carried in the callback URL) from
    // leaking to third-party sites via the Referer header of subsequent requests.
    // `no-referrer` makes browsers send Origin: null on form POSTs, which breaks
    // SvelteKit's CSRF check, so keep the referrer on same-origin requests only.
    response.headers.set("Referrer-Policy", "same-origin");

    return response;
}

const serverHandlers = [
    requestHandler,
    csrfHandle,
    metricsHandle,
    authHandle,
    acceptInvitationLocaleHandle,
    consentWelcomeHandle,
    consentHandle,
    paraglideHandle,
];

export const handle = sequence(
    ...(isRustrakConfigured(PUBLIC_RUSTRAK_DSN) ? [Sentry.sentryHandle(), ...serverHandlers] : serverHandlers),
);

export function handleError({ kind, error, event }) {
    const status = kind === "framework" ? error.status : undefined;

    if (!dev && status && status < 500) {
        return { message: status === 404 ? "Not Found" : "Client Error" };
    }

    if (dev && status === 404) {
        logger.warn({ url: event.url.toString() }, "Not found");
        return { message: "Not Found" };
    }

    if (kind !== "validation" && shouldCaptureRustrakStatus(status) && isRustrakConfigured(PUBLIC_RUSTRAK_DSN)) {
        Sentry.captureException(error);
    }

    logger.error({ error, url: event.url.toString() }, "Unhandled error");
    return { message: "Internal Error" };
}
