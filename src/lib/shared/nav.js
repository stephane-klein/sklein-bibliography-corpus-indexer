// Tells whether a path is the given link or one of its child pages. The test
// compares whole path segments, so "/documents-old" does not match "/documents"
// and every page under "/my" keeps the account link active.
export function isCurrentPath(pathname, href) {
    return pathname === href || pathname.startsWith(`${href}/`);
}

// Returns the UnoCSS classes for one navigation link. The current link is
// darker and bold; the other links stay muted and underline on hover.
export function navLinkClass(isCurrent) {
    return isCurrent
        ? "text-gray-900 no-underline font-semibold"
        : "text-gray-500 no-underline hover:text-blue-600 hover:underline";
}
