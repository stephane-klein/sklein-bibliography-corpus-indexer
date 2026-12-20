import { sql } from "#lib/server/pg.js";

// The shared admin token is not tied to a users row. The import attributes the
// documents to the active administrator whose email is configured for the
// deployment. This is the same account used for invitation moderation.
export function configuredAdminEmail() {
    return process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_EMAIL?.trim() ?? "";
}

export async function resolveConfiguredAdminUser() {
    const email = configuredAdminEmail();

    if (!email) {
        return { user: null, reason: "missing_admin_email" };
    }

    const [user] = await sql`
        SELECT id, email, is_admin, is_active
          FROM users
         WHERE lower(email) = lower(${email})
    `;

    if (!user) {
        return { user: null, reason: "unknown_admin_email" };
    }

    if (!user.is_admin || !user.is_active) {
        return { user: null, reason: "inactive_or_non_admin" };
    }

    return { user, reason: null };
}
