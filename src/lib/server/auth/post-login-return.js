import { safeReturnPath } from "#lib/shared/return-path.js";

export const POST_LOGIN_RETURN_COOKIE = "post_login_return";

const COOKIE_MAX_AGE_SECONDS = 10 * 60;
const MAX_PATH_CHARS = 2048;

// Remembers the page that asked for a sign-in, such as the OAuth consent page.
// The value is an internal path only; safeReturnPath rejects an external URL.
export function rememberPostLoginReturn(cookies, path) {
    const safePath = safeReturnPath(path);

    if (safePath === "/" || safePath.length > MAX_PATH_CHARS) {
        return;
    }

    cookies.set(POST_LOGIN_RETURN_COOKIE, safePath, {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: COOKIE_MAX_AGE_SECONDS,
    });
}

export function consumePostLoginReturn(cookies) {
    const value = cookies.get(POST_LOGIN_RETURN_COOKIE);

    if (value !== undefined) {
        cookies.delete(POST_LOGIN_RETURN_COOKIE, { path: "/" });
    }

    return safeReturnPath(value);
}
