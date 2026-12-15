import dedent from "dedent";

import { getPublicOrigin } from "#lib/server/public-origin.js";

const REPOSITORY_URL = "https://github.com/stephane-klein/sklein-bibliography-corpus-indexer";

export const trailingSlash = "ignore";

function buildLlmsText(origin) {
    return `${dedent`
        # Sklein Bibliography Corpus Indexer

        > Sklein Bibliography Corpus Indexer builds and serves a private index of a bibliography corpus, with full-text and semantic search over it.

        The corpus documents are not public. Reading them requires an account or an MCP token from the instance administrator.
        There is nothing to crawl on this site. The public pages describe the project and its interfaces:

        ## Project

        - [Source code and README](${REPOSITORY_URL}): CLI, database schema, deployment and usage documentation.

        ## Public pages

        - [MCP server documentation](${origin}/mcp): tools, read-only SQL layer and client configuration.
        - [OPDS catalog](${origin}/opds): catalog feed for KOReader.
        - [API reference](${origin}/api/reference): HTTP API for the web application.
    `}\n`;
}

export function GET({ url }) {
    const origin = getPublicOrigin(url.origin);

    return new Response(buildLlmsText(origin), {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
}
