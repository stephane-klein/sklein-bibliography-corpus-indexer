import assert from "node:assert/strict";
import test from "node:test";

import { planUserSync, SyncError, validateTokenSync, validateUpsertItem } from "../src/lib/server/user-sync.js";

const USER_ID = "user-1";

function item({ email = "user@example.com", tokens = { upsert: [], delete: [] } } = {}) {
    return {
        email,
        displayName: "User",
        password: null,
        oidcIssuer: null,
        oidcSubject: null,
        hasOidc: false,
        tokens,
    };
}

function prepared({ tokens = { upsert: [], delete: [] }, ...overrides } = {}) {
    return {
        passwordHash: null,
        ...item(),
        isAdmin: undefined,
        isActive: undefined,
        invitationQuota: undefined,
        invitedByEmail: null,
        ...overrides,
        tokens,
    };
}

function fixture({
    existing = null,
    items = [prepared()],
    deleteEmails = [],
    inviterIdByEmail = new Map(),
    existingAcceptedByUserId = new Map(),
    ancestorParentByUserId = new Map(),
} = {}) {
    const existingUsers = new Map(existing ? [[existing.email, existing]] : []);
    const existingTokens = new Map((existing?.tokens ?? []).map((token) => [`${USER_ID}\u0000${token.name}`, token]));
    const userIdByEmail = new Map([[items[0].email, existing?.id ?? USER_ID]]);

    return planUserSync({
        items,
        userIdByEmail,
        deleteEmails,
        existingUsers,
        existingTokens,
        inviterIdByEmail,
        existingAcceptedByUserId,
        ancestorParentByUserId,
    });
}

test("plans an insert for a new user", () => {
    const plan = fixture();

    assert.deepEqual(plan.userInserts, [
        {
            userId: USER_ID,
            email: "user@example.com",
            displayName: "User",
            passwordHash: null,
            oidcIssuer: null,
            oidcSubject: null,
            isAdmin: false,
            isActive: true,
            invitationQuota: 0,
        },
    ]);
    assert.equal(plan.userUpdates.length, 0);
    assert.equal(plan.userDeletes.length, 0);
    assert.equal(plan.summary.created, 1);
    assert.equal(plan.summary.updated, 0);
});

test("plans an update for an existing user and keeps the stored hash", () => {
    const existing = {
        id: USER_ID,
        email: "user@example.com",
        password_hash: "stored",
        is_admin: true,
        is_active: false,
        invitation_quota: 5,
    };
    const plan = fixture({ existing });

    assert.equal(plan.userInserts.length, 0);
    assert.deepEqual(plan.userUpdates, [
        {
            email: "user@example.com",
            displayName: "User",
            passwordHash: "stored",
            oidcIssuer: null,
            oidcSubject: null,
            isAdmin: true,
            isActive: false,
            invitationQuota: 5,
        },
    ]);
    assert.equal(plan.summary.updated, 1);
});

test("applies declared roles and keeps the stored ones when the field is omitted", () => {
    const existing = {
        id: USER_ID,
        email: "user@example.com",
        password_hash: "stored",
        is_admin: true,
        is_active: true,
        invitation_quota: 5,
    };

    const declared = fixture({
        existing,
        items: [prepared({ isAdmin: false, isActive: false, invitationQuota: 0 })],
    });
    assert.equal(declared.userUpdates[0].isAdmin, false);
    assert.equal(declared.userUpdates[0].isActive, false);
    assert.equal(declared.userUpdates[0].invitationQuota, 0);

    const partial = fixture({ existing, items: [prepared({ isAdmin: false })] });
    assert.equal(partial.userUpdates[0].isAdmin, false);
    assert.equal(partial.userUpdates[0].isActive, true);
    assert.equal(partial.userUpdates[0].invitationQuota, 5);
});

test("uses the supplied password hash for an existing user", () => {
    const existing = { id: USER_ID, email: "user@example.com", password_hash: "stored" };
    const plan = fixture({
        existing,
        items: [prepared({ password: "new-password", passwordHash: "new-hash" })],
    });

    assert.equal(plan.userUpdates[0].passwordHash, "new-hash");
});

test("plans a generated token and surfaces it once as a raw token", () => {
    const plan = fixture({
        items: [
            prepared({
                tokens: {
                    upsert: [
                        {
                            name: "demo",
                            providedHash: null,
                            generatedRaw: "raw",
                            generatedHash: "h".repeat(64),
                            expiresAt: null,
                        },
                    ],
                    delete: [],
                },
            }),
        ],
    });

    assert.deepEqual(plan.tokenInserts, [
        { userId: USER_ID, name: "demo", tokenHash: "h".repeat(64), expiresAt: null },
    ]);
    assert.deepEqual(plan.rawTokens, [{ email: "user@example.com", name: "demo", token: "raw" }]);
    assert.equal(plan.summary.tokens.created, 1);
    assert.equal(plan.summary.tokens.updated, 0);
    assert.equal(plan.summary.tokens.unchanged, 0);
});

test("keeps clear passwords and raw tokens out of the user write rows", () => {
    const plan = fixture({
        items: [
            prepared({
                password: "clear-password",
                passwordHash: "hashed-password",
                tokens: {
                    upsert: [
                        {
                            name: "demo",
                            providedHash: null,
                            generatedRaw: "raw-token",
                            generatedHash: "h".repeat(64),
                            expiresAt: null,
                        },
                    ],
                    delete: [],
                },
            }),
        ],
    });

    assert.equal("password" in plan.userInserts[0], false);
    assert.equal("tokens" in plan.userInserts[0], false);
    assert.deepEqual(plan.rawTokens, [{ email: "user@example.com", name: "demo", token: "raw-token" }]);
});

test("plans no token change when the supplied value matches", () => {
    const hash = "h".repeat(64);
    const existing = {
        id: USER_ID,
        email: "user@example.com",
        password_hash: "stored",
        tokens: [{ id: "token-1", name: "demo", token_hash: hash, expires_at: null }],
    };
    const plan = fixture({
        existing,
        items: [
            prepared({
                tokens: {
                    upsert: [
                        {
                            name: "demo",
                            providedHash: hash,
                            generatedRaw: null,
                            generatedHash: null,
                            expiresAt: undefined,
                        },
                    ],
                    delete: [],
                },
            }),
        ],
    });

    assert.equal(plan.tokenInserts.length, 0);
    assert.equal(plan.tokenUpdates.length, 0);
    assert.deepEqual(plan.rawTokens, []);
    assert.equal(plan.summary.tokens.unchanged, 1);
});

test("plans a token update when the hash or the expiration changes", () => {
    const nextExpiresAt = new Date("2028-01-01T00:00:00Z");
    const existing = {
        id: USER_ID,
        email: "user@example.com",
        password_hash: "stored",
        tokens: [{ id: "token-1", name: "demo", token_hash: "h".repeat(64), expires_at: null }],
    };
    const plan = fixture({
        existing,
        items: [
            prepared({
                tokens: {
                    upsert: [
                        {
                            name: "demo",
                            providedHash: "i".repeat(64),
                            generatedRaw: null,
                            generatedHash: null,
                            expiresAt: nextExpiresAt,
                        },
                    ],
                    delete: [],
                },
            }),
        ],
    });

    assert.deepEqual(plan.tokenUpdates, [{ id: "token-1", tokenHash: "i".repeat(64), expiresAt: nextExpiresAt }]);
    assert.equal(plan.summary.tokens.updated, 1);
});

test("plans a delete only for tokens that exist", () => {
    const existing = {
        id: USER_ID,
        email: "user@example.com",
        password_hash: "stored",
        tokens: [{ id: "token-1", name: "demo", token_hash: "h".repeat(64), expires_at: null }],
    };
    const plan = fixture({
        existing,
        items: [prepared({ tokens: { upsert: [], delete: ["demo", "missing"] } })],
    });

    assert.deepEqual(plan.tokenDeletes, ["token-1"]);
    assert.equal(plan.summary.tokens.deleted, 1);
});

test("plans a user delete only for users that exist", () => {
    const existing = { id: USER_ID, email: "user@example.com", password_hash: "stored" };
    const plan = fixture({ existing, deleteEmails: ["user@example.com", "gone@example.com"] });

    assert.deepEqual(plan.userDeletes, ["user@example.com"]);
    assert.equal(plan.summary.deleted, 1);
});

test("rejects a token name present in both upsert and delete", () => {
    assert.throws(
        () =>
            validateTokenSync(
                { upsert: [{ name: " demo ", expires_at: undefined }], delete: ["demo"] },
                "user@example.com",
            ),
        (err) => err instanceof SyncError && err.status === 422 && /both upsert and delete/.test(err.detail),
    );
});

test("validates the role fields and the inviter email", () => {
    const validated = validateUpsertItem({
        email: "new@example.com",
        display_name: "New User",
        is_admin: true,
        is_active: false,
        invitation_quota: -1,
        invited_by_email: "boss@example.com",
    });

    assert.equal(validated.isAdmin, true);
    assert.equal(validated.isActive, false);
    assert.equal(validated.invitationQuota, -1);
    assert.equal(validated.invitedByEmail, "boss@example.com");
});

test("rejects a self-invitation", () => {
    assert.throws(
        () =>
            validateUpsertItem({
                email: "user@example.com",
                display_name: "User",
                invited_by_email: "User@Example.com",
            }),
        (err) => err instanceof SyncError && err.status === 422 && /invited_by_email must differ/.test(err.detail),
    );
});

function lineagePlan({ items, userIdByEmail, ...maps }) {
    return planUserSync({
        items,
        userIdByEmail,
        deleteEmails: [],
        existingUsers: new Map(),
        existingTokens: new Map(),
        ...maps,
    });
}

test("plans an accepted invitation for a declared lineage", () => {
    const plan = lineagePlan({
        items: [prepared({ email: "new@example.com", invitedByEmail: "boss@example.com" })],
        userIdByEmail: new Map([["new@example.com", "user-new"]]),
        inviterIdByEmail: new Map([["boss@example.com", "user-boss"]]),
    });

    assert.deepEqual(plan.lineageCreates, [
        {
            acceptedUserId: "user-new",
            inviterUserId: "user-boss",
            email: "new@example.com",
            acceptedAt: null,
        },
    ]);
    assert.deepEqual(plan.summary.lineages, { created: 1, unchanged: 0 });
});

test("keeps a recorded lineage and counts it as unchanged", () => {
    const createdAt = new Date("2026-01-01T00:00:00Z");
    const plan = lineagePlan({
        items: [prepared({ email: "old@example.com", invitedByEmail: "boss@example.com" })],
        userIdByEmail: new Map([["old@example.com", "user-old"]]),
        existingUsers: new Map([
            [
                "old@example.com",
                {
                    id: "user-old",
                    password_hash: null,
                    is_admin: false,
                    is_active: true,
                    invitation_quota: 0,
                    created_at: createdAt,
                },
            ],
        ]),
        inviterIdByEmail: new Map([["boss@example.com", "user-boss"]]),
        existingAcceptedByUserId: new Map([["user-old", "user-boss"]]),
    });

    assert.deepEqual(plan.lineageCreates, []);
    assert.deepEqual(plan.summary.lineages, { created: 0, unchanged: 1 });
});

test("rejects a different inviter than the recorded one", () => {
    assert.throws(
        () =>
            lineagePlan({
                items: [prepared({ email: "old@example.com", invitedByEmail: "boss@example.com" })],
                userIdByEmail: new Map([["old@example.com", "user-old"]]),
                existingUsers: new Map([
                    [
                        "old@example.com",
                        {
                            id: "user-old",
                            password_hash: null,
                            is_admin: false,
                            is_active: true,
                            invitation_quota: 0,
                            created_at: new Date(),
                        },
                    ],
                ]),
                inviterIdByEmail: new Map([["boss@example.com", "user-boss"]]),
                existingAcceptedByUserId: new Map([["user-old", "user-other"]]),
            }),
        (err) => err instanceof SyncError && err.status === 409,
    );
});

test("rejects an unknown inviter", () => {
    assert.throws(
        () =>
            lineagePlan({
                items: [prepared({ email: "new@example.com", invitedByEmail: "missing@example.com" })],
                userIdByEmail: new Map([["new@example.com", "user-new"]]),
            }),
        (err) => err instanceof SyncError && err.status === 422 && /does not match a user/.test(err.detail),
    );
});

test("rejects a lineage cycle between two payload items", () => {
    assert.throws(
        () =>
            lineagePlan({
                items: [
                    prepared({ email: "a@example.com", invitedByEmail: "b@example.com" }),
                    prepared({ email: "b@example.com", invitedByEmail: "a@example.com" }),
                ],
                userIdByEmail: new Map([
                    ["a@example.com", "user-a"],
                    ["b@example.com", "user-b"],
                ]),
                inviterIdByEmail: new Map([
                    ["a@example.com", "user-a"],
                    ["b@example.com", "user-b"],
                ]),
            }),
        (err) => err instanceof SyncError && err.status === 422 && /cycle/.test(err.detail),
    );
});

test("rejects a lineage cycle through a recorded ancestor", () => {
    assert.throws(
        () =>
            lineagePlan({
                items: [prepared({ email: "a@example.com", invitedByEmail: "b@example.com" })],
                userIdByEmail: new Map([["a@example.com", "user-a"]]),
                inviterIdByEmail: new Map([["b@example.com", "user-b"]]),
                ancestorParentByUserId: new Map([["user-b", "user-a"]]),
            }),
        (err) => err instanceof SyncError && err.status === 422 && /cycle/.test(err.detail),
    );
});
