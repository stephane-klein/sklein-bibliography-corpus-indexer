const FORM_CONTENT_TYPES = new Set(["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"]);

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// These endpoints authenticate with PKCE, a client secret or a Bearer token.
// They never read the session cookie, so a cross-site form POST cannot act on
// behalf of a signed-in user. The MCP endpoint also refuses a session cookie in
// its route handler.
export const CSRF_EXEMPT_PATHS = new Set(["/oauth/token", "/oauth/register", "/oauth/revoke", "/mcp/readonly"]);

export function normalizePath(pathname) {
    return pathname.length > 1 ? pathname.replace(/\/+$/u, "") : pathname;
}

export function isFormContentType(value) {
    if (!value) {
        return true;
    }

    const mediaType = value.split(";")[0].trim().toLowerCase();

    return FORM_CONTENT_TYPES.has(mediaType);
}

export function isCsrfForbidden({ method, contentType, origin, appOrigin, pathname }) {
    if (!MUTATING_METHODS.has(method)) {
        return false;
    }

    if (!isFormContentType(contentType)) {
        return false;
    }

    if (CSRF_EXEMPT_PATHS.has(normalizePath(pathname))) {
        return false;
    }

    return origin !== appOrigin;
}
