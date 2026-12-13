import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { getAppOrigin } from "#lib/server/app-origin.js";
import { logger } from "#lib/server/logger.js";
import { MCP_SCOPE } from "#lib/server/oauth/config.js";
import { buildWwwAuthenticate, mcpResource, sameResource } from "#lib/server/oauth/metadata.js";
import { createMcpReadonlyServer } from "#lib/server/mcp/mcp-readonly-tools.js";
import { sqlReadonly } from "#lib/server/mcp/mcp-readonly-db.js";
import { getPublicOrigin } from "#lib/server/public-origin.js";

const sessions = new Map();
const SESSION_IDLE_TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 200;

// The endpoint accepts both forms of its URL. Some MCP clients do not follow a
// 308 redirect on POST, and the OAuth resource identifier uses the trailing
// slash.
export const trailingSlash = "ignore";

function pruneSessions(now = Date.now()) {
    for (const [id, entry] of sessions) {
        if (now - entry.lastActive > SESSION_IDLE_TTL_MS) {
            sessions.delete(id);
            logger.info({ sessionId: id }, "MCP read-only session expired");
        }
    }
}

function authenticate(event) {
    const header = event.request.headers.get("Authorization");

    // MCP clients authenticate with an API token or an OAuth access token. A
    // browser session cookie must not be enough: the endpoint can run arbitrary
    // SQL and must not be exposed to a CSRF request from a logged-in browser.
    if (!header?.startsWith("Bearer ") || event.locals.authMethod !== "bearer") {
        return { error: "missing" };
    }

    if (!event.locals.user) {
        return { error: event.locals.authFailure === "expired" ? "expired" : "invalid" };
    }

    if (event.locals.authKind === "oauth") {
        if (!sameResource(event.locals.oauthResource, mcpResource(getAppOrigin()))) {
            return { error: "invalid" };
        }

        if (!event.locals.oauthScopes?.includes(MCP_SCOPE)) {
            return { error: "insufficient_scope" };
        }
    }

    return { user: event.locals.user };
}

function principalKey(event) {
    if (event.locals.authKind === "oauth") {
        return `oauth:${event.locals.oauthGrantId}`;
    }

    return `api:${event.locals.apiTokenId}`;
}

function updateSessionContext(context, event) {
    // The tool handlers close over this object. Refresh the token-specific
    // fields so a rotated OAuth access token is recorded in the access log.
    context.tokenId = event.locals.apiTokenId ?? null;
    context.oauthGrantId = event.locals.oauthGrantId ?? null;
    context.oauthClientId = event.locals.oauthClientId ?? null;
    context.oauthClientName = event.locals.oauthClientName ?? null;
    context.oauthAccessTokenId = event.locals.oauthAccessTokenId ?? null;
    context.oauthScopes = event.locals.oauthScopes ?? null;
    context.oauthResource = event.locals.oauthResource ?? null;
}

function jsonRpcError(status, message, headers = {}) {
    return new Response(
        JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32000, message },
            id: null,
        }),
        { status, headers: { "Content-Type": "application/json", ...headers } },
    );
}

function authenticationErrorResponse(error) {
    const issuer = getAppOrigin();

    if (error === "insufficient_scope") {
        return jsonRpcError(403, "Insufficient scope", {
            "WWW-Authenticate": buildWwwAuthenticate(issuer, { error: "insufficient_scope" }),
        });
    }

    const message = error === "expired" ? "API token expired" : "Unauthorized";

    return jsonRpcError(401, message, {
        "WWW-Authenticate": buildWwwAuthenticate(issuer, {
            error: error === "missing" ? null : "invalid_token",
        }),
    });
}

async function createSession(context) {
    const server = await createMcpReadonlyServer({ context });
    const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (id) => {
            context.sessionId = id;
            sessions.set(id, {
                server,
                transport,
                principalKey: context.principalKey,
                userId: context.userId,
                context,
                lastActive: Date.now(),
            });
            logger.info({ sessionId: id }, "MCP read-only session initialized");
        },
    });

    transport.onclose = () => {
        if (transport.sessionId) {
            sessions.delete(transport.sessionId);
            logger.info({ sessionId: transport.sessionId }, "MCP read-only session closed");
        }
    };

    await server.connect(transport);

    return { server, transport };
}

function clientAddress(event) {
    try {
        return event.getClientAddress();
    } catch {
        return null;
    }
}

async function handleMcp(event) {
    if (!sqlReadonly) {
        return jsonRpcError(503, "MCP read-only access disabled");
    }

    const { request } = event;
    const authentication = authenticate(event);

    if (authentication.error) {
        return authenticationErrorResponse(authentication.error);
    }

    const user = authentication.user;
    const sessionId = request.headers.get("mcp-session-id");

    if (sessionId) {
        const entry = sessions.get(sessionId);

        if (
            !entry ||
            entry.principalKey !== principalKey(event) ||
            entry.userId !== user.id ||
            Date.now() - entry.lastActive > SESSION_IDLE_TTL_MS
        ) {
            if (entry) sessions.delete(sessionId);

            return jsonRpcError(404, "Session not found");
        }

        entry.lastActive = Date.now();
        updateSessionContext(entry.context, event);

        return entry.transport.handleRequest(request);
    }

    pruneSessions();

    if (sessions.size >= MAX_SESSIONS) {
        return jsonRpcError(503, "Too many sessions");
    }

    let transport;

    try {
        const context = {
            principalKey: principalKey(event),
            tokenId: event.locals.apiTokenId ?? null,
            oauthGrantId: event.locals.oauthGrantId ?? null,
            oauthClientId: event.locals.oauthClientId ?? null,
            oauthClientName: event.locals.oauthClientName ?? null,
            oauthAccessTokenId: event.locals.oauthAccessTokenId ?? null,
            oauthScopes: event.locals.oauthScopes ?? null,
            oauthResource: event.locals.oauthResource ?? null,
            userId: user.id,
            ip: clientAddress(event),
            sessionId: null,
            origin: getPublicOrigin(event.url.origin),
        };
        ({ transport } = await createSession(context));
    } catch (err) {
        logger.error({ err }, "Failed to create an MCP read-only session");
        return jsonRpcError(503, "MCP read-only access unavailable");
    }

    return transport.handleRequest(request);
}

export async function POST(event) {
    return handleMcp(event);
}

export async function GET(event) {
    return handleMcp(event);
}

export async function DELETE(event) {
    return handleMcp(event);
}
