import { resolveConfiguredAdminUser } from "#lib/server/admin-account.js";
import { problem } from "#lib/server/problem.js";

const ADMIN_TOKEN = process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN;

const ADMIN_ACCOUNT_ERRORS = {
    missing_admin_email: "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_EMAIL is not set",
    unknown_admin_email: "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_EMAIL does not match a user",
    inactive_or_non_admin: "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_EMAIL must name an active administrator",
};

export function requireAdminToken(event) {
    if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 32) {
        return Response.json(
            {
                type: "about:blank",
                title: "Configuration Error",
                status: 500,
                detail: "Admin token is not configured or must be at least 32 characters long",
                instance: event.request.url,
            },
            { status: 500 },
        );
    }

    const authHeader = event.request.headers.get("Authorization");

    if (!authHeader?.startsWith("Bearer ") || authHeader.slice(7) !== ADMIN_TOKEN) {
        return problem(401, "Admin token required", event.request.url);
    }

    return null;
}

// For endpoints that record which account acted. The admin token itself is a
// shared secret, so the configured administrator account is the actor.
export async function requireAdminActor(event) {
    const authError = requireAdminToken(event);
    if (authError) return { error: authError };

    const { user, reason } = await resolveConfiguredAdminUser();

    if (!user) {
        return {
            error: problem(
                500,
                `Admin account configuration error: ${ADMIN_ACCOUNT_ERRORS[reason]}`,
                event.request.url,
            ),
        };
    }

    return { user };
}

export function generateCursor(user) {
    return Buffer.from(
        JSON.stringify({
            created_at: user.created_at,
            id: user.id,
        }),
    ).toString("base64");
}
