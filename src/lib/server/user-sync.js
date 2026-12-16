// User sync batch planning. The route validates the batch, hashes passwords
// and token values outside the transaction, then asks this module what to
// write. planUserSync is pure: it reads existing rows and returns a decision.
// The route applies the decision with SQL and derives the summary from the
// plan, never from counters. planApiTokenChange() is the model this follows.
import { safeParse } from "valibot";
import { planApiTokenChange } from "./api-token-sync.js";
import { userSyncUpsertSchema } from "#lib/server/api-schemas/user.js";
import { normalizeUserFields } from "#lib/server/user-fields.js";

export class SyncError extends Error {
    constructor(status, detail) {
        super(detail);
        this.status = status;
        this.detail = detail;
    }
}

export function validateTokenSync(tokens, email) {
    const seenUpsert = new Set();
    const seenDelete = new Set();

    const upsert = (tokens?.upsert ?? []).map((token) => {
        const name = token.name.trim();

        if (seenUpsert.has(name)) {
            throw new SyncError(422, `duplicate token name in upsert for ${email}: ${name}`);
        }
        seenUpsert.add(name);

        const expiresAt =
            token.expires_at === undefined ? undefined : token.expires_at === null ? null : new Date(token.expires_at);

        if (expiresAt && expiresAt.getTime() <= Date.now()) {
            throw new SyncError(422, `expires_at must be in the future for ${email}: ${name}`);
        }

        return {
            name,
            token: token.token ?? null,
            expiresAt,
        };
    });

    const deletes = (tokens?.delete ?? []).map((rawName) => {
        const name = rawName.trim();

        if (seenDelete.has(name)) {
            throw new SyncError(422, `duplicate token name in delete for ${email}: ${name}`);
        }
        seenDelete.add(name);

        return name;
    });

    const upsertNames = new Set(upsert.map((token) => token.name));
    const conflict = deletes.find((name) => upsertNames.has(name));
    if (conflict) {
        throw new SyncError(422, `token name present in both upsert and delete for ${email}: ${conflict}`);
    }

    return { upsert, delete: deletes };
}

export function validateUpsertItem(item) {
    const fields = safeParse(userSyncUpsertSchema, item);
    if (!fields.success) {
        throw new SyncError(400, fields.issues[0].message);
    }
    const { password, tokens, is_admin, is_active, invitation_quota, invited_by_email } = fields.output;
    const { email, displayName, oidcIssuer, oidcSubject } = normalizeUserFields(fields.output);

    if (!email) throw new SyncError(400, "each upsert item must have a non-empty email");
    if (!displayName) throw new SyncError(400, "each upsert item must have a non-empty display_name");

    const hasOidc = oidcIssuer !== undefined || oidcSubject !== undefined;
    if ((oidcIssuer === undefined) !== (oidcSubject === undefined)) {
        throw new SyncError(422, "Both oidc_issuer and oidc_subject must be provided together");
    }

    const invitedByEmail = invited_by_email?.trim() || null;
    if (invitedByEmail && invitedByEmail.toLowerCase() === email.toLowerCase()) {
        throw new SyncError(422, `invited_by_email must differ from the user's own email: ${email}`);
    }

    return {
        email,
        displayName,
        password,
        oidcIssuer: oidcIssuer || null,
        oidcSubject: oidcSubject || null,
        hasOidc,
        isAdmin: is_admin,
        isActive: is_active,
        invitationQuota: invitation_quota,
        invitedByEmail,
        tokens: validateTokenSync(tokens, email),
    };
}

function tokenKey(userId, name) {
    return `${userId}\u0000${name}`;
}

// An omitted role field keeps the stored value on update and takes the column
// default on insert. A GitOps file that declares only identities must not strip
// the rights an administrator granted out of band.
function roleFields(item, existing) {
    return {
        isAdmin: item.isAdmin ?? existing?.is_admin ?? false,
        isActive: item.isActive ?? existing?.is_active ?? true,
        invitationQuota: item.invitationQuota ?? existing?.invitation_quota ?? 0,
    };
}

// Provenance is write-once: an accepted invitation already recorded for the
// invitee is kept, and a different inviter is a conflict. A new edge must not
// close a cycle, or the recursive invitation tree would never end.
function planLineage({ rows, inviterIdByEmail, existingAcceptedByUserId, ancestorParentByUserId }) {
    const plannedParentByUserId = new Map();
    const creates = [];
    let unchanged = 0;

    for (const row of rows) {
        const invitedByEmail = row.item.invitedByEmail;
        if (!invitedByEmail) continue;

        const inviterId = inviterIdByEmail.get(invitedByEmail);
        if (!inviterId) {
            throw new SyncError(422, `invited_by_email does not match a user: ${invitedByEmail}`);
        }

        const recordedInviterId = existingAcceptedByUserId.get(row.userId) ?? null;
        if (recordedInviterId) {
            if (recordedInviterId !== inviterId) {
                throw new SyncError(409, `user ${row.item.email} already has an accepted invitation from another user`);
            }
            unchanged += 1;
            continue;
        }

        const seen = new Set([row.userId]);
        let cursor = inviterId;
        while (cursor) {
            if (seen.has(cursor)) {
                throw new SyncError(422, `invited_by_email creates an invitation cycle for ${row.item.email}`);
            }
            seen.add(cursor);
            cursor = plannedParentByUserId.get(cursor) ?? ancestorParentByUserId.get(cursor) ?? null;
        }

        plannedParentByUserId.set(row.userId, inviterId);
        creates.push({
            acceptedUserId: row.userId,
            inviterUserId: inviterId,
            email: row.item.email,
            acceptedAt: row.existing?.created_at ?? null,
        });
    }

    return { creates, unchanged };
}

/**
 * Decides the whole sync from rows already loaded from the database.
 *
 * The caller builds userIdByEmail (it generates the ids of new users), loads
 * existingUsers, existingTokens and the lineage maps, then applies the returned
 * plan with SQL. The sets and maps it reads must be keyed exactly as the caller
 * loaded them: existingTokens is keyed by `${userId}\u0000${name}`.
 *
 * The optional lineage inputs are:
 *   inviterIdByEmail: every `invited_by_email` value to its user id, batch and
 *     database users included.
 *   existingAcceptedByUserId: invitee id to the inviter id of its recorded
 *     accepted invitation.
 *   ancestorParentByUserId: invitee id to its parent id, for the ancestors of
 *     the declared inviters. The cycle walk follows these edges.
 *
 * `hasOidc` and the raw `token` of each upsert are omitted; planUserSync does
 * not read them.
 */
export function planUserSync({
    items,
    userIdByEmail,
    deleteEmails,
    existingUsers,
    existingTokens,
    inviterIdByEmail = new Map(),
    existingAcceptedByUserId = new Map(),
    ancestorParentByUserId = new Map(),
}) {
    const rows = items.map((item) => ({
        item,
        userId: userIdByEmail.get(item.email),
        existing: existingUsers.get(item.email) ?? null,
    }));

    const userInserts = rows
        .filter((row) => !row.existing)
        .map((row) => ({
            userId: row.userId,
            email: row.item.email,
            displayName: row.item.displayName,
            passwordHash: row.item.passwordHash,
            oidcIssuer: row.item.oidcIssuer,
            oidcSubject: row.item.oidcSubject,
            ...roleFields(row.item, null),
        }));

    const userUpdates = rows
        .filter((row) => row.existing)
        .map((row) => ({
            email: row.item.email,
            displayName: row.item.displayName,
            passwordHash: row.item.password ? row.item.passwordHash : row.existing.password_hash,
            oidcIssuer: row.item.oidcIssuer,
            oidcSubject: row.item.oidcSubject,
            ...roleFields(row.item, row.existing),
        }));

    const tokenPlans = rows.flatMap((row) =>
        row.item.tokens.upsert.map((token) => {
            const existingToken = existingTokens.get(tokenKey(row.userId, token.name)) ?? null;

            return {
                ...planApiTokenChange({
                    existing: existingToken,
                    providedHash: token.providedHash,
                    generatedHash: token.generatedHash,
                    expiresAt: token.expiresAt,
                }),
                email: row.item.email,
                userId: row.userId,
                name: token.name,
                generatedRaw: token.generatedRaw,
                existingTokenId: existingToken?.id ?? null,
            };
        }),
    );

    const tokenInserts = tokenPlans
        .filter((tokenPlan) => tokenPlan.action === "created")
        .map((tokenPlan) => ({
            userId: tokenPlan.userId,
            name: tokenPlan.name,
            tokenHash: tokenPlan.tokenHash,
            expiresAt: tokenPlan.expiresAt,
        }));

    const tokenUpdates = tokenPlans
        .filter((tokenPlan) => tokenPlan.action === "updated")
        .map((tokenPlan) => ({
            id: tokenPlan.existingTokenId,
            tokenHash: tokenPlan.tokenHash,
            expiresAt: tokenPlan.expiresAt,
        }));

    const tokenDeletes = rows.flatMap((row) =>
        row.item.tokens.delete
            .map((name) => existingTokens.get(tokenKey(row.userId, name)))
            .filter((existingToken) => existingToken !== undefined)
            .map((existingToken) => existingToken.id),
    );

    const userDeletes = deleteEmails.filter((email) => existingUsers.has(email));

    const rawTokens = tokenPlans
        .filter((tokenPlan) => tokenPlan.generated && tokenPlan.action === "created")
        .map((tokenPlan) => ({ email: tokenPlan.email, name: tokenPlan.name, token: tokenPlan.generatedRaw }));

    const tokenCount = (action) => tokenPlans.filter((tokenPlan) => tokenPlan.action === action).length;

    const lineage = planLineage({
        rows,
        inviterIdByEmail,
        existingAcceptedByUserId,
        ancestorParentByUserId,
    });

    return {
        userInserts,
        userUpdates,
        userDeletes,
        lineageCreates: lineage.creates,
        tokenInserts,
        tokenUpdates,
        tokenDeletes,
        rawTokens,
        summary: {
            created: userInserts.length,
            updated: userUpdates.length,
            deleted: userDeletes.length,
            lineages: {
                created: lineage.creates.length,
                unchanged: lineage.unchanged,
            },
            tokens: {
                created: tokenCount("created"),
                updated: tokenCount("updated"),
                deleted: tokenDeletes.length,
                unchanged: tokenCount("unchanged"),
            },
        },
    };
}
