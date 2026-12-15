import dedent from "dedent";

import { getPublicOrigin } from "#lib/server/public-origin.js";

export const trailingSlash = "ignore";

export function GET({ url }) {
    return new Response(
        `${dedent`
            Contact: ${
                process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_SECURITY_CONTACT?.trim() ||
                "mailto:contact@stephane-klein.info"
            }
            Expires: ${new Date(new Date().setUTCFullYear(new Date().getUTCFullYear() + 1)).toISOString()}
            Preferred-Languages: en, fr
            Canonical: ${getPublicOrigin(url.origin)}/.well-known/security.txt
        `}\n`,
        {
            headers: { "Content-Type": "text/plain; charset=utf-8" },
        },
    );
}
