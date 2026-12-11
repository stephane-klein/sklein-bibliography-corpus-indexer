import assert from "node:assert/strict";
import test from "node:test";

import {
    INVITATION_QUOTA_UNLIMITED,
    canChangeInvitationQuota,
    isInvitationsEnabled,
    isInvitationsModerationEnabled,
    parseInvitationQuota,
    planGrantedQuota,
    planQuotaValue,
} from "../src/lib/server/invitations.js";
import { invitationQuotaMode } from "../src/routes/(private)/admin/users/_components/quota-mode.js";
import { buildInvitationTree } from "../src/routes/(private)/invitations/_components/invitation-tree.js";

test("invitations are closed by default", () => {
    assert.equal(isInvitationsEnabled({}), false);
});

test("invitations open only for the literal true", () => {
    assert.equal(isInvitationsEnabled({ INVITATIONS_ENABLED: "true" }), true);
    assert.equal(isInvitationsEnabled({ INVITATIONS_ENABLED: "false" }), false);
    assert.equal(isInvitationsEnabled({ INVITATIONS_ENABLED: "1" }), false);
});

test("moderation is closed by default", () => {
    assert.equal(isInvitationsModerationEnabled({}), false);
    assert.equal(isInvitationsModerationEnabled({ INVITATIONS_MODERATION_ENABLED: "true" }), true);
});

test("parseInvitationQuota reads the CLI values", () => {
    assert.deepEqual(parseInvitationQuota(undefined), { ok: true, value: 0 });
    assert.deepEqual(parseInvitationQuota("unlimited"), { ok: true, value: INVITATION_QUOTA_UNLIMITED });
    assert.deepEqual(parseInvitationQuota("0"), { ok: true, value: 0 });
    assert.deepEqual(parseInvitationQuota("5"), { ok: true, value: 5 });
    assert.equal(parseInvitationQuota("-1").ok, false);
    assert.equal(parseInvitationQuota("1.5").ok, false);
    assert.equal(parseInvitationQuota("many").ok, false);
});

test("planGrantedQuota applies the inviter quota cap", () => {
    assert.deepEqual(planGrantedQuota({ mode: "none", inviterQuota: 5 }), { ok: true, value: 0 });
    assert.deepEqual(planGrantedQuota({ mode: "limited", count: "3", inviterQuota: 5 }), {
        ok: true,
        value: 3,
    });
    assert.equal(planGrantedQuota({ mode: "limited", count: "6", inviterQuota: 5 }).reason, "grant_exceeds_quota");
    assert.equal(planGrantedQuota({ mode: "unlimited", inviterQuota: 5 }).reason, "grant_exceeds_quota");
    assert.deepEqual(planGrantedQuota({ mode: "unlimited", inviterQuota: -1 }), {
        ok: true,
        value: INVITATION_QUOTA_UNLIMITED,
    });
    assert.equal(planGrantedQuota({ mode: "limited", count: "", inviterQuota: 5 }).reason, "quota_count_required");
    assert.equal(planGrantedQuota({ mode: "limited", count: "0", inviterQuota: 5 }).reason, "invalid_quota");
    assert.equal(planGrantedQuota({ mode: "other", inviterQuota: 5 }).reason, "invalid_quota");
});

test("planQuotaValue parses the admin quota form", () => {
    assert.deepEqual(planQuotaValue({ mode: "none", count: "" }), { ok: true, value: 0 });
    assert.deepEqual(planQuotaValue({ mode: "unlimited", count: "" }), {
        ok: true,
        value: INVITATION_QUOTA_UNLIMITED,
    });
    assert.deepEqual(planQuotaValue({ mode: "limited", count: "5" }), { ok: true, value: 5 });
    assert.equal(planQuotaValue({ mode: "limited", count: "" }).reason, "quota_count_required");
    assert.equal(planQuotaValue({ mode: "limited", count: "0" }).reason, "invalid_quota");
    assert.equal(planQuotaValue({ mode: "limited", count: "1.5" }).reason, "invalid_quota");
    assert.equal(planQuotaValue({ mode: "other", count: "" }).reason, "invalid_quota");
});

test("canChangeInvitationQuota refuses a self change", () => {
    assert.equal(canChangeInvitationQuota({ actorId: "user-a", targetId: "user-b" }), true);
    assert.equal(canChangeInvitationQuota({ actorId: "user-a", targetId: "user-a" }), false);
    assert.equal(canChangeInvitationQuota({ actorId: null, targetId: "user-b" }), false);
});

test("invitationQuotaMode maps a stored quota to the editor choice", () => {
    assert.equal(invitationQuotaMode(-1), "unlimited");
    assert.equal(invitationQuotaMode(0), "none");
    assert.equal(invitationQuotaMode(5), "limited");
});

test("buildInvitationTree nests the flat nodes and keeps the order", () => {
    const nodes = [
        { node_key: "user:parent", parent_key: null, kind: "parent", label: "Parent" },
        { node_key: "user:me", parent_key: "user:parent", kind: "me", label: "Me" },
        { node_key: "user:a", parent_key: "user:me", kind: "user", label: "A" },
        { node_key: "invitation:1", parent_key: "user:me", kind: "invitation", label: "B" },
        { node_key: "user:c", parent_key: "user:a", kind: "user", label: "C" },
    ];

    const tree = buildInvitationTree(nodes);

    assert.equal(tree.length, 1);
    assert.equal(tree[0].label, "Parent");
    assert.deepEqual(
        tree[0].children.map((node) => node.label),
        ["Me"],
    );
    assert.deepEqual(
        tree[0].children[0].children.map((node) => node.label),
        ["A", "B"],
    );
    assert.deepEqual(
        tree[0].children[0].children[0].children.map((node) => node.label),
        ["C"],
    );
});
