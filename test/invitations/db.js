import assert from "node:assert/strict";
import test from "node:test";

import { generateId } from "../../src/lib/server/auth/index.js";

const hasDatabase = Boolean(process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL);
const { sql } = hasDatabase ? await import("../../src/lib/server/pg.js") : { sql: null };

class Rollback extends Error {}

async function withRollback(callback) {
    if (!hasDatabase) return;

    try {
        await sql.begin(async (tx) => {
            await callback(tx);
            throw new Rollback();
        });
    } catch (error) {
        if (!(error instanceof Rollback)) throw error;
    }
}

async function createUser(
    tx,
    { id = generateId(), email = `${id}@example.com`, displayName = "Test User", quota = 0, isAdmin = false },
) {
    await tx`
        INSERT INTO users (id, email, display_name, invitation_quota, is_admin)
        VALUES (${id}, ${email}, ${displayName}, ${quota}, ${isAdmin})
    `;
    return id;
}

async function createInvitation(
    tx,
    inviterId,
    {
        firstname = "Jane",
        lastname = "Doe",
        email = null,
        locale = null,
        granted = 0,
        emailRequested = false,
        moderation = false,
        moderatorMessage = null,
    } = {},
) {
    const [row] = await tx.unsafe(
        `SELECT create_invitation(
            _inviter_user_id => $1::text,
            _firstname => $2::text,
            _lastname => $3::text,
            _email => $4::text,
            _phone => $5::text,
            _locale => $6::text,
            _granted_invitation_quota => $7::int,
            _email_requested => $8::boolean,
            _moderation_enabled => $9::boolean,
            _moderator_message => $10::text
        ) AS data`,
        [inviterId, firstname, lastname, email, null, locale, granted, emailRequested, moderation, moderatorMessage],
    );
    return row.data;
}

async function acceptInvitation(
    tx,
    token,
    { email, displayName = "Invited User", userId = generateId(), locale = "en" } = {},
) {
    const [row] = await tx.unsafe(
        `SELECT accept_invitation(
            _token => $1::text,
            _user_id => $2::text,
            _email => $3::text,
            _display_name => $4::text,
            _password_hash => $5::text,
            _locale => $6::text
        ) AS data`,
        [token, userId, email, displayName, null, locale],
    );
    return { data: row.data, userId };
}

test.after(async () => {
    await sql?.end({ timeout: 5 });
});

test(
    "the quota counts pending and accepted invitations, not expired or revoked ones",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            const inviterId = await createUser(tx, { quota: 1 });

            const first = await createInvitation(tx, inviterId);
            assert.equal(first.ok, true);

            const second = await createInvitation(tx, inviterId);
            assert.equal(second.reason, "quota_exhausted");

            await tx`UPDATE invitations SET revoked_at = now() WHERE id = ${first.invitation.id}::bigint`;

            const third = await createInvitation(tx, inviterId);
            assert.equal(third.ok, true);

            await tx`UPDATE invitations SET expires_at = now() - interval '1 day' WHERE id = ${third.invitation.id}::bigint`;

            const fourth = await createInvitation(tx, inviterId);
            assert.equal(fourth.ok, true);

            const acceptedUserId = await createUser(tx, {});
            await tx`
            UPDATE invitations
            SET accepted_at = now(),
                accepted_user_id = ${acceptedUserId}
            WHERE id = ${fourth.invitation.id}::bigint
        `;

            const fifth = await createInvitation(tx, inviterId);
            assert.equal(fifth.reason, "quota_exhausted");
        });
    },
);

test("a limited inviter cannot grant more than its own quota", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: 2 });

        assert.equal((await createInvitation(tx, inviterId, { granted: 3 })).reason, "grant_exceeds_quota");
        assert.equal((await createInvitation(tx, inviterId, { granted: -1 })).reason, "grant_exceeds_quota");
        assert.equal((await createInvitation(tx, inviterId, { granted: 2 })).ok, true);
        assert.equal((await createInvitation(tx, inviterId, { granted: 0, firstname: "  " })).reason, "name_required");
    });
});

test("an unlimited inviter can grant unlimited", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: -1 });
        const result = await createInvitation(tx, inviterId, { granted: -1 });

        assert.equal(result.ok, true);
    });
});

test("accepting an invitation creates the account with the granted quota once", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: 5 });
        const inviteeEmail = `${generateId()}@example.com`;
        const otherEmail = `${generateId()}@example.com`;
        const invitation = await createInvitation(tx, inviterId, { email: inviteeEmail, granted: 2 });

        const mismatch = await acceptInvitation(tx, invitation.invitation.token, { email: otherEmail });
        assert.equal(mismatch.data.reason, "email_mismatch");

        const accepted = await acceptInvitation(tx, invitation.invitation.token, { email: inviteeEmail });
        assert.equal(accepted.data.ok, true);

        const [user] = await tx`
            SELECT email, invitation_quota, consent_welcome_completed_at
            FROM users
            WHERE id = ${accepted.userId}
        `;
        assert.equal(user.email, inviteeEmail);
        assert.equal(user.invitation_quota, 2);
        assert.equal(user.consent_welcome_completed_at, null);

        const again = await acceptInvitation(tx, invitation.invitation.token, { email: inviteeEmail });
        assert.equal(again.data.reason, "accepted");
    });
});

test("the preselected invitation language becomes the account language", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: 5 });
        const invitation = await createInvitation(tx, inviterId, { email: "lang@example.com", locale: "fr" });

        const accepted = await acceptInvitation(tx, invitation.invitation.token, {
            email: "lang@example.com",
            locale: "fr",
        });
        assert.equal(accepted.data.ok, true);
        assert.equal(accepted.data.user.locale, "fr");

        const [user] = await tx`SELECT locale FROM users WHERE id = ${accepted.userId}`;
        assert.equal(user.locale, "fr");
    });
});

test("the accepted account uses the language chosen on the page", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: 5 });
        const invitation = await createInvitation(tx, inviterId, {
            email: "lang-choice@example.com",
            locale: "fr",
        });

        const accepted = await acceptInvitation(tx, invitation.invitation.token, {
            email: "lang-choice@example.com",
            locale: "en",
        });
        assert.equal(accepted.data.ok, true);
        assert.equal(accepted.data.user.locale, "en");

        const [user] = await tx`SELECT locale FROM users WHERE id = ${accepted.userId}`;
        assert.equal(user.locale, "en");
    });
});

test("a moderated invitation waits for approval and then can be accepted", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: 1 });
        const moderatorId = await createUser(tx, { displayName: "Moderator" });
        const invitation = await createInvitation(tx, inviterId, {
            email: "moderated@example.com",
            moderation: true,
        });

        assert.equal(invitation.ok, true);
        assert.equal(invitation.invitation.approved, false);

        const [page] = await tx.unsafe(`SELECT get_invitations_page_data(_user_id => $1::text) AS data`, [inviterId]);
        assert.equal(page.data.invitations[0].status, "awaiting_moderation");
        assert.equal(page.data.me.used, 1);

        const waiting = await acceptInvitation(tx, invitation.invitation.token, {
            email: "moderated@example.com",
        });
        assert.equal(waiting.data.reason, "awaiting_moderation");

        const blocked = await createInvitation(tx, inviterId, { moderation: true });
        assert.equal(blocked.reason, "quota_exhausted");

        const [approved] = await tx.unsafe(
            `SELECT approve_invitation(_invitation_id => $1::bigint, _moderator_user_id => $2::text) AS data`,
            [invitation.invitation.id, moderatorId],
        );
        assert.equal(approved.data.ok, true);
        assert.equal(approved.data.inviter.email.length > 0, true);
        assert.equal(approved.data.invitation.expires_at.length > 0, true);

        const [approvedPage] = await tx.unsafe(`SELECT get_invitations_page_data(_user_id => $1::text) AS data`, [
            inviterId,
        ]);
        assert.equal(approvedPage.data.invitations[0].moderator_display_name, "Moderator");

        const [adminPage] = await tx.unsafe(
            `SELECT get_admin_invitations_page_data(_limit => $1::int, _offset => $2::int) AS data`,
            [100, 0],
        );
        const entry = adminPage.data.history.find((item) => item.id === invitation.invitation.id);
        assert.equal(entry.decision, "approved");
        assert.equal(entry.moderator_display_name, "Moderator");

        const accepted = await acceptInvitation(tx, invitation.invitation.token, {
            email: "moderated@example.com",
        });
        assert.equal(accepted.data.ok, true);
        assert.equal(accepted.data.user.locale, "en");
    });
});

test("an invitation created by an administrator is approved at once", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: 1, isAdmin: true, displayName: "Admin User" });
        const invitation = await createInvitation(tx, inviterId, {
            email: "direct@example.com",
            moderation: true,
            moderatorMessage: "Please check this person.",
        });

        assert.equal(invitation.ok, true);
        assert.equal(invitation.invitation.approved, true);

        const [row] = await tx`
            SELECT approved_at, moderation_expires_at, moderator_message
            FROM invitations
            WHERE id = ${invitation.invitation.id}::bigint
        `;
        assert.notEqual(row.approved_at, null);
        assert.equal(row.moderation_expires_at, null);
        assert.equal(row.moderator_message, null);

        const [page] = await tx.unsafe(`SELECT get_invitations_page_data(_user_id => $1::text) AS data`, [inviterId]);
        assert.equal(page.data.invitations[0].status, "pending");

        const [adminPage] = await tx.unsafe(
            `SELECT get_admin_invitations_page_data(_limit => $1::int, _offset => $2::int) AS data`,
            [100, 0],
        );
        assert.equal(
            adminPage.data.invitations.some((item) => item.id === invitation.invitation.id),
            false,
        );

        const accepted = await acceptInvitation(tx, invitation.invitation.token, {
            email: "direct@example.com",
        });
        assert.equal(accepted.data.ok, true);
    });
});

test("rejecting a waiting invitation frees its quota slot", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: 1 });
        const moderatorId = await createUser(tx, { displayName: "Rejecter" });
        const invitation = await createInvitation(tx, inviterId, { moderation: true });

        const [rejected] = await tx.unsafe(
            `SELECT reject_invitation(_invitation_id => $1::bigint, _note => $2::text, _moderator_user_id => $3::text) AS data`,
            [invitation.invitation.id, "Not now", moderatorId],
        );
        assert.equal(rejected.data.ok, true);

        const [page] = await tx.unsafe(`SELECT get_invitations_page_data(_user_id => $1::text) AS data`, [inviterId]);
        assert.equal(page.data.invitations[0].status, "rejected");
        assert.equal(page.data.invitations[0].moderation_note, "Not now");
        assert.equal(page.data.invitations[0].moderator_display_name, "Rejecter");
        assert.equal(page.data.me.used, 0);

        const next = await createInvitation(tx, inviterId, { moderation: true });
        assert.equal(next.ok, true);

        const refused = await acceptInvitation(tx, invitation.invitation.token, { email: "rejected@example.com" });
        assert.equal(refused.data.reason, "rejected");
    });
});

test("a waiting invitation expires before approval", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: 1 });
        const invitation = await createInvitation(tx, inviterId, { moderation: true });

        await tx`
            UPDATE invitations
            SET moderation_expires_at = now() - interval '1 day'
            WHERE id = ${invitation.invitation.id}::bigint
        `;

        const [page] = await tx.unsafe(`SELECT get_invitations_page_data(_user_id => $1::text) AS data`, [inviterId]);
        assert.equal(page.data.invitations[0].status, "expired");
        assert.equal(page.data.me.used, 0);

        const [approved] = await tx.unsafe(`SELECT approve_invitation(_invitation_id => $1::bigint) AS data`, [
            invitation.invitation.id,
        ]);
        assert.equal(approved.data.reason, "expired");

        const next = await createInvitation(tx, inviterId, { moderation: true });
        assert.equal(next.ok, true);
    });
});

test("the inviter message is stored for the moderator only", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: 5 });
        const invitation = await createInvitation(tx, inviterId, {
            email: "message@example.com",
            moderation: true,
            moderatorMessage: "Please check this person.",
        });

        const [adminRow] = await tx.unsafe(
            `SELECT get_admin_invitations_page_data(_limit => $1::int, _offset => $2::int) AS data`,
            [100, 0],
        );
        const queued = adminRow.data.invitations.find((item) => item.id === invitation.invitation.id);
        assert.equal(queued.moderator_message, "Please check this person.");

        const [inviterRow] = await tx.unsafe(`SELECT get_invitations_page_data(_user_id => $1::text) AS data`, [
            inviterId,
        ]);
        const own = inviterRow.data.invitations.find((item) => item.id === invitation.invitation.id);
        assert.equal("moderator_message" in own, false);

        const [acceptRow] = await tx.unsafe(`SELECT get_invitation_accept_page_data(_token => $1::text) AS data`, [
            invitation.invitation.token,
        ]);
        assert.equal("moderator_message" in acceptRow.data, false);
    });
});

test("the page data returns every invitation email send date", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: 5 });
        const invitation = await createInvitation(tx, inviterId, { email: "send@example.com" });

        await tx`
            INSERT INTO invitation_email_sends (invitation_id, recipient, sent_at)
            VALUES (${invitation.invitation.id}::bigint, 'send@example.com', now() - interval '1 day')
        `;
        await tx`
            INSERT INTO invitation_email_sends (invitation_id, recipient)
            VALUES (${invitation.invitation.id}::bigint, 'send@example.com')
        `;

        const [row] = await tx.unsafe(`SELECT get_invitations_page_data(_user_id => $1::text) AS data`, [inviterId]);
        const data = row.data;

        assert.equal(data.invitations[0].email_sends.length, 2);
        assert.ok(data.invitations[0].email_sends[0] > data.invitations[0].email_sends[1]);
    });
});

test("expired and revoked invitations cannot be accepted", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: 5 });

        const expired = await createInvitation(tx, inviterId);
        await tx`UPDATE invitations SET expires_at = now() - interval '1 day' WHERE id = ${expired.invitation.id}::bigint`;
        assert.equal(
            (await acceptInvitation(tx, expired.invitation.token, { email: "expired@example.com" })).data.reason,
            "expired",
        );

        const revoked = await createInvitation(tx, inviterId);
        await tx`UPDATE invitations SET revoked_at = now() WHERE id = ${revoked.invitation.id}::bigint`;
        assert.equal(
            (await acceptInvitation(tx, revoked.invitation.token, { email: "revoked@example.com" })).data.reason,
            "revoked",
        );
    });
});

test("an existing account blocks the invitation acceptance", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: 5 });
        await createUser(tx, { email: "taken@example.com" });
        const invitation = await createInvitation(tx, inviterId, { email: "taken@example.com" });

        const result = await acceptInvitation(tx, invitation.invitation.token, { email: "taken@example.com" });
        assert.equal(result.data.reason, "email_taken");
    });
});

test("a new invitation is valid for 15 days by default", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const inviterId = await createUser(tx, { quota: 5 });
        const invitation = await createInvitation(tx, inviterId);

        const [row] = await tx`
            SELECT extract(epoch FROM (expires_at - created_at))::int AS seconds
            FROM invitations
            WHERE id = ${invitation.invitation.id}::bigint
        `;
        assert.equal(row.seconds, 15 * 24 * 60 * 60);
    });
});

test(
    "the private tree contains the parent and the current branch, never a sibling",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            const parentId = await createUser(tx, { displayName: "Parent User", quota: -1 });
            const aId = await createUser(tx, { displayName: "A User", quota: 5 });
            const bId = await createUser(tx, { displayName: "B User", quota: 0 });
            const cId = await createUser(tx, { displayName: "C User", quota: 0 });

            await tx`
            INSERT INTO invitations (inviter_user_id, firstname, lastname, accepted_at, accepted_user_id, approved_at)
            VALUES (${parentId}, 'A', 'User', now(), ${aId}, now())
        `;
            await tx`
            INSERT INTO invitations (inviter_user_id, firstname, lastname, accepted_at, accepted_user_id, approved_at)
            VALUES (${parentId}, 'B', 'User', now(), ${bId}, now())
        `;
            await tx`
            INSERT INTO invitations (inviter_user_id, firstname, lastname, accepted_at, accepted_user_id, approved_at)
            VALUES (${aId}, 'C', 'User', now(), ${cId}, now())
        `;
            await tx`
            INSERT INTO invitations (inviter_user_id, firstname, lastname, locale, approved_at)
            VALUES (${aId}, 'D', 'User', 'fr', now())
        `;

            const [row] = await tx.unsafe(`SELECT get_invitations_page_data(_user_id => $1::text) AS data`, [aId]);
            const data = row.data;

            assert.equal(data.parent.id, parentId);
            assert.equal(data.me.id, aId);
            assert.equal(data.me.used, 2);

            const meNode = data.tree_nodes.find((node) => node.kind === "me");
            assert.equal(meNode.quota, 5);
            assert.equal(meNode.used, 2);
            assert.equal(meNode.remaining, 3);
            assert.equal(meNode.unlimited, false);

            const parentNode = data.tree_nodes.find((node) => node.kind === "parent");
            assert.equal(parentNode.used, 2);
            assert.equal(parentNode.remaining, null);
            assert.equal(parentNode.unlimited, true);

            const acceptedInvitation = data.invitations.find((invitation) => invitation.firstname === "C");
            assert.deepEqual(acceptedInvitation.accepted_user, {
                locale: null,
                quota: 0,
                used: 0,
                remaining: 0,
                unlimited: false,
            });

            const pendingInvitation = data.invitations.find((invitation) => invitation.firstname === "D");
            assert.equal(pendingInvitation.accepted_user, null);

            const labels = data.tree_nodes.map((node) => node.label);
            assert.deepEqual(labels, ["Parent User", "A User", "C User", "D User"]);
            assert.deepEqual(
                data.tree_nodes.map((node) => node.kind),
                ["parent", "me", "user", "invitation"],
            );
            assert.equal(data.tree_nodes.at(-1).status, "pending");
            assert.equal(labels.includes("B User"), false);
            assert.equal(data.invitations.find((invitation) => invitation.firstname === "D").locale, "fr");
        });
    },
);

test(
    "the private tree shows an imported accepted invitation and counts it in the quota",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            const inviterId = await createUser(tx, { displayName: "Alice Admin", quota: 2 });
            const inviteeId = await createUser(tx, { displayName: "Jean Dupond", quota: 0 });

            await tx`
                INSERT INTO invitations (
                    inviter_user_id,
                    accepted_user_id,
                    email,
                    accepted_at,
                    approved_at
                )
                VALUES (${inviterId}, ${inviteeId}, 'jean@example.com', now(), NULL)
            `;

            const [row] = await tx.unsafe(`SELECT get_invitations_page_data(_user_id => $1::text) AS data`, [
                inviterId,
            ]);
            const data = row.data;

            assert.equal(data.me.used, 1);
            assert.equal(data.me.remaining, 1);

            const imported = data.invitations.find((invitation) => invitation.accepted_display_name === "Jean Dupond");
            assert.ok(imported);
            assert.equal(imported.firstname, null);
            assert.equal(imported.lastname, null);
            assert.equal(imported.status, "accepted");

            const importedNode = data.tree_nodes.find((node) => node.node_key === `user:${inviteeId}`);
            assert.equal(importedNode.label, "Jean Dupond");
        });
    },
);

test("the private tree stops at a cycle in stored invitations", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`SET LOCAL statement_timeout = '5s'`;

        const aId = await createUser(tx, { displayName: "A User", quota: 5 });
        const bId = await createUser(tx, { displayName: "B User", quota: 5 });

        await tx`
            INSERT INTO invitations (inviter_user_id, accepted_user_id, firstname, lastname, accepted_at, approved_at)
            VALUES (${aId}, ${bId}, 'B', 'User', now(), now())
        `;
        await tx`
            INSERT INTO invitations (inviter_user_id, accepted_user_id, firstname, lastname, accepted_at, approved_at)
            VALUES (${bId}, ${aId}, 'A', 'User', now(), now())
        `;

        const [row] = await tx.unsafe(`SELECT get_invitations_page_data(_user_id => $1::text) AS data`, [aId]);

        assert.equal(row.data.tree_nodes.length, 3);
        assert.equal(
            row.data.tree_nodes.some((node) => node.kind === "user" && node.label === "A User"),
            false,
        );
    });
});

test("get_admin_users_page_data returns quotas and active invitation counts", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const adminId = await createUser(tx, {
            email: "admin-users-page-admin@example.com",
            displayName: "Page Admin",
            quota: -1,
            isAdmin: true,
        });
        const inviterId = await createUser(tx, {
            email: "admin-users-page-inviter@example.com",
            displayName: "Page Inviter",
            quota: 2,
        });
        const otherId = await createUser(tx, {
            email: "admin-users-page-other@example.com",
            displayName: "Page Other",
            quota: 0,
        });

        await createInvitation(tx, inviterId, { firstname: "Active", lastname: "One" });
        const expired = await createInvitation(tx, inviterId, { firstname: "Expired", lastname: "One" });
        await tx`UPDATE invitations SET expires_at = now() - interval '1 day' WHERE id = ${expired.invitation.id}::bigint`;

        const [row] = await tx.unsafe(
            `SELECT get_admin_users_page_data(_search => $1::text, _limit => $2::int, _offset => $3::int) AS data`,
            ["admin-users-page", 10, 0],
        );

        assert.equal(row.data.total, 3);
        assert.equal(row.data.users.length, 3);

        const admin = row.data.users.find((user) => user.id === adminId);
        assert.equal(admin.invitation_quota, -1);
        assert.equal(admin.is_admin, true);
        assert.equal(admin.active_invitation_count, 0);

        const inviter = row.data.users.find((user) => user.id === inviterId);
        assert.equal(inviter.invitation_quota, 2);
        assert.equal(inviter.active_invitation_count, 1);

        const [searchRow] = await tx.unsafe(
            `SELECT get_admin_users_page_data(_search => $1::text, _limit => $2::int, _offset => $3::int) AS data`,
            ["Page Other", 10, 0],
        );

        assert.equal(searchRow.data.total, 1);
        assert.equal(searchRow.data.users[0].id, otherId);
        assert.equal(searchRow.data.users[0].invitation_quota, 0);

        const [pageRow] = await tx.unsafe(
            `SELECT get_admin_users_page_data(_search => $1::text, _limit => $2::int, _offset => $3::int) AS data`,
            ["admin-users-page", 2, 0],
        );

        assert.equal(pageRow.data.total, 3);
        assert.equal(pageRow.data.users.length, 2);
    });
});
