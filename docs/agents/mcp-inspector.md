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

## The proxy URL

When Pitchfork runs the webapp, the task uses the workspace proxy URL:

```text
https://webapp.<worktree>.<project>.sklein-devbox-dev.devbox.sklein.xyz
```

For this checkout, that is:

```text
https://webapp.workspace1.sklein-bibliography-corpus-rag-manager.sklein-devbox-dev.devbox.sklein.xyz
```

The proxy serves HTTPS with a local CA. The browser must trust
`~/.local/state/pitchfork/proxy/ca.pem`. Run `pitchfork proxy doctor` to check
the DNS, the certificate and the trust store. If Pitchfork is not running, the
task falls back to `http://localhost:5173`.

The proxy URL is private: it resolves on the NetBird mesh and is not reachable
from the public internet. It is enough for MCP Inspector and for a browser on
the devbox network. ChatGPT needs a public tunnel or a public ingress, as
described below.

If you use Authelia, add
`https://webapp.<worktree>.<project>.sklein-devbox-dev.devbox.sklein.xyz/login/oidc/callback`
to the OIDC client's allowed redirect URIs. The password sign-in is not
affected.

## One command

```bash
$ mise run mcp-oauth-test
```

The task does three things:

1. applies the local migration (`src/migrate.js`);
2. checks the discovery documents and the 401 challenge;
3. starts the `mcp-inspector` daemon and prints the stable Inspector URL and the
   steps.

Use `mise run mcp-inspector` when the schema is already up to date and you only
want the Inspector daemon and its instructions.

## Stable Inspector URL

`mise run mcp-inspector` starts the daemon if needed, waits for its token and
prints the full URL with the steps. The task returns; the daemon stays in the
background under Pitchfork.

The underlying command is `pitchfork start mcp-inspector`. The startup log shows
the same URL:

```bash
$ pitchfork logs mcp-inspector -n 20
```

Open the `Inspector URL:` line as it is:

```text
https://mcp-inspector.<worktree>.<project>.sklein-devbox-dev.devbox.sklein.xyz/?MCP_INSPECTOR_API_TOKEN=...
```

For this checkout, the host is
`mcp-inspector.workspace1.sklein-bibliography-corpus-rag-manager.sklein-devbox-dev.devbox.sklein.xyz`.

The token is also stored in `tmp/mcp-inspector/api-token` (mode 600). It stays
the same across daemon restarts until you run `mise run mcp-inspector-reset`.

The OAuth callback is on the Inspector proxy origin:

```text
https://mcp-inspector.<worktree>.<project>.sklein-devbox-dev.devbox.sklein.xyz/oauth/callback
```

The local database accepts it because the redirect URI uses HTTPS.

The foreground alternative is `mise run mcp-inspector-local`. It runs the
Inspector on `127.0.0.1:6274` and is useful for a public tunnel or a local-only
test without Pitchfork. Do not run it and the daemon at the same time: both use
port 6274.

Stop the daemon with `pitchfork stop mcp-inspector`. Both proxy URLs are private
to NetBird; ChatGPT still needs a public tunnel.

## Step by step

1. Run `mise run mcp-inspector` and open the `Inspector URL:` line it prints.
   Keep the token part. The foreground alternative is
   `mise run mcp-inspector-local`.
2. Select the ad-hoc server shown by the task and click **Connect**.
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
10. Open `/mcp/connections/`. The Inspector client is listed with its scopes and
    dates. Click **Revoke access**.
11. Call `semanticSearch` again. The server answers 401. The Inspector may offer
    to reauthorize.
12. Open `/mcp/log/`. The successful call shows the OAuth client name and the
    grant in the detail footer.
13. Run `mise run mcp-inspector-reset` to remove the local Inspector state.

## What to check

- The PRM `resource` is `<origin>/mcp/readonly/`.
- The authorization server `issuer` is `<origin>`.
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
- **The proxy URL does not answer**: run `pitchfork proxy doctor`. Check that
  the browser trusts `~/.local/state/pitchfork/proxy/ca.pem`.
- **A certificate warning appears**: import the Pitchfork CA into the browser,
  or run `pitchfork proxy trust` where the browser runs.
- **The registration returns 500**: the OAuth tables are missing. Run
  `mise run migrate`.
- **The Inspector proxy URL returns 502**: the daemon is not running. Start it
  with `pitchfork start mcp-inspector` and read its URL in the logs.
- **The Inspector proxy URL returns 403**: the proxy host is not in
  `ALLOWED_ORIGINS`. Check the `mcp-inspector` daemon in `pitchfork.toml`.
- **The Inspector URL has no token**: read `tmp/mcp-inspector/api-token` and add
  `?MCP_INSPECTOR_API_TOKEN=<token>`.
- **Port 6274 is busy**: stop the foreground Inspector with `Ctrl-C`, or run
  `pitchfork stop mcp-inspector`. Do not run both at the same time.
- **`invalid_client`**: the Inspector keeps a client that no longer exists.
  Run `mise run mcp-inspector-reset` and start again.
- **`invalid_grant`**: the code expired, the redirect URI changed, or a refresh
  token was reused. Reset the Inspector state and start again.
- **`Cross-site POST form submissions are forbidden`**: the public origin does
  not match the browser origin. Restart the webapp with the correct
  `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN`.
- **The browser does not open**: run
  `MCP_AUTO_OPEN_ENABLED=false mise run mcp-inspector-local`, then open the URL
  printed in the terminal.
- **Port 6274 is busy**: run `CLIENT_PORT=6275 mise run mcp-inspector-local`. The
  callback URI follows the new port, and the local database accepts it.
- **The consent page says the client is unknown**: reset the Inspector state and
  register again.

## State and security

The foreground task and the daemon keep the Inspector state in
`tmp/mcp-inspector`. `tmp/` is ignored by Git. The OAuth tokens are kept in
memory because both set `MCP_INSPECTOR_SECRET_STORE=memory`; they are not
written to `~/.mcp-inspector/secrets.json`.

The daemon pins a per-install API token in `tmp/mcp-inspector/api-token` (mode
600). The token is stable across restarts. `mise run mcp-inspector-reset` stops
the daemon and removes the token and the OAuth state; the next start generates a
new token.

The Inspector web backend binds loopback. The daemon is reachable only through
the private Pitchfork proxy. Do not set `DANGEROUSLY_OMIT_AUTH`, and do not
expose the Inspector on the public internet.

The test creates one DCR client and one grant in the local database. The guide
asks you to revoke the grant. The client row stays, because the application keeps
DCR clients so a connector that still holds one can reconnect. The client cap is
1 000.

## Testing through a public tunnel

ChatGPT cannot reach `localhost`, and the Pitchfork proxy URL is private to the
NetBird mesh. To test ChatGPT, expose a separate dev server over a public
tunnel:

1. Stop the Inspector daemon and the Pitchfork webapp; the database and the
   other services stay up:

```bash
$ pitchfork stop mcp-inspector
$ pitchfork stop webapp
```

2. Expose `http://localhost:5173` over HTTPS, for example with a Cloudflare
   tunnel.
3. Start the dev server with the tunnel origin:

```bash
$ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN=https://<tunnel> pnpm dev
```

4. Run the discovery check and the Inspector against the same origin:

```bash
$ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN=https://<tunnel> mise run mcp-oauth-check
$ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN=https://<tunnel> mise run mcp-inspector-local
```

5. In ChatGPT, open **Plugins**, add a custom MCP server with
   `https://<tunnel>/mcp/readonly/` and choose OAuth.

After the test, stop the tunnel and run `pitchfork start mcp-inspector` to bring
the webapp and the Inspector daemon back.

Custom MCP servers in ChatGPT require a Business or Enterprise workspace.
