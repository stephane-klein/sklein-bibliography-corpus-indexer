import assert from "node:assert/strict";
import test from "node:test";

import {
    formatLoginCode,
    generateLoginCode,
    isLoginCodeEnabled,
    isValidLoginCodeFormat,
    normalizeLoginCode,
} from "../src/lib/server/auth/login-code.js";

test("login code is closed by default", () => {
    assert.equal(isLoginCodeEnabled({}), false);
});

test("login code opens only for the literal true", () => {
    assert.equal(isLoginCodeEnabled({ LOGIN_CODE_ENABLED: "true" }), true);
    assert.equal(isLoginCodeEnabled({ LOGIN_CODE_ENABLED: "false" }), false);
    assert.equal(isLoginCodeEnabled({ LOGIN_CODE_ENABLED: "1" }), false);
});

test("formatLoginCode keeps the leading zeros", () => {
    assert.equal(formatLoginCode(42), "000042");
    assert.equal(formatLoginCode(0), "000000");
});

test("generateLoginCode returns six digits", () => {
    assert.match(generateLoginCode(), /^[0-9]{6}$/);
});

test("isValidLoginCodeFormat accepts exactly six digits", () => {
    assert.equal(isValidLoginCodeFormat("000042"), true);
    assert.equal(isValidLoginCodeFormat("12345"), false);
    assert.equal(isValidLoginCodeFormat("1234567"), false);
    assert.equal(isValidLoginCodeFormat("12a456"), false);
    assert.equal(isValidLoginCodeFormat(""), false);
});

test("normalizeLoginCode removes spaces", () => {
    assert.equal(normalizeLoginCode(" 123 456 "), "123456");
});
