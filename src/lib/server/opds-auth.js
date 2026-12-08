import { sql } from "#lib/server/pg.js";
import { validateApiToken, equalizePasswordCheckTiming, verifyPassword } from "#lib/server/auth/index.js";
import { parseBasicAuthorization } from "#lib/server/basic-auth.js";
import {
    LOGIN_WINDOW_MS,
    clearLoginAttempts,
    isLoginThrottled,
    registerLoginAttempt,
} from "#lib/server/auth/rate-limit.js";

// KOReader only speaks HTTP Basic on its OPDS catalogs. It sends the account
// email as the user name and the password (or an API token) as the password.
export async function requireOpdsUser(event) {
    if (event.locals.user) {
        return { user: event.locals.user };
    }

    const credentials = parseBasicAuthorization(event.request.headers.get("authorization"));

    if (!credentials) {
        return { response: unauthorized() };
    }

    const ip = event.getClientAddress();

    if (await isLoginThrottled({ ip, email: credentials.email, action: "opds" })) {
        return { response: tooManyRequests() };
    }

    // An API token is cheaper than Argon2 and keeps the account password out of
    // the reader. Accept it only for the same account.
    const token = await validateApiToken(credentials.password);

    if (token && !token.expired && token.user.email === credentials.email) {
        await clearLoginAttempts({ ip, email: credentials.email, action: "opds" });
        event.locals.user = token.user;
        event.locals.authMethod = "opds-token";
        return { user: token.user };
    }

    const [user] = await sql`
        SELECT id, email, display_name, password_hash, locale, is_active
          FROM users
         WHERE email = ${credentials.email}
    `;

    if (!user || !user.password_hash || !user.is_active) {
        // Equalize the response time for unknown, passwordless and deactivated
        // accounts, as the web sign-in form does.
        await equalizePasswordCheckTiming(credentials.password);
        await registerLoginAttempt({ ip, email: credentials.email, action: "opds", success: false });
        return { response: unauthorized() };
    }

    if (!(await verifyPassword(user.password_hash, credentials.password))) {
        await registerLoginAttempt({ ip, email: credentials.email, action: "opds", success: false });
        return { response: unauthorized() };
    }

    await clearLoginAttempts({ ip, email: credentials.email, action: "opds" });

    event.locals.user = {
        id: user.id,
        email: user.email,
        display_name: user.display_name,
        locale: user.locale,
    };
    event.locals.authMethod = "opds-basic";

    return { user: event.locals.user };
}

function unauthorized() {
    return new Response("Authentication required", {
        status: 401,
        headers: {
            "WWW-Authenticate": 'Basic realm="OPDS", charset="UTF-8"',
            "Cache-Control": "no-store",
        },
    });
}

function tooManyRequests() {
    return new Response("Too many authentication attempts", {
        status: 429,
        headers: {
            "Retry-After": String(Math.ceil(LOGIN_WINDOW_MS / 1000)),
            "Cache-Control": "no-store",
        },
    });
}
