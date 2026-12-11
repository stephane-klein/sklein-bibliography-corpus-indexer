import assert from "node:assert/strict";
import test from "node:test";
import { parseConsentConfig, resolveConsents } from "../../src/lib/server/consent/config-parse.js";
import { LOCALES, parse, parsedFixture, validConfig } from "./fixtures.js";

const hasErrorAt = (result, path) => result.errors.some((error) => error.path === path);

test("parses a valid configuration and computes fingerprints", () => {
    const result = parse(validConfig());

    assert.equal(result.ok, true);
    assert.equal(result.config.consents.length, 3);
    assert.equal(result.config.revision, "2026-12-10T14:32:00.000Z");
    assert.equal(result.config.connectionGapHours, 2);
    assert.equal(result.config.activityThrottleMinutes, 5);
    assert.equal(result.config.bannerSnoozeMinutes, 30);
    assert.match(result.config.consents[0].contentFingerprint, /^[0-9a-f]{64}$/);
    assert.match(result.config.consentsFingerprint, /^[0-9a-f]{64}$/);
    assert.match(result.config.fingerprint, /^[0-9a-f]{64}$/);
    assert.equal(result.config.consents[0].availableAt, null);
});

test("uses the system defaults when the optional keys are absent", () => {
    const config = validConfig();
    delete config.connection_gap_hours;
    delete config.activity_throttle_minutes;
    delete config.banner_snooze_minutes;
    const result = parse(config);

    assert.equal(result.ok, true);
    assert.equal(result.config.connectionGapHours, 2);
    assert.equal(result.config.activityThrottleMinutes, 5);
    assert.equal(result.config.bannerSnoozeMinutes, 30);
});

test("rejects a system setting outside its bounds", () => {
    const result = parse({ ...validConfig(), connection_gap_hours: 0 });

    assert.equal(result.ok, false);
    assert.equal(hasErrorAt(result, "$.connection_gap_hours"), true);
});

test("revision is optional and accepts a datetime", () => {
    const withoutRevision = validConfig();
    delete withoutRevision.revision;
    assert.equal(parse(withoutRevision).config.revision, null);

    const dateOnly = parse({ ...validConfig(), revision: "2026-12-10" });
    assert.equal(dateOnly.ok, true);
    assert.equal(dateOnly.config.revision, "2026-12-10T00:00:00.000Z");

    const invalid = parse({ ...validConfig(), revision: "not a date" });
    assert.equal(invalid.ok, false);
    assert.equal(hasErrorAt(invalid, "$.revision"), true);
});

test("resolves texts in the requested locale and falls back to English", () => {
    const [visibility, , feedback] = resolveConsents(parsedFixture().consents, "fr");

    assert.equal(visibility.title, "Visibilité");
    assert.equal(visibility.options[0].label, "Précis");
    assert.equal(visibility.defaultLabel, "Rien");
    assert.equal(feedback.title, "Avis");

    const [english] = resolveConsents(parsedFixture().consents, "de");
    assert.equal(english.title, "Visibility");
});

test("a grace has exactly one trigger and requires required true", () => {
    const both = validConfig();
    both.consents[0].grace = { days: 7, connections: 5 };
    assert.equal(hasErrorAt(parse(both), "$.consents[0].grace"), true);

    const optional = validConfig();
    optional.consents[0].required = false;
    assert.equal(hasErrorAt(parse(optional), "$.consents[0].grace"), true);
});

test("a default is required with a grace and forbidden on an immediate required consent", () => {
    const missing = validConfig();
    delete missing.consents[0].default;
    assert.equal(hasErrorAt(parse(missing), "$.consents[0].default"), true);

    const immediate = validConfig();
    immediate.consents[0].grace = undefined;
    delete immediate.consents[0].grace;
    assert.equal(hasErrorAt(parse(immediate), "$.consents[0].default"), true);

    const immediateWithoutDefault = validConfig();
    delete immediateWithoutDefault.consents[0].grace;
    delete immediateWithoutDefault.consents[0].default;
    assert.equal(parse(immediateWithoutDefault).ok, true);
});

test("a default must be a valid option or a boolean value", () => {
    const invalidOption = validConfig();
    invalidOption.consents[0].default = "everything";
    assert.equal(hasErrorAt(parse(invalidOption), "$.consents[0].default"), true);

    const invalidBoolean = validConfig();
    invalidBoolean.consents[1].default = "maybe";
    assert.equal(hasErrorAt(parse(invalidBoolean), "$.consents[1].default"), true);
});

test("refusal_blocks is reserved for a required boolean", () => {
    const choice = validConfig();
    choice.consents[0].refusal_blocks = true;
    assert.equal(hasErrorAt(parse(choice), "$.consents[0].refusal_blocks"), true);

    const optional = validConfig();
    optional.consents[1].required = false;
    assert.equal(hasErrorAt(parse(optional), "$.consents[1].refusal_blocks"), true);
});

test("rejects duplicate ids, duplicate options and unknown keys", () => {
    const duplicate = validConfig();
    duplicate.consents[1].id = "access_visibility";
    assert.equal(hasErrorAt(parse(duplicate), "$.consents[1].id"), true);

    const duplicateOption = validConfig();
    duplicateOption.consents[0].options[1].id = "precise";
    assert.equal(hasErrorAt(parse(duplicateOption), "$.consents[0].options[1].id"), true);

    const unknown = validConfig();
    unknown.consents[0].requried = true;
    assert.equal(hasErrorAt(parse(unknown), "$.consents[0].requried"), true);
});

test("rejects a missing English text and an unknown locale", () => {
    const missing = validConfig();
    missing.consents[0].title = { fr: "Visibilité" };
    assert.equal(hasErrorAt(parse(missing), "$.consents[0].title.en"), true);

    const unknown = validConfig();
    unknown.consents[0].title = { en: "Visibility", de: "Sichtbarkeit" };
    assert.equal(hasErrorAt(parse(unknown), "$.consents[0].title.de"), true);
});

test("content changes move the content and global fingerprints, policy changes only the global one", () => {
    const base = parsedFixture();
    const text = validConfig();
    text.consents[1].title = { en: "Charter v2", fr: "Charte" };
    const textConfig = parse(text).config;

    assert.notEqual(textConfig.consents[1].contentFingerprint, base.consents[1].contentFingerprint);
    assert.notEqual(textConfig.fingerprint, base.fingerprint);
    assert.equal(textConfig.consentsFingerprint, base.consentsFingerprint);

    const policy = validConfig();
    policy.consents[0].grace = { days: 3 };
    const policyConfig = parse(policy).config;

    assert.equal(policyConfig.consents[0].contentFingerprint, base.consents[0].contentFingerprint);
    assert.equal(policyConfig.consentsFingerprint, base.consentsFingerprint);
    assert.notEqual(policyConfig.fingerprint, base.fingerprint);
});

test("a version bump changes the form token but not the content fingerprint", () => {
    const bumped = validConfig();
    bumped.consents[0].version = 2;
    const config = parse(bumped).config;

    assert.notEqual(config.consentsFingerprint, parsedFixture().consentsFingerprint);
    assert.equal(config.consents[0].contentFingerprint, parsedFixture().consents[0].contentFingerprint);
});

test("rejects invalid YAML and a non-mapping root", () => {
    const invalid = parseConsentConfig("revision: [", { locales: LOCALES });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.errors[0].path, "$");

    const scalar = parseConsentConfig("hello", { locales: LOCALES });
    assert.equal(scalar.ok, false);
});
