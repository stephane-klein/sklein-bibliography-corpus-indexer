import { sequence } from "@sveltejs/kit/hooks";
import { dev } from "$app/env";
import { getTextDirection, serverAsyncLocalStorage, toLocale } from "#lib/paraglide/runtime.js";
import { paraglideMiddleware } from "#lib/paraglide/server.js";
import { SESSION_COOKIE_NAME, setSessionCookie, validateApiToken, validateSession } from "#lib/server/auth/index.js";
import { logger } from "#lib/server/logger.js";
import { renderDuration } from "#lib/server/metrics.js";
import { sql } from "#lib/server/pg.js";
import { runWithMetrics as runWithPgMetrics, summarize as summarizePgMetrics } from "#lib/server/pg-metrics.js";
import { runWithMetrics as runWithS3Metrics, summarize as summarizeS3Metrics } from "#lib/server/s3-metrics.js";
import { installShutdown } from "#lib/server/lifecycle.js";
import { logAutheliaConfig } from "#lib/server/auth/oidc.js";
import { verifySmtpConnection } from "#lib/server/email/mailer.js";

export const init = () => {
    installShutdown({ dev });
    logAutheliaConfig();
    verifySmtpConnection();
};

const LOCALE_COOKIE = "locale";
const COOKIE_OPTS = { path: "/", maxAge: 34560000, sameSite: "lax", httpOnly: false };

async function authHandle({ event, resolve }) {
    event.locals.user = null;
    event.locals.authMethod = null;
    event.locals.apiTokenId = null;

    const sessionId = event.cookies.get(SESSION_COOKIE_NAME);

    if (sessionId) {
        const session = await validateSession(sessionId);

        if (session) {
            if (session.renewed) {
                setSessionCookie(event.cookies, session.id);
            }

            event.locals.user = session.user;
            event.locals.authMethod = "session";
        } else {
            event.cookies.delete(SESSION_COOKIE_NAME, { path: "/" });
        }
    }

    if (!event.locals.user) {
        const authHeader = event.request.headers.get("Authorization");

        if (authHeader?.startsWith("Bearer ")) {
            const raw = authHeader.slice(7);
            const token = await validateApiToken(raw);

            if (token?.expired) {
                event.locals.authFailure = "expired";
            } else if (token) {
                event.locals.user = token.user;
                event.locals.authMethod = "bearer";
                event.locals.apiTokenId = token.id;
            }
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

export const handle = sequence(
    requestHandler,
    metricsHandle,
    authHandle,
    acceptInvitationLocaleHandle,
    paraglideHandle,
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

    logger.error({ error, url: event.url.toString() }, "Unhandled error");
    return { message: "Internal Error" };
}
