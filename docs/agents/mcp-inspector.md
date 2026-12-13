# Local MCP OAuth test with MCP Inspector

This guide checks the OAuth 2.1 flow of the MCP endpoint on a local instance.
It uses [MCP Inspector](https://modelcontextprotocol.io/docs/tools/inspector),
the reference MCP client, with the Streamable HTTP transport.

The test covers:

- the protected resource metadata and the authorization server metadata;
- dynamic client registration;
- the authorization code flow with PKCE S256;
- the consent page;
- the access token and the refresh token;
- one MCP tool call;
- the grant revocation.

It does not test ChatGPT itself. ChatGPT needs a public HTTPS URL and a Business
or Enterprise workspace.

## Prerequisites

- `mise install` installs the pinned MCP Inspector and the project tools.
- `pitchfork start webapp` starts PostgreSQL, runs the migrations, seeds the
  database and starts the dev server.
- `mise run migrate` applies the OAuth tables when the webapp was started before
  the migration file existed. The `mcp-oauth-test` task runs it for you.
- A local account. The seed creates `alice@example.com` with the password
  `password123`; you can use your own account instead.
- `jq` for the discovery check. It is already used by other mise tasks.

## One command

```bash
$ mise run mcp-oauth-test
```

The task does three things:

1. applies the local migration (`src/migrate.js`);
2. checks the discovery documents and the 401 challenge;
3. opens MCP Inspector against `http://localhost:5173/mcp/readonly/`.

Use `mise run mcp-inspector` when the schema is already up to date and you only
want the Inspector.

## Step by step

1. Read the URL printed by MCP Inspector and open it in your browser. The
   launcher prints a URL that carries a per-launch token; use that URL.
2. Select the ad-hoc server `http://localhost:5173/mcp/readonly/` and click
   **Connect**.
3. The server answers 401. The Inspector reads the `WWW-Authenticate` header,
   fetches the protected resource metadata and the authorization server
   metadata, and registers a client with dynamic client registration.
4. The browser opens the authorization page. Sign in with your local account.
5. Complete the legal consent screen if the account still has a blocking
   consent. The page then shows the OAuth consent screen.
6. Check the client name, the redirect host and the requested scope. The scope
   is `mcp:read`. Click **Allow**.
7. The Inspector receives the code, exchanges it for tokens and retries the
   connection. The **Tools** tab lists five tools.
8. Open `semanticSearch`, fill `query` and `purpose`, and call the tool. Use a
   query that exists in your local corpus, for example
   `le principe de Condorcet`.
9. Open the **Protocol** and **Network** tabs. The discovery requests, the
   registration, the authorization redirect and the token exchange are visible
   there.
10. Open `/my/connections/`. The Inspector client is listed with its scopes and
    dates. Click **Revoke access**.
11. Call `semanticSearch` again. The server answers 401. The Inspector may offer
    to reauthorize.
12. Open `/mcp/log/`. The successful call shows the OAuth client name and the
    grant in the detail footer.
13. Run `mise run mcp-inspector-reset` to remove the local Inspector state.

## What to check

- The PRM `resource` is `http://localhost:5173/mcp/readonly/`.
- The authorization server `issuer` is `http://localhost:5173`.
- The authorization response contains `iss` with exactly that value.
- The token response contains `access_token`, `token_type`, `expires_in`,
  `scope` and `refresh_token`.
- The MCP request carries `Authorization: Bearer <access token>`.
- The access log row has `oauth_client_name` and `oauth_grant_id`.
- The revocation makes the next MCP request fail.

The Inspector callback is `<the origin you opened the Inspector at>/oauth/callback`,
by default `http://127.0.0.1:6274/oauth/callback`. The local database accepts
HTTP redirect URIs on localhost.

## Troubleshooting

- **`mcp-inspector: not found`**: run `mise install`. The tool is pinned in
  `mise.toml`.
- **The webapp is not reachable**: run `pitchfork start webapp`, then
  `pitchfork logs webapp --tail`.
- **The registration returns 500**: the OAuth tables are missing. Run
  `mise run migrate`.
- **`invalid_client`**: the Inspector keeps a client that no longer exists.
  Run `mise run mcp-inspector-reset` and start again.
- **`invalid_grant`**: the code expired, the redirect URI changed, or a refresh
  token was reused. Reset the Inspector state and start again.
- **`Cross-site POST form submissions are forbidden`**: the public origin does
  not match the browser origin. Restart the webapp with the correct
  `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN`.
- **The browser does not open**: run
  `MCP_AUTO_OPEN_ENABLED=false mise run mcp-inspector`, then open the URL printed
  in the terminal.
- **Port 6274 is busy**: run `CLIENT_PORT=6275 mise run mcp-inspector`. The
  callback URI follows the new port, and the local database accepts it.
- **The consent page says the client is unknown**: reset the Inspector state and
  register again.

## State and security

The script keeps the Inspector state in `tmp/mcp-inspector`. `tmp/` is ignored by
Git. The OAuth tokens are kept in memory because the script sets
`MCP_INSPECTOR_SECRET_STORE=memory`; they are not written to
`~/.mcp-inspector/secrets.json`.

The Inspector web backend binds loopback and requires its per-launch token. Do
not set `DANGEROUSLY_OMIT_AUTH`, and do not expose the Inspector on the network.

The test creates one DCR client and one grant in the local database. The guide
asks you to revoke the grant. The client row stays, because the application keeps
DCR clients so a connector that still holds one can reconnect. The client cap is
1 000.

## Testing through a public tunnel

ChatGPT cannot reach `localhost`. To test the same flow through a tunnel:

1. Expose the dev server over HTTPS, for example with a Cloudflare tunnel.
2. Restart the webapp with the tunnel origin:

```bash
$ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN=https://<tunnel> pnpm dev
```

3. Run the discovery check and the Inspector against the same origin:

```bash
$ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN=https://<tunnel> mise run mcp-oauth-check
$ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN=https://<tunnel> mise run mcp-inspector
```

4. In ChatGPT, open **Plugins**, add a custom MCP server with
   `https://<tunnel>/mcp/readonly/` and choose OAuth.

Custom MCP servers in ChatGPT require a Business or Enterprise workspace.
