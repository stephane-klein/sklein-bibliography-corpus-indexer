import { nanoid } from "nanoid";
import { sql } from "../pg.js";

export { hashPassword, equalizePasswordCheckTiming, verifyPassword } from "./password.js";

export const SESSION_COOKIE_NAME = "session";
export const SESSION_EXPIRES_IN_MS = 1000 * 60 * 60 * 24 * 30;

export function setSessionCookie(cookies, sessionId) {
    cookies.set(SESSION_COOKIE_NAME, sessionId, {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: SESSION_EXPIRES_IN_MS / 1000,
    });
}

export function generateId() {
    return nanoid();
}

function now() {
    return new Date();
}

export async function createSession(userId, expiresInMs = SESSION_EXPIRES_IN_MS) {
    const id = generateId();
    const expiresAt = new Date(now().getTime() + expiresInMs);

    await sql`INSERT INTO sessions (id, user_id, expires_at) VALUES (${id}, ${userId}, ${expiresAt})`;

    return { id, userId, expiresAt };
}

// Creates the session and sets both cookies for a user who just proved their
// identity, either with a password, a magic link or a sign-in code.
export async function startUserSession(cookies, user) {
    const session = await createSession(user.id);

    setSessionCookie(cookies, session.id);

    if (user.locale) {
        cookies.set("locale", user.locale, { path: "/", maxAge: 34560000, sameSite: "lax", httpOnly: false });
    }

    return session;
}

export async function validateSession(sessionId) {
    const [session] = await sql`
        SELECT s.id,
               s.expires_at,
               u.id AS user_id,
               u.email,
               u.display_name,
               u.locale,
               u.home_page,
               u.invitation_quota,
               u.is_admin,
               u.is_active,
               u.consent_welcome_completed_at,
               a.last_browser_at
        FROM sessions s
        INNER JOIN users u ON u.id = s.user_id
        LEFT JOIN user_activity a ON a.user_id = u.id
        WHERE s.id = ${sessionId}
    `;

    if (!session) return null;

    const nowMs = now().getTime();

    if (nowMs >= session.expires_at.getTime()) {
        await sql`DELETE FROM sessions WHERE id = ${session.id}`;
        return null;
    }

    if (!session.is_active) {
        await sql`DELETE FROM sessions WHERE id = ${session.id}`;
        return null;
    }

    if (nowMs >= session.expires_at.getTime() - SESSION_EXPIRES_IN_MS / 2) {
        const newExpiresAt = new Date(nowMs + SESSION_EXPIRES_IN_MS);
        await sql`UPDATE sessions SET expires_at = ${newExpiresAt} WHERE id = ${session.id}`;
        session.renewed = true;
    }

    return {
        id: session.id,
        renewed: Boolean(session.renewed),
        lastSeenAt: session.last_browser_at,
        user: {
            id: session.user_id,
            email: session.email,
            display_name: session.display_name,
            locale: session.locale,
            home_page: session.home_page,
            invitation_quota: session.invitation_quota,
            is_admin: session.is_admin,
            consentWelcomeCompletedAt: session.consent_welcome_completed_at,
        },
    };
}

export async function invalidateSession(sessionId) {
    await sql`DELETE FROM sessions WHERE id = ${sessionId}`;
}

export async function hashToken(token) {
    const encoder = new TextEncoder();
    const data = encoder.encode(token);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function generateApiTokenSecret() {
    return nanoid(48);
}

export async function createApiToken(userId, name, expiresInDays = null) {
    const id = generateId();
    const raw = generateApiTokenSecret();
    const tokenHash = await hashToken(raw);
    const expiresAt = expiresInDays ? new Date(now().getTime() + expiresInDays * 24 * 3600 * 1000) : null;

    await sql`INSERT INTO api_tokens (id, user_id, name, token_hash, expires_at)
              VALUES (${id}, ${userId}, ${name}, ${tokenHash}, ${expiresAt})`;

    return { id, name, raw };
}

export async function validateApiToken(raw) {
    const tokenHash = await hashToken(raw);

    const [token] = await sql`
        SELECT t.id, t.expires_at,
               u.id AS user_id, u.email, u.display_name, u.locale, u.home_page, u.invitation_quota, u.is_admin, u.is_active,
               u.consent_welcome_completed_at, a.last_seen_at
        FROM api_tokens t
        INNER JOIN users u ON u.id = t.user_id
        LEFT JOIN user_activity a ON a.user_id = u.id
        WHERE t.token_hash = ${tokenHash}
    `;

    if (!token) return null;
    if (!token.is_active) return null;
    if (token.expires_at && now().getTime() >= token.expires_at.getTime()) return { expired: true };

    await sql`UPDATE api_tokens SET last_used = ${now()} WHERE id = ${token.id}`;

    return {
        id: token.id,
        lastSeenAt: token.last_seen_at,
        user: {
            id: token.user_id,
            email: token.email,
            display_name: token.display_name,
            locale: token.locale,
            home_page: token.home_page,
            invitation_quota: token.invitation_quota,
            is_admin: token.is_admin,
            consentWelcomeCompletedAt: token.consent_welcome_completed_at,
        },
    };
}

export async function deleteApiToken(userId, tokenId) {
    const rows = await sql`
        DELETE FROM api_tokens
        WHERE id = ${tokenId} AND user_id = ${userId}
        RETURNING id
    `;

    return rows.length > 0;
}

export async function listUserApiTokens(userId) {
    return await sql`SELECT id, name, last_used, created_at, expires_at FROM api_tokens WHERE user_id = ${userId}`;
}

export async function createPasswordResetToken(email) {
    const [user] = await sql`SELECT id FROM users WHERE email = ${email}`;
    if (!user) return null;

    const raw = nanoid(48);
    const tokenHash = await hashToken(raw);
    const expiresAt = new Date(now().getTime() + 1000 * 60 * 30);

    await sql`INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
              VALUES (${generateId()}, ${user.id}, ${tokenHash}, ${expiresAt})`;

    return raw;
}

export async function validatePasswordResetToken(raw) {
    const tokenHash = await hashToken(raw);

    const [token] = await sql`
        SELECT t.id, t.user_id, t.expires_at, u.email
        FROM password_reset_tokens t
        INNER JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = ${tokenHash}
          AND t.used = FALSE
          AND t.expires_at > ${now()}
    `;

    if (!token) return null;

    return token;
}

export async function createMagicLoginToken(email) {
    const [user] = await sql`SELECT id FROM users WHERE email = ${email} AND is_active = TRUE`;
    if (!user) return null;

    const raw = nanoid(48);
    const tokenHash = await hashToken(raw);
    const expiresAt = new Date(now().getTime() + 1000 * 60 * 15);

    await sql`INSERT INTO magic_link_tokens (id, user_id, token_hash, expires_at)
              VALUES (${generateId()}, ${user.id}, ${tokenHash}, ${expiresAt})`;

    return raw;
}
