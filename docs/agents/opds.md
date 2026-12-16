# OPDS catalog for KOReader

The application serves a dynamic OPDS 1.2 catalog of the books that have an
EPUB or PDF source file. The feed is built from PostgreSQL on each request. The
files are streamed from RustFS through the application. There is no static
export.

## URLs

- `GET /opds` — navigation feed. This is the URL to add in KOReader.
- `GET /opds/books?page=N` — acquisition feed, 50 books per page.
- `GET /opds/download/<file-id>` — EPUB or PDF download. A successful download
  increments the anonymous `opds` counter in `document_access_daily_stats`.

An entry describes one book. A book with both an EPUB and a PDF has two
acquisition links, and KOReader shows one button per format.

`/opds` also serves a public HTML documentation page. SvelteKit chooses the page
when the request accepts `text/html`, and the Atom feed otherwise. A browser
therefore shows the setup page, while KOReader receives the feed because it
sends `Accept: */*` or `application/atom+xml`. Both responses set
`Vary` to `Origin, Accept`; keep that header so a cache never serves the page to KOReader or
the feed to a browser. The page is the one to open when someone asks how to
configure the catalog.

## Authentication

KOReader only supports HTTP Basic for OPDS catalogs. It does not support OIDC
or a web login form.

- User name: the account email, exactly as stored in `users.email`.
- Password: the account password, or an API token.
- A valid API token is checked first. It avoids an Argon2 verification on every
  request and keeps the account password out of the reader settings.
- An OIDC-only account can set a local password from `/my/password`.

Create an API token for KOReader with:

```bash
pnpm create-api-token --email <email> --name KOReader
```

The endpoint returns `401` with `WWW-Authenticate: Basic realm="OPDS"`. Failed
attempts use the same throttle as the web sign-in, with `action = 'opds'` in
`login_attempts`.

HTTP Basic sends the password on every request. Serve the endpoint over HTTPS.
The Helm ingress already provides TLS.

## Consent

The consent gate runs in `consentHandle` after the web session and API token
authentication. It cannot see a Basic user, because OPDS authenticates inside
the route. `requireOpdsUser` therefore records the activity and checks the gate
itself after a successful Basic authentication.

A blocking consent returns `403` with a short text message. The OPDS client
cannot open the consent form, so the user must sign in on the web application
and answer at `/consent`. Pending consents do not block; the default value
applies.

## KOReader setup

1. Open the file browser.
2. Open the top menu, then `OPDS catalog`.
3. Add a catalog.
4. Set the URL to `https://<host>/opds`.
5. Set the user name to your account email and the password to your password
   or API token.
6. Open `Books`, choose a book, then choose `EPUB` or `PDF`.

## Scope

- Included: root book nodes with at least one row in
  `content_node_source_files`.
- Not included: standalone Markdown documents, because they have no EPUB or PDF
  file yet.
- Not included: covers, OPDS search and reading progress synchronization.

## Troubleshooting

- **401 Authentication required** — check the exact email, the password and
  HTTPS. An OIDC-only account needs a local password or an API token.
- **429 Too many authentication attempts** — wait for the login window, or
  inspect `login_attempts` with `action = 'opds'`.
- **503 Object storage is not configured** — check the five `S3_*` variables.
- **503 Object storage is unavailable** — check the RustFS pod and its Service.
- **Empty catalog** — run `sklein-bibliography-corpus-indexer import-books`,
  then check `SELECT * FROM content_node_source_files`.
- **HTML login page instead of the feed** — the ingress forward-auth intercepts
  `/opds`. Exclude this path and let the application handle Basic auth. Check
  that the proxy forwards the `Authorization` header.
- **Rate limiting uses the proxy IP** — set `ADDRESS_HEADER` so the application
  sees the client address.

## Tests

`test/opds.test.js` covers the Basic parser, the XML escaping and the feed
builders. A manual check:

```bash
curl -i -u alice@example.com:password123 http://localhost:5173/opds
curl -i -u alice@example.com:password123 http://localhost:5173/opds/books
curl -i -u alice@example.com:password123 -o book.epub http://localhost:5173/opds/download/1
```

For a terminal client test, mise installs Shelfline:

```bash
mise install
pitchfork start webapp
mise run shelfline
```

The task reads `.pitchfork-webapp-port`, writes `tmp/shelfline/config.json`
with the development seed account, and opens the TUI. The downloaded files go
to `tmp/shelfline/library`. The task is interactive: run it in a terminal.
Shelfline runs with a private Python 3.12 because the system Python is 3.14.

## Implementation notes

- `src/lib/server/opds.js` — XML builders and pagination helpers.
- `src/lib/server/opds-auth.js` — Basic authentication and throttling.
- `src/lib/server/basic-auth.js` — HTTP Basic credential parser.
- `src/lib/server/opds-books.js` — the books page query.
- `src/routes/(api)/opds/+page.server.js` and `+page.svelte`, with
  `page.en.svelte` and `page.fr.svelte` — the public HTML documentation page.
  It sets `Vary` to `Origin, Accept`, like the feed endpoint.
- `src/lib/server/source-files.js` — shared row lookup and RustFS streaming.
- `sqls/migrations/00026_opds_login_attempts.sql` — adds `opds` to the
  `login_attempts` action check.
