---
status: accepted
date: 2026-12-11
decision-makers: Stéphane Klein
ai-assistants: DeepSeek V4.1 Flash (OpenCode Go)
---

# ADR 009 — OAuth 2.1 authorization for the MCP endpoint

## Context and Problem Statement

The MCP read-only endpoint authenticated only with an opaque API token stored in
`api_tokens`. The user creates the token on `/my/tokens/` and pastes it into the
client configuration.

ChatGPT, Claude.ai and other MCP hosts now connect with OAuth 2.1. They discover
a protected resource metadata document, register a client, open an authorization
page, and receive an access token. Without OAuth, a ChatGPT user cannot add the
corpus as a custom MCP server.

The application already has a login system (password, login code, magic link,
Authelia OIDC), a session cookie, a consent collection and an audit log for MCP
calls. Authelia is an OpenID Connect provider, but its documentation does not
describe dynamic client registration, Client ID Metadata Documents or the
`resource` parameter of RFC 8707. A direct delegation would need a static client,
a manual redirect URI and a separate audience check.

## Decision Drivers

- ChatGPT and Claude.ai must connect without a copied token.
- The deployment stays self-hosted: no new SaaS identity provider.
- A revocation must take effect immediately.
- The authorization server reuses the existing session, login methods and legal
  consent.
- The implementation stays small enough to read and test.
- API tokens must keep working for OpenCode, Claude Code and other clients.

## Considered Options

- **A. Delegate to Authelia** — configure Authelia as the authorization server.
- **B. A small authorization server in the application** — co-locate the
  authorization server and the resource server, with DCR, PKCE and opaque tokens.
- **C. A full OIDC provider library or hosted identity provider** — mount
  `oidc-provider`, Auth0, Stytch or another provider.

## Decision Outcome

Chosen option: **B. A small authorization server in the application**, because
Authelia does not cover the MCP discovery and registration contract, and a full
OIDC provider is larger than the one MCP resource needs.

### The issuer is the public origin

The authorization server and the resource server share one origin. The issuer is
`getAppOrigin()`, with no trailing slash and no path. The protected resource
metadata announces that issuer in `authorization_servers`. Every authorization
response, success or error, carries `iss` with exactly that value. The metadata
sets `authorization_response_iss_parameter_supported: true`.

### Use Dynamic Client Registration first

The authorization server advertises `registration_endpoint` and does not
advertise `client_id_metadata_document_supported`. ChatGPT registers one client
per connector. DCR avoids an outgoing HTTP fetch of a client metadata document,
which removes an SSRF surface. CIMD can be added later if a client requires it
or if the project wants to follow the specification preference.

### Opaque tokens, not JWTs

Access and refresh tokens are random opaque values. Only their SHA-256 hash is
stored. An access token lives one hour; a refresh token lives 30 days and rotates
on every use. The resource server validates the token in the database, so a
revocation and a grant revocation apply immediately. This also avoids a signing
key, a JWKS endpoint and a key rotation procedure.

### PKCE and audience are mandatory

Every client uses the authorization-code flow with PKCE S256, including a
confidential client that also sends a secret. The authorization request must
carry a valid `code_challenge`. The `resource` parameter, when present, must
identify `<origin>/mcp/readonly/`; when absent, the server uses that resource.
The token stores the resource, and the MCP route rejects a token minted for
another audience.

### One grant per user, client and resource

`oauth_grants` records the user consent. A partial unique index keeps one active
grant for a `(user_id, client_id, resource)` triple. A revoked grant stays for
the audit trail, and a new authorization creates a new row. The
`/my/connections/` page lists the active grants and revokes one. Every token
that refers to a revoked grant stops working immediately.

### API tokens remain

OAuth is an additional authentication path, not a replacement. API tokens keep
the same validation and the same access log. The MCP route accepts both, and it
still refuses a browser session cookie.

### Replace the built-in CSRF check with an explicit hook

SvelteKit rejects a form POST without an `Origin` header. ChatGPT calls
`/oauth/token` server to server, without that header, so the built-in check would
return 403 in production. The application disables the built-in check in
`vite.config.js` and runs `csrfHandle` in `src/hooks.server.js`. The hook
reproduces the check for every form POST and exempts only the cookie-less OAuth
protocol endpoints and the Bearer-only MCP endpoint. This is a security-sensitive
choice; `test/csrf.test.js` covers the branches.

### Strengths and weaknesses of the chosen option

**Interoperability**

- Good, because ChatGPT and Claude.ai use standard discovery and DCR.
- Bad, because the project now owns a security-sensitive protocol subset.

**Self-hosted operation**

- Good, because no new service, no new secret and no new network dependency are
  needed.
- Bad, because the authorization server runs in the same process as the web
  application, so a deployment mistake affects both.

**Revocation**

- Good, because opaque tokens make a revocation immediate.
- Bad, because every MCP request costs one indexed database lookup and a
  throttled `last_used_at` update.

**Reuse of the existing account system**

- Good, because the OAuth consent page uses the existing session, login methods
  and legal consent.
- Bad, because the login return path had to be added to six entry points.

## Pros and Cons of the Other Options

### A. Delegate to Authelia

**Strengths**

- One identity provider for the whole deployment.
- Authelia already handles MFA and its own consent page.

**Weaknesses**

- Its documentation does not describe DCR or CIMD.
- It does not document RFC 8707 resource indicators, so audience binding would
  need a separate check.
- A custom connector would need a statically registered client and a manual
  redirect URI.
- The application would still need the OAuth metadata and PRM endpoints.

### C. A full OIDC provider library or hosted identity provider

**Strengths**

- A mature library covers more protocol cases and security reviews.
- A hosted provider moves the operational burden outside.

**Weaknesses**

- `oidc-provider` brings its own application, session model and storage, which
  conflicts with the project's SvelteKit and raw-SQL structure.
- A hosted provider adds a SaaS dependency for a feature that fits in the
  application.
- Both are larger than the one MCP resource requires.

## More Information

- [MCP authorization specification 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)
- [OpenAI — Authentication for plugins](https://developers.openai.com/plugins/build/auth)
- [RFC 9728 — OAuth 2.0 Protected Resource Metadata](https://www.rfc-editor.org/rfc/rfc9728)
- [RFC 8414 — OAuth 2.0 Authorization Server Metadata](https://www.rfc-editor.org/rfc/rfc8414)
- [RFC 7591 — OAuth 2.0 Dynamic Client Registration](https://www.rfc-editor.org/rfc/rfc7591)
- [RFC 8707 — Resource Indicators for OAuth 2.0](https://www.rfc-editor.org/rfc/rfc8707)
- [RFC 9207 — Authorization Server Issuer Identification](https://www.rfc-editor.org/rfc/rfc9207)
- [`docs/agents/mcp.md`](../agents/mcp.md)
