import { safeParse } from "valibot";
import { hashPassword } from "#lib/server/auth/index.js";
import { sql } from "#lib/server/pg.js";
import { userPatchSchema } from "#lib/server/api-schemas/user.js";
import { problem } from "#lib/server/problem.js";
import { normalizeUserFields } from "#lib/server/user-fields.js";
import { requireAdminToken } from "../../_helpers.js";

function userLinks(id) {
    return {
        self: { href: `/api/v1/admin/users/${id}` },
        collection: { href: "/api/v1/admin/users" },
    };
}

export async function GET(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const [user] = await sql`
        SELECT id, email, display_name, oidc_issuer, oidc_subject, is_active, invitation_quota, is_admin, created_at, updated_at
        FROM users WHERE id = ${event.params.id}
    `;

    if (!user) return problem(404, "User not found", event.request.url);

    return Response.json({
        data: user,
        _links: userLinks(user.id),
    });
}

export async function PATCH(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const [existing] = await sql`SELECT id FROM users WHERE id = ${event.params.id}`;
    if (!existing) return problem(404, "User not found", event.request.url);

    const body = await event.request.json();

    const parsed = safeParse(userPatchSchema, body);
    if (!parsed.success) {
        return problem(422, parsed.issues[0].message, event.request.url);
    }
    const { password, is_active, is_admin, invitation_quota } = parsed.output;
    const {
        email: emailTrim,
        displayName: displayNameTrim,
        oidcIssuer,
        oidcSubject,
    } = normalizeUserFields(parsed.output);

    if (emailTrim !== undefined) {
        const conflict = await sql`SELECT id FROM users WHERE email = ${emailTrim} AND id != ${event.params.id}`;
        if (conflict.length > 0) {
            return problem(409, "A user with this email already exists", event.request.url);
        }
    }

    if (oidcIssuer !== undefined || oidcSubject !== undefined) {
        if (oidcIssuer === undefined || oidcSubject === undefined) {
            return problem(422, "Both oidc_issuer and oidc_subject must be provided together", event.request.url);
        }

        const conflict = await sql`
            SELECT id FROM users
            WHERE oidc_issuer = ${oidcIssuer} AND oidc_subject = ${oidcSubject}
            AND id != ${event.params.id}
        `;
        if (conflict.length > 0) {
            return problem(409, "A user with this OIDC pair already exists", event.request.url);
        }
    }

    if (Object.keys(body).length === 0) {
        return problem(400, "No fields to update", event.request.url);
    }

    let passwordHash = null;
    if (password) {
        passwordHash = await hashPassword(password);
    }

    const [user] = await sql`
        UPDATE users
        SET
            email         = COALESCE(${emailTrim || null}, email),
            display_name  = COALESCE(${displayNameTrim || null}, display_name),
            password_hash = CASE WHEN ${!!password} THEN ${passwordHash} ELSE password_hash END,
            oidc_issuer   = COALESCE(${oidcIssuer || null}, oidc_issuer),
            oidc_subject  = COALESCE(${oidcSubject || null}, oidc_subject),
            is_active     = COALESCE(${is_active !== undefined ? is_active : null}, is_active),
            is_admin      = COALESCE(${is_admin !== undefined ? is_admin : null}, is_admin),
            invitation_quota = COALESCE(
                ${invitation_quota !== undefined ? invitation_quota : null}::int,
                invitation_quota
            )
        WHERE id = ${event.params.id}
        RETURNING id, email, display_name, oidc_issuer, oidc_subject, is_active, invitation_quota, is_admin, created_at, updated_at
    `;

    return Response.json({
        data: user,
        _links: userLinks(user.id),
    });
}

export async function DELETE(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const [existing] = await sql`SELECT id FROM users WHERE id = ${event.params.id}`;
    if (!existing) return problem(404, "User not found", event.request.url);

    await sql`DELETE FROM users WHERE id = ${event.params.id}`;

    return new Response(null, { status: 204 });
}
