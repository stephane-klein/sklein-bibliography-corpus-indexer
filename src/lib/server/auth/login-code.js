import { randomInt } from "node:crypto";

import { nanoid } from "nanoid";

import { sql } from "../pg.js";
import { equalizePasswordCheckTiming, hashPassword, verifyPassword } from "./password.js";

// Sign-in codes are a second way to complete the sign-in email: the user can
// click the magic link or type the 6-digit code when the email is opened on
// another device.
export const LOGIN_CODE_EMAIL_COOKIE = "login_code_email";
export const LOGIN_CODE_TTL_MS = 1000 * 60 * 10;
export const LOGIN_CODE_MAX_ATTEMPTS = 5;

const LOGIN_CODE_LENGTH = 6;
const LOGIN_CODE_MAX = 10 ** LOGIN_CODE_LENGTH;
const LOGIN_CODE_EMAIL_COOKIE_MAX_AGE_S = 15 * 60;
const LOGIN_CODE_EMAIL_COOKIE_PATH = "/login/sent";

// Closed by default: only the literal "true" opens it, so a typo or a missing
// variable keeps the code disabled.
export function isLoginCodeEnabled(env = process.env) {
    return env.LOGIN_CODE_ENABLED === "true";
}

export function formatLoginCode(number) {
    return String(number).padStart(LOGIN_CODE_LENGTH, "0");
}

export function generateLoginCode() {
    return formatLoginCode(randomInt(0, LOGIN_CODE_MAX));
}

export function normalizeLoginCode(value) {
    return String(value ?? "").replace(/\s+/g, "");
}

export function isValidLoginCodeFormat(code) {
    return /^[0-9]{6}$/.test(code);
}

export function rememberLoginCodeEmail(cookies, email) {
    cookies.set(LOGIN_CODE_EMAIL_COOKIE, email, {
        path: LOGIN_CODE_EMAIL_COOKIE_PATH,
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: LOGIN_CODE_EMAIL_COOKIE_MAX_AGE_S,
    });
}

export function readLoginCodeEmail(cookies) {
    return cookies.get(LOGIN_CODE_EMAIL_COOKIE) ?? null;
}

export function forgetLoginCodeEmail(cookies) {
    cookies.delete(LOGIN_CODE_EMAIL_COOKIE, { path: LOGIN_CODE_EMAIL_COOKIE_PATH });
}

export async function createLoginCode(email) {
    const code = generateLoginCode();
    // Hash before the user lookup so an unknown email takes about the same
    // time as a known one.
    const codeHash = await hashPassword(code);

    const [user] = await sql`SELECT id, locale FROM users WHERE email = ${email} AND is_active = TRUE`;

    if (!user) return null;

    // Invalidate the previous code and insert the new one in the same statement.
    await sql`
        WITH invalidated AS (
            UPDATE login_code_tokens
            SET used = TRUE
            WHERE user_id = ${user.id} AND used = FALSE
        )
        INSERT INTO login_code_tokens (id, user_id, code_hash, expires_at)
        VALUES (${nanoid()}, ${user.id}, ${codeHash}, ${new Date(Date.now() + LOGIN_CODE_TTL_MS)})
    `;

    return { code, locale: user.locale };
}

export async function verifyLoginCode(email, code) {
    const [row] = await sql`
        SELECT t.id,
               t.code_hash,
               u.is_active
        FROM login_code_tokens t
        INNER JOIN users u ON u.id = t.user_id
        WHERE u.email = ${email}
          AND t.used = FALSE
          AND t.expires_at > now()
        ORDER BY t.created_at DESC
        LIMIT 1
    `;

    if (!row || !row.is_active) {
        // Equalize the response time with a real verification.
        await equalizePasswordCheckTiming(code);
        return null;
    }

    const valid = await verifyPassword(row.code_hash, code);

    if (!valid) {
        // Both SET expressions read the old failed_attempts value, so `used`
        // flips on the fifth wrong code.
        await sql`
            UPDATE login_code_tokens
            SET failed_attempts = failed_attempts + 1,
                used = failed_attempts + 1 >= ${LOGIN_CODE_MAX_ATTEMPTS}
            WHERE id = ${row.id}
        `;
        return null;
    }

    const [user] = await sql`
        WITH consumed AS (
            UPDATE login_code_tokens
            SET used = TRUE
            WHERE id = ${row.id}
              AND used = FALSE
              AND expires_at > now()
            RETURNING user_id
        )
        SELECT u.id AS user_id, u.locale
        FROM consumed c
        INNER JOIN users u ON u.id = c.user_id
        WHERE u.is_active = TRUE
    `;

    if (!user) return null;

    return { userId: user.user_id, locale: user.locale };
}
