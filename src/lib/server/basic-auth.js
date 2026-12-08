const MAX_HEADER_LENGTH = 4096;
const MAX_EMAIL_LENGTH = 320;
const MAX_PASSWORD_LENGTH = 1024;

// HTTP Basic carries "user:password" in base64. KOReader's OPDS client uses
// the account email as the user name. The password may contain colons, so split
// on the first one only.
export function parseBasicAuthorization(header) {
    if (typeof header !== "string" || header.length > MAX_HEADER_LENGTH || !header.startsWith("Basic ")) {
        return null;
    }

    let decoded;

    try {
        decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    } catch {
        return null;
    }

    const separator = decoded.indexOf(":");

    if (separator <= 0) {
        return null;
    }

    const email = decoded.slice(0, separator).trim();
    const password = decoded.slice(separator + 1);

    if (!email || !password || email.length > MAX_EMAIL_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
        return null;
    }

    return { email, password };
}
