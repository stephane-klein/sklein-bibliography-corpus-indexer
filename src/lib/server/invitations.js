// Invitation rules shared by the page actions, the CLI scripts and the tests.
// The database is the final authority: create_invitation rechecks the quota
// and the granted quota cap, because the session value may be stale.

export const INVITATION_QUOTA_UNLIMITED = -1;

// Matches the DEFAULT of invitations.expires_at in sqls/migrations/00031_invitations.sql.
export const INVITATION_VALIDITY_DAYS = 15;

// Invitations stay closed by default: only the literal "true" opens them, so
// a typo or a missing variable keeps the feature off.
export function isInvitationsEnabled(env = process.env) {
    return env.INVITATIONS_ENABLED === "true";
}

// Moderation is closed by default: only the literal "true" makes new
// invitations wait for an administrator.
export function isInvitationsModerationEnabled(env = process.env) {
    return env.INVITATIONS_MODERATION_ENABLED === "true";
}

// Parses a quota form choice without applying a cap. mode is "none",
// "limited" or "unlimited"; count is the raw form value used by "limited".
// The invitation form caps the result with the inviter quota; the admin quota
// page sets the value directly.
export function planQuotaValue({ mode, count }) {
    if (mode === "none") {
        return { ok: true, value: 0 };
    }

    if (mode === "unlimited") {
        return { ok: true, value: INVITATION_QUOTA_UNLIMITED };
    }

    if (mode === "limited") {
        if (count === undefined || count === null || String(count).trim() === "") {
            return { ok: false, reason: "quota_count_required" };
        }

        const value = Number(count);

        if (!Number.isInteger(value) || value < 1) {
            return { ok: false, reason: "invalid_quota" };
        }

        return { ok: true, value };
    }

    return { ok: false, reason: "invalid_quota" };
}

// Parses the create form choice and applies the inviter quota cap. A grant of
// unlimited is allowed only when the inviter is unlimited too.
export function planGrantedQuota({ mode, count, inviterQuota }) {
    const plan = planQuotaValue({ mode, count });

    if (!plan.ok) {
        return plan;
    }

    if (mode === "none") {
        return plan;
    }

    if (mode === "unlimited") {
        if (inviterQuota !== INVITATION_QUOTA_UNLIMITED) {
            return { ok: false, reason: "grant_exceeds_quota" };
        }

        return plan;
    }

    if (inviterQuota !== INVITATION_QUOTA_UNLIMITED && plan.value > inviterQuota) {
        return { ok: false, reason: "grant_exceeds_quota" };
    }

    return plan;
}

// A user must not change their own invitation quota. The server applies this
// decision before the write; the interface only hides the form.
export function canChangeInvitationQuota({ actorId, targetId }) {
    return Boolean(actorId) && Boolean(targetId) && actorId !== targetId;
}

// Parses the CLI value: "0", "5" or "unlimited". An empty value means 0.
export function parseInvitationQuota(raw) {
    if (raw === undefined || raw === null || raw === "") {
        return { ok: true, value: 0 };
    }

    if (raw === "unlimited") {
        return { ok: true, value: INVITATION_QUOTA_UNLIMITED };
    }

    const value = Number(raw);

    if (!Number.isInteger(value) || value < 0) {
        return { ok: false, reason: "invalid_quota" };
    }

    return { ok: true, value };
}
