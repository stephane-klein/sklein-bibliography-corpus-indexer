import { createHash, timingSafeEqual } from "node:crypto";

const CODE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43,128}$/u;
const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/u;

export function isValidCodeChallenge(value) {
    return typeof value === "string" && CODE_CHALLENGE_PATTERN.test(value);
}

export function isValidCodeVerifier(value) {
    return typeof value === "string" && CODE_VERIFIER_PATTERN.test(value);
}

export function codeChallengeForVerifier(verifier) {
    return createHash("sha256").update(verifier).digest("base64url");
}

export function verifyCodeChallenge(verifier, challenge) {
    if (!isValidCodeVerifier(verifier) || !isValidCodeChallenge(challenge)) {
        return false;
    }

    const expected = Buffer.from(codeChallengeForVerifier(verifier));
    const actual = Buffer.from(challenge);

    return expected.length === actual.length && timingSafeEqual(expected, actual);
}
