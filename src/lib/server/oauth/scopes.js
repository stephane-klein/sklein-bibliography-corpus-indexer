import { MAX_SCOPE_CHARS, MCP_SCOPE, SUPPORTED_SCOPES } from "./config.js";

// Parses a space-separated OAuth scope value. The MCP resource always needs
// mcp:read, so it is added when the client omits it. Unknown scopes are
// rejected rather than silently dropped.
export function parseScopes(raw) {
    if (raw === null || raw === undefined || String(raw).trim() === "") {
        return { scopes: [MCP_SCOPE] };
    }

    const value = String(raw).trim();

    if (value.length > MAX_SCOPE_CHARS) {
        return { error: "invalid_scope" };
    }

    const scopes = [...new Set(value.split(/\s+/u))];
    const unknownScopes = scopes.filter((scope) => !SUPPORTED_SCOPES.includes(scope));

    if (unknownScopes.length > 0) {
        return { error: "invalid_scope" };
    }

    return { scopes: scopes.includes(MCP_SCOPE) ? scopes : [MCP_SCOPE, ...scopes] };
}

export function scopeString(scopes) {
    return scopes.join(" ");
}
