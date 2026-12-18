import { m } from "#lib/paraglide/messages.js";

// Entries of the account section. The header user menu and the account sidebar
// both read this list, so a new account page appears in the two navigations.
const ACCOUNT_NAV_ITEMS = [
    { href: "/my/profile", labelKey: "nav_profile" },
    { href: "/my/preference", labelKey: "nav_preferences" },
    { href: "/my/tokens", labelKey: "nav_tokens" },
    { href: "/my/connections", labelKey: "nav_connections" },
    { href: "/my/consents", labelKey: "nav_consents", consentsOnly: true },
    { href: "/my/activity", labelKey: "nav_activity", consentsOnly: true },
    { href: "/my/password", labelKey: "my_password_section" },
    { href: "/mcp/log", labelKey: "nav_mcp_log" },
];

// Returns the account entries with translated labels. The consent pages only
// appear when at least one consent is configured.
export function accountLinks(consentsEnabled) {
    return ACCOUNT_NAV_ITEMS.filter((item) => consentsEnabled || !item.consentsOnly).map((item) => ({
        href: item.href,
        label: m[item.labelKey](),
    }));
}
