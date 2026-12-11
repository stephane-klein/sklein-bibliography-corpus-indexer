import assert from "node:assert/strict";
import test from "node:test";
import { mergeConsentAvailability, planConsentSubmission, safeReturnTo } from "../../src/lib/server/consent/plan.js";

const fingerprint = (character) => character.repeat(64);

function visibility(overrides = {}) {
    return {
        id: "access_visibility",
        version: 1,
        kind: "single_choice",
        required: true,
        refusalBlocks: false,
        contentFingerprint: fingerprint("a"),
        options: [{ id: "precise" }, { id: "none" }],
        state: "pending",
        source: "default",
        value: "none",
        ...overrides,
    };
}

function charter(overrides = {}) {
    return {
        id: "charter",
        version: 1,
        kind: "boolean",
        required: true,
        refusalBlocks: true,
        contentFingerprint: fingerprint("b"),
        options: [],
        state: "pending",
        source: "default",
        value: "refused",
        ...overrides,
    };
}

test("skips a missing pending answer and accepts a submitted one", () => {
    const pending = visibility();
    const missing = planConsentSubmission({ consents: [pending], answers: {}, configRevision: "rev" });
    assert.deepEqual(missing.errors, []);
    assert.equal(missing.inserts.length, 0);

    const submitted = planConsentSubmission({
        consents: [pending],
        answers: { access_visibility: "precise" },
        configRevision: "rev",
    });
    assert.equal(submitted.errors.length, 0);
    assert.equal(submitted.inserts.length, 1);
    assert.equal(submitted.inserts[0].optionId, "precise");
    assert.equal(submitted.inserts[0].accepted, null);
    assert.equal(submitted.inserts[0].statementFingerprint, fingerprint("a"));
    assert.equal(submitted.inserts[0].configRevision, "rev");
});

test("reports a missing mandatory answer", () => {
    const plan = planConsentSubmission({
        consents: [visibility({ state: "mandatory", source: "none", value: null })],
        answers: {},
        configRevision: "rev",
    });

    assert.deepEqual(plan.errors, [{ consentId: "access_visibility", reason: "required_missing" }]);
});

test("requires a missing pending answer in welcome mode", () => {
    const plan = planConsentSubmission({
        consents: [visibility()],
        answers: {},
        configRevision: "rev",
        requireAllRequired: true,
    });

    assert.deepEqual(plan.errors, [{ consentId: "access_visibility", reason: "required_missing" }]);
});

test("accepts a submitted pending answer in welcome mode", () => {
    const plan = planConsentSubmission({
        consents: [visibility()],
        answers: { access_visibility: "precise" },
        configRevision: "rev",
        requireAllRequired: true,
    });

    assert.deepEqual(plan.errors, []);
    assert.equal(plan.inserts.length, 1);
});

test("does not require an already answered consent in welcome mode", () => {
    const answered = visibility({ state: "answered", source: "answer", value: "none" });
    const plan = planConsentSubmission({
        consents: [answered],
        answers: {},
        configRevision: "rev",
        requireAllRequired: true,
    });

    assert.deepEqual(plan.errors, []);
});

test("still skips a missing optional answer in welcome mode", () => {
    const optional = visibility({ required: false, state: "optional" });
    const plan = planConsentSubmission({
        consents: [optional],
        answers: {},
        configRevision: "rev",
        requireAllRequired: true,
    });

    assert.deepEqual(plan.errors, []);
    assert.equal(plan.inserts.length, 0);
});

test("skips an unchanged answer and inserts a changed one", () => {
    const answered = visibility({ state: "answered", source: "answer", value: "none" });
    const unchanged = planConsentSubmission({
        consents: [answered],
        answers: { access_visibility: "none" },
        configRevision: "rev",
    });
    assert.equal(unchanged.inserts.length, 0);

    const changed = planConsentSubmission({
        consents: [answered],
        answers: { access_visibility: "precise" },
        configRevision: "rev",
    });
    assert.equal(changed.inserts.length, 1);
});

test("a blocking refusal is reported even when the row is unchanged", () => {
    const refused = charter({ state: "answered", source: "answer", value: "refused" });
    const plan = planConsentSubmission({
        consents: [refused],
        answers: { charter: "refused" },
        configRevision: "rev",
    });

    assert.equal(plan.blockingRefusal, true);
    assert.equal(plan.inserts.length, 0);
});

test("the default refusal is not an explicit refusal", () => {
    const pending = charter({ state: "pending", source: "default", value: "refused" });
    const plan = planConsentSubmission({ consents: [pending], answers: {}, configRevision: "rev" });

    assert.equal(plan.blockingRefusal, false);
    assert.deepEqual(plan.errors, []);
});

test("rejects an invalid option and an invalid boolean value", () => {
    const option = planConsentSubmission({
        consents: [visibility()],
        answers: { access_visibility: "everything" },
        configRevision: "rev",
    });
    assert.deepEqual(option.errors, [{ consentId: "access_visibility", reason: "invalid_option" }]);

    const boolean = planConsentSubmission({
        consents: [charter()],
        answers: { charter: "maybe" },
        configRevision: "rev",
    });
    assert.deepEqual(boolean.errors, [{ consentId: "charter", reason: "invalid_answer" }]);
});

test("an optional consent may stay unanswered", () => {
    const optional = visibility({ required: false, state: "optional" });
    const plan = planConsentSubmission({ consents: [optional], answers: {}, configRevision: "rev" });

    assert.deepEqual(plan.errors, []);
    assert.equal(plan.inserts.length, 0);
});

test("merges availableAt by id and version", () => {
    const now = "2026-12-10T12:00:00.000Z";
    const newConfig = {
        consents: [
            { id: "same", version: 1, availableAt: null },
            { id: "bumped", version: 2, availableAt: null },
            { id: "fresh", version: 1, availableAt: null },
            { id: "edited", version: 1, availableAt: null },
        ],
    };
    const current = {
        consents: [
            { id: "same", version: 1, availableAt: "2026-12-01T00:00:00.000Z" },
            { id: "bumped", version: 1, availableAt: "2026-12-01T00:00:00.000Z" },
            { id: "edited", version: 1, availableAt: "2026-12-02T00:00:00.000Z" },
        ],
    };

    const merged = mergeConsentAvailability(newConfig, current, now);

    assert.equal(merged.consents[0].availableAt, "2026-12-01T00:00:00.000Z");
    assert.equal(merged.consents[1].availableAt, now);
    assert.equal(merged.consents[2].availableAt, now);
    assert.equal(merged.consents[3].availableAt, "2026-12-02T00:00:00.000Z");
    assert.equal(newConfig.consents[0].availableAt, null);
});

test("starts every consent at the sync time when no current configuration exists", () => {
    const now = "2026-12-10T12:00:00.000Z";
    const merged = mergeConsentAvailability({ consents: [{ id: "a", version: 1 }] }, null, now);

    assert.equal(merged.consents[0].availableAt, now);
});

test("accepts a same-origin return path and rejects another origin", () => {
    const origin = "https://app.example";

    assert.equal(safeReturnTo("/contacts?page=2", origin), "/contacts?page=2");
    assert.equal(safeReturnTo("//evil.example/path", origin), "/");
    assert.equal(safeReturnTo("https://evil.example/path", origin), "/");
    assert.equal(safeReturnTo(null, origin), "/");
    assert.equal(safeReturnTo("", origin), "/");
});
