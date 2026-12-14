import { metadataOptionsResponse, metadataResponse } from "#lib/server/oauth/http.js";
import { buildAuthorizationServerMetadata, oauthIssuer } from "#lib/server/oauth/metadata.js";

export const trailingSlash = "ignore";

// ChatGPT also looks for the MCP-scoped authorization server metadata at
// /.well-known/oauth-authorization-server/<resource path>. Serve the same
// issuer document at the MCP resource path segments.
const ALIAS_PATHS = new Set(["mcp", "mcp/readonly"]);

export function GET({ params }) {
    const path = typeof params.path === "string" ? params.path.replace(/\/+$/u, "") : "";

    if (!ALIAS_PATHS.has(path)) {
        return new Response("Not Found", { status: 404 });
    }

    return metadataResponse(buildAuthorizationServerMetadata(oauthIssuer()));
}

export function OPTIONS() {
    return metadataOptionsResponse();
}
