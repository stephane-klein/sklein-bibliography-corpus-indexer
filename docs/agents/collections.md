# User collections

A collection is a page a user writes to present several books and documents and
to scope a RAG search. The page lives at `/collections/<nanoid>/<slug>/`. The
`nanoid` is the stable reference; the `slug` is a readable segment that can
change.

The admin CLI imports and deletes collections. There is no browser editor yet.

## Tables

`collections` holds the owner, the slug, the nanoid, the title, `draft`,
`visibility`, `body_html` and `body_js`. The table is logged user data. `draft`
defaults to `true` and `visibility` defaults to `private` (`private`, `shared`
or `public`). `collection_shares` holds one row per user a shared collection is
shared with. The function `can_view_collection(_collection_id, _viewer_user_id)`
is the single access rule: the owner always sees the collection; other users
see it when it is not a draft and either `visibility = 'public'`, or
`visibility = 'shared'` with a matching row in `collection_shares`. Migration
`00053_collections_visibility.sql` replaced the `public` boolean with
`visibility` and created `collection_shares`; collections that were public keep
`visibility = 'public'`. `body_html` is limited to 262144 bytes and `body_js` to
65536 bytes by a `CHECK`. A declared trigger maintains `updated_at`.

`collection_items` holds one row per book or document the page presents. It
stores the content node `nanoid`, not its slug and not its internal id: a slug
follows the source path and changes on a rename, and the internal id belongs to
an unlogged table that is rebuilt on every import. `assign-nanoids` writes the
nanoid into the source, so a re-import keeps it. The table has no foreign key to
the corpus for that reason, like `content_node_source_files`.

## Page

`/collections/` lists the collections the viewer may see through
`can_view_collection`: own collections, shared collections and public published
collections, most recently updated first, with the owner, item count, creation
date and last update. It is paginated 18 per page by
`get_collections_page_data(_viewer_user_id, _page, _page_size)`. Each card shows
a `CollectionStateBadge`: amber `Brouillon` / `Draft` when `draft` is true,
green `Publique` / `Public` for `visibility = 'public'`, blue `Partagée` /
`Shared` for `visibility = 'shared'`, and gray `Privée` / `Private` otherwise.

The routes live under `src/routes/(private)/`, so the group guard in
`src/routes/(private)/+layout.server.js` sends an anonymous visitor to `/login`.
A logged-in user sees their own collections, the collections shared with them
and the public published collections. The site header shows the link only when
a user is signed in.

`src/routes/(private)/collections/[nanoid]/[slug]/` renders the page. The load
calls
`get_collection_page_data(_nanoid => $1::text, _viewer_user_id => $2::text)` and
gets one JSONB document: the collection, its owner display name, and its items
ordered by title. A collection that `can_view_collection` refuses resolves to
nothing; another user gets a `404`, and `/collections/<nanoid>/script.js`
refuses the same way. The page shows the body; the body can render the curated
timeline. The items remain the RAG scope and are not rendered as a separate
list.

The page header has three parts. A `← Collections` link returns to the index.
Under the title, a `Collection` badge, a visibility badge (`Brouillon`,
`Publique`, `Partagée` or `Privée`), the owner display name and a nanoid pill
share one row; the pill copies the nanoid to the clipboard and shows `copied`
for a moment. A visibility badge carries a `?` help bubble that explains the
public, shared, private and draft visibility rules. Each card of `/collections/`
carries the same help bubble next to its visibility badge. The owner of a
shared collection sees a `Partagée avec :` / `Shared with:` line listing each
shared user as `display_name (email)`. A draft page adds the line
`Visible uniquement par vous.` / `Only you can see this draft.` below the dates.
A second muted line gives the creation date and the last update.
`PageBody` exposes the `beforeTitle` and `meta` snippets for that header, and
document pages pass neither, so their render does not change.

Both dates are formatted on the server with `formatDay` from
`src/lib/shared/format-day.js`, in UTC. Formatting in the browser would render a
different day for some readers and cause a hydration mismatch.

A document that disappeared from the corpus keeps its nanoid and is shown as
unavailable. The list is ordered by title; `collection_items` has no `position`
column yet.

The URL slug is canonical. When the slug in the URL differs from the current
one, the load redirects to `/collections/<nanoid>/<slug>/`.

## Body contract and trust model

The body is a semantic HTML fragment: headings, paragraphs, lists, blockquotes,
links, tables, code, emphasis, `hr`, `sup` and `sub`. It contains no image, no
inline style, no iframe, no form and no script.

A body may carry its own CSS in a `<style>` block, because no utility library
covers every layout. Every block must be wrapped in `@scope (.page-body) { ... }`,
and the import refuses a block without that wrapper. `@scope` keeps the
selectors inside the article, so a stray `h2` or `header` cannot restyle the
site chrome. The block can still use any property, media query or custom
property.

The body comes from the admin CLI, so no sanitizer runs. The CSP is the guard:
`script-src 'self'` with nonces, `object-src 'none'`, `base-uri 'none'`,
`frame-ancestors 'none'` and `form-action 'self'`. `style-src` allows
`'unsafe-inline'` for Svelte itself, and `img-src` allows `https:` and `data:`
for the Markdown instance pages. The collection body adds no resource.

The day a browser editor or a non-admin writer appears, add a sanitizer. The
current trust model assumes the admin CLI is the only writer.

A page that needs buttons or filters gets an optional `script.js` next to
`body.html`. The column `body_js` stores it; `GET /collections/<nanoid>/script.js/`
serves it as JavaScript to an authenticated user. The page appends a `<script>`
element once the body is in the DOM, so the body itself stays free of inline
scripts and `script-src 'self'` allows the file. The script is admin-authored and
runs with the reader's session; the contract asks it to stay inside
`.page-body` and to make no network call.

`import-collections` warns when the body contains one of the forbidden
constructs. It also warns when a `/documents/<nanoid>/` link does not match a
corpus nanoid. A dead link does not stop the import.

## Utility library

A body carries class names, and nothing scopes them: a class outside the library
renders with no style unless the body defines it. The library lives in
`src/lib/shared/collection-body-classes.js`. A class outside it does not stop the
import. The import reads the class selectors of the scoped style block and
accepts them; it warns only for a class that is neither in the library nor in
that block.

The library is a small set of Tailwind-style utilities. No class names a
collection, an author, a channel or a theme. The body says what an element is
with plain utilities and picks colours from the palette.

The palette has twenty colours, under the Tailwind names: `slate`, `gray`,
`zinc`, `red`, `orange`, `amber`, `yellow`, `lime`, `green`, `emerald`, `teal`,
`cyan`, `sky`, `blue`, `indigo`, `violet`, `purple`, `fuchsia`, `pink`, `rose`.
Each colour gives six classes, with one tone per use: `text-<colour>-700`,
`bg-<colour>-50`, `bg-<colour>-100`, `bg-<colour>-600`, `border-<colour>-200`
and `border-<colour>-600`.

The other families cover spacing (`m`, `p`, `gap` and their variants, values
`0 1 2 3 4 5 6 8`), layout, typography, borders and links. The exact list is the
array in the module; the agent-facing summary lives in
`.agents/skills/collection-content/SKILL.md`.

UnoCSS never sees a body during the build, because the body lives in the
database. The allowed classes are therefore generated from the module into
`src/routes/(private)/collections/[nanoid]/collections-body.css`. The generated
utility rules are wrapped in `@scope (.page-body)`, so they stay on the
collection body and cannot override a global utility such as `sm:flex-row` in
the site header. Only the collections layout imports that file, so the rest of
the site does not ship it. `uno.config.ts` excludes the module, otherwise the
global `uno.css` would contain the same classes.

After a change to the module, run `pnpm generate:collections-css`. `pnpm check`
compares the generated file with the module and fails when it is stale.

## CLI import

The command reads a `collections/<slug>/` directory with a `config.yaml`, a
`body.html` and an optional `script.js`. The config holds `title`,
`owner_email`, an optional `slug`, an optional collection `nanoid`, an optional
`draft` boolean (`true` by default), an optional `visibility` string (`private`
by default, or `shared`, or `public`), an optional `shared_with` list of emails
and an optional `items` list. Write `draft: false` to publish; omitting the
field makes the collection a draft. `visibility: public` makes a published
collection visible to every user; `visibility: shared` makes it visible to the
users listed in `shared_with`. The sync resolves those emails to existing users
and replaces the share list on every import. An item is a content node slug or
a content node nanoid; the endpoint resolves it to the nanoid it
stores. A bare value that matches both is read as a nanoid, so the result does
not depend on the corpus. An unknown reference and two references to the same
node both fail with `422`.

The command sends one batch to `PUT /api/v1/admin/collections/sync`. It refuses
a `<style>` block that is not wrapped in `@scope (.page-body) { ... }`, before it
calls the API. The endpoint applies the same check, so another client cannot
skip it.

The endpoint upserts by owner email and slug, or by nanoid. It replaces the item
list with the payload set. The collection nanoid is immutable once created; a
config that carries the nanoid can rename the slug without creating a new
collection.

## CLI deletion

`delete-collection <nanoid>` deletes one page. The nanoid is global, so the
command needs no path and no owner email. It sends one delete target to
`PUT /api/v1/admin/collections/sync` and prints the number of deleted pages. The
`collection_items` rows cascade with the collection. The command never touches
the local `collections/` directory.

```sh
$ sklein-bibliography-corpus-indexer delete-collection 0obqvfa4xy --dry-run
$ sklein-bibliography-corpus-indexer delete-collection 0obqvfa4xy
```

The command exits with `1` when no collection matched the nanoid, so a typo does
not look like a success. The endpoint itself stays idempotent: a delete target
that matches nothing reports `deleted: 0`.

A delete target may also carry an owner email and a slug. The owner email is
required with a slug, because a slug is unique per owner. A nanoid target checks
the owner only when the target carries an email too.

## MCP

`semanticSearch` accepts `collection_nanoid`, `collection_slug` or
`collection_url`, at most one. A nanoid and a URL resolve any collection
`can_view_collection` allows the token owner: own collections, shared
collections and public published collections. A slug is resolved for the token
owner. The scope expands a book root to its chapters. An empty collection
returns an empty result with a `next_step`; an unknown reference is a validation
error.

`listCollections` lists the collections the token owner may see, with their
nanoid, slug, title, `draft`, `visibility`, owner display name, `is_owner`,
item count and URL. `readCollection` returns the collection with its `draft`
and `visibility` fields, its items and its body converted to text with
`html-to-text`, paginated with `offset` and `next_offset`.

## Stable document links

`assign-nanoids` writes the nanoid already stored in the database into the
source (`config.yaml` for a book root, Markdown frontmatter for a document or a
chapter). The body can then link `/documents/<nanoid>/` and survive a
re-import. The collection's own nanoid is a different value: it is returned by
the sync endpoint and stored in the collection config.

## Tests

- `test/collection-sync-plan.test.js` covers the pure sync decisions, including
  the utility library check.
- `test/collection-body-classes.test.js` covers the class reader, the style
  block reader and compares the application copy of the library with the CLI
  copy.
- `test/packaged-skills.test.js` compares the packaged skills with the agent
  skills; `print-collection-skill` and `print-page-skill` print them.
- `test/collection-items.test.js` covers the slug or nanoid resolution of the
  item references.
- `test/collection-url.test.js` covers the three reference forms.
- `packages/cli/test/import-collections.test.js` covers the config, the body
  limit, the link extraction, the body contract warnings and the class check.
- `packages/cli/test/delete-collection.test.js` covers the delete request, the
  dry-run flag, the invalid nanoid and the not-found error.

Run `pnpm check`, `pnpm test`, `pnpm build` and `pnpm migrate` twice.
