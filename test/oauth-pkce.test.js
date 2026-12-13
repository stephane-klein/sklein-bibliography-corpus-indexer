import assert from "node:assert/strict";
import test from "node:test";

import {
    codeChallengeForVerifier,
    isValidCodeChallenge,
    isValidCodeVerifier,
    verifyCodeChallenge,
} from "../src/lib/server/oauth/pkce.js";

// RFC 7636 Appendix B.
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

test("computes the RFC 7636 S256 challenge", () => {
    assert.equal(codeChallengeForVerifier(VERIFIER), CHALLENGE);
});

test("verifies a matching verifier", () => {
    assert.equal(verifyCodeChallenge(VERIFIER, CHALLENGE), true);
});

test("rejects a mismatched verifier", () => {
    assert.equal(verifyCodeChallenge(`${VERIFIER}x`, CHALLENGE), false);
});

test("validates verifier and challenge formats", () => {
    assert.equal(isValidCodeVerifier(VERIFIER), true);
    assert.equal(isValidCodeVerifier("short"), false);
    assert.equal(isValidCodeChallenge(CHALLENGE), true);
    assert.equal(isValidCodeChallenge("short"), false);
});
