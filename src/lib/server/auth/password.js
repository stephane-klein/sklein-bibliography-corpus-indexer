import { hash, verify } from "@node-rs/argon2";

// Pre-computed argon2id hash of a random throwaway password. Used to equalize
// the response time for unknown or deactivated accounts, so an attacker cannot
// tell them apart from a wrong-password attempt via timing.
export const DUMMY_PASSWORD_HASH =
    "$argon2id$v=19$m=19456,t=2,p=1$sENEdrILccNy8aqBBjVPJw$kS58d2BzFhnRKMWzNCOEYGNWgHzj5eiUU6glyw58hdg";

export async function hashPassword(password) {
    return await hash(password, {
        memoryCost: 19456,
        timeCost: 2,
        outputLen: 32,
        parallelism: 1,
    });
}

export async function verifyPassword(hash, password) {
    return await verify(hash, password);
}

// Always fails, but performs the same Argon2 computation as a real password
// check. Call it when the account is unknown, has no password or is
// deactivated. It keeps the response time close to a wrong-password attempt,
// so timing cannot reveal whether an account exists or is active.
export async function equalizePasswordCheckTiming(password) {
    await verify(DUMMY_PASSWORD_HASH, password);
}
