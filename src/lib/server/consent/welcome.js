// The welcome screen is a one-time onboarding step for accounts created by
// signup or invitation acceptance. Existing accounts carry a completion date,
// so the gate never sends them back to the screen.
const PAGE_ROUTE_PREFIXES = ["/(public)", "/(private)", "/(consent)", "/(oauth)/oauth/authorize"];
const EXEMPT_PATHS = new Set(["/consent/welcome", "/logout"]);

// SvelteKit serves the canonical page URL with a trailing slash here. The
// exemption must accept both forms, otherwise the gate redirects the welcome
// page to itself.
const normalizePath = (pathname) => (pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname);

export function shouldRedirectToConsentWelcome({ user, routeId, pathname }) {
    if (!user || user.consentWelcomeCompletedAt !== null) {
        return false;
    }

    if (!routeId || !PAGE_ROUTE_PREFIXES.some((prefix) => routeId.startsWith(prefix))) {
        return false;
    }

    return !EXEMPT_PATHS.has(normalizePath(pathname));
}
