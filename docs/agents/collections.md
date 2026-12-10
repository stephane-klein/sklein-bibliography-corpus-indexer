# User collections

A collection is a page a user writes to present several books and documents and
to scope a RAG search. The page lives at `/collections/<nanoid>/<slug>/`. The
`nanoid` is the stable reference; the `slug` is a readable segment that can
change.

The admin CLI imports and deletes collections. There is no browser editor yet.

## Tables

`collections` holds the owner, the slug, the nanoid, the title and `body_html`.
The table is logged user data. `body_html` is limited to 262144 bytes by a
`CHECK`. A declared trigger maintains `updated_at`.

`collection_items` holds one row per book or document the page presents. It
stores the content node `nanoid`, not its slug and not its internal id: a slug
follows the source path and changes on a rename, and the internal id belongs to
an unlogged table that is rebuilt on every import. `assign-nanoids` writes the
nanoid into the source, so a re-import keeps it. The table has no foreign key to
the corpus for that reason, like `content_node_source_files`.

## Page

`/collections/` lists every collection, most recently updated first, with its
owner, item count, creation date and last update. It is paginated 18 per page by
`get_collections_page_data(_page, _page_size)`.

The routes live under `src/routes/(private)/`, so the group guard in
`src/routes/(private)/+layout.server.js` sends an anonymous visitor to `/login`.
A logged-in user sees every collection, not only their own. The site header
shows the link only when a user is signed in.

`src/routes/(private)/collections/[nanoid]/[slug]/` renders the page. The load
calls `get_collection_page_data(_nanoid => $1::text)` and gets one JSONB
document: the collection, its owner display name, and its items ordered by
title. The page shows the body; the body can render the curated timeline. The
items remain the RAG scope and are not rendered as a separate list.

The page header has three parts. A `← Collections` link returns to the index.
Under the title, a `Collection` badge, the owner display name and a nanoid pill
share one row; the pill copies the nanoid to the clipboard and shows `copied`
for a moment. A second muted line gives the creation date and the last update.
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
inline style, no `<style>`, no iframe, no form and no script.

The body comes from the admin CLI, so no sanitizer runs. The CSP is the guard:
`script-src 'self'` with nonces, `object-src 'none'`, `base-uri 'none'`,
`frame-ancestors 'none'` and `form-action 'self'`. `style-src` allows
`'unsafe-inline'` for Svelte itself, and `img-src` allows `https:` and `data:`
for the Markdown instance pages. The collection body adds no resource.

The day a browser editor or a non-admin writer appears, add a sanitizer. The
current trust model assumes the admin CLI is the only writer.

`import-collections` warns when the body contains one of the forbidden
constructs. It also warns when a `/documents/<nanoid>/` link does not match a
corpus nanoid. A dead link does not stop the import.

## Class contract

The body carries class names, and nothing scopes them: an unknown class renders
with no style and no error. The contract closes that hole. Every class in the
body must appear in `src/lib/shared/collection-body-classes.js`, and an unknown
class stops the import with the list of offending names.

The contract has two layers.

The structure classes carry the look. Their CSS lives in `PageBody.svelte`:

`timeline-lead`, `year-group`, `year-marker`, `year-list`, `entry`,
`entry-head`, `e-date`, `e-channel`, `dot`, `e-title`, `e-theme`, `e-body`,
`table-wrap`.

A channel class names the source and colours its dot. The first collection uses
the named ones: `entry-le`, `entry-mr-phi`, `entry-politikon`,
`entry-le-precepteur`. A new collection should prefer the numbered slots,
`entry-channel-1` to `entry-channel-6`: the author picks a number and the
stylesheet gives the colour, so a new source needs no code change.

A theme class colours the theme label. The named themes belong to the moral
philosophy collection: `entry-theme-appliquee`, `entry-theme-bonheur`,
`entry-theme-critique`, `entry-theme-deonto`, `entry-theme-justice`,
`entry-theme-meta`, `entry-theme-religion`, `entry-theme-util`,
`entry-theme-vertu`. A collection built on another list uses the numbered slots,
`entry-theme-1` to `entry-theme-8`.

A new named channel or theme needs a rule in `PageBody.svelte` first. Add the
class to the contract in the same change. The numbered slots are fixed: six
channels, eight themes, and the colours live in `PageBody.svelte`.

The utility classes come from UnoCSS. A body lives in the database, so UnoCSS
never sees it during the build. The allowed utilities are therefore generated
from the contract into
`src/routes/(private)/collections/[nanoid]/collections-body.css`. Only the
collections layout imports that file, so the rest of the site does not ship it.
`uno.config.ts` excludes the contract module, otherwise the global `uno.css`
would contain the same classes.

Allowed utilities, by family:

- spacing: `m-2`, `m-4`, `mx-auto`, `my-4`, `mt-1` to `mt-8`, `mb-1` to
  `mb-8` (`1`, `2`, `3`, `4`, `6`, `8`), `p-2`, `p-3`, `p-4`, `px-2` to
  `px-4`, `py-1` to `py-3`, `pt-2`, `pt-4`, `pb-2`, `pb-4`, `pl-3`, `pl-4`,
  `gap-1` to `gap-4`, `gap-6`;
- layout: `block`, `inline-block`, `flex`, `inline-flex`, `grid`, `hidden`,
  `flex-wrap`, `flex-col`, `grid-cols-2`, `grid-cols-3`, `items-start`,
  `items-center`, `items-baseline`, `justify-start`, `justify-between`,
  `w-full`, `max-w-[40ch]`, `max-w-[60ch]`, `max-w-[80ch]`;
- text: `text-xs` to `text-xl`, `font-normal`, `font-semibold`, `font-bold`,
  `uppercase`, `tracking-wide`, `leading-snug`, `leading-relaxed`, `text-left`,
  `text-center`, `text-right`, `whitespace-nowrap`;
- borders and colours: `border`, `border-t`, `border-b`, `border-l-4`,
  `border-gray-200`, `border-gray-300`, `rounded-none`, `text-gray-500`,
  `text-gray-700`, `text-gray-900`, `bg-gray-50`, `bg-transparent`.

The exact list is the array in the module; this page describes the families.
After a change, run `pnpm generate:collections-css`. `pnpm check` compares the
generated file with the contract and fails when it is stale.

## CLI import

The command reads a `collections/<slug>/` directory with a `config.yaml` and a
`body.html`. The config holds `title`, `owner_email`, an optional `slug`, an
optional collection `nanoid` and an optional `items` list. An item is a content
node slug or a content node nanoid; the endpoint resolves it to the nanoid it
stores. A bare value that matches both is read as a nanoid, so the result does
not depend on the corpus. An unknown reference and two references to the same
node both fail with `422`.

The command sends one batch to `PUT /api/v1/admin/collections/sync`. It refuses
a body that uses a class outside the [class contract](#class-contract), before
it calls the API. The endpoint applies the same check, so another client cannot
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
`collection_url`, at most one. A nanoid and a URL are global; a slug is resolved
for the token owner. The scope expands a book root to its chapters. An empty
collection returns an empty result with a `next_step`; an unknown reference is a
validation error.

`listCollections` lists the token owner's collections with their nanoid, slug,
title, item count and URL. `readCollection` returns the collection, its items
and its body converted to text with `html-to-text`, paginated with `offset` and
`next_offset`.

## Stable document links

`assign-nanoids` writes the nanoid already stored in the database into the
source (`config.yaml` for a book root, Markdown frontmatter for a document or a
chapter). The body can then link `/documents/<nanoid>/` and survive a
re-import. The collection's own nanoid is a different value: it is returned by
the sync endpoint and stored in the collection config.

## Tests

- `test/collection-sync-plan.test.js` covers the pure sync decisions, including
  the class contract check.
- `test/collection-body-classes.test.js` covers the class reader and compares
  the application copy of the contract with the CLI copy.
- `test/collection-items.test.js` covers the slug or nanoid resolution of the
  item references.
- `test/collection-url.test.js` covers the three reference forms.
- `packages/cli/test/import-collections.test.js` covers the config, the body
  limit, the link extraction, the body contract warnings and the class check.
- `packages/cli/test/delete-collection.test.js` covers the delete request, the
  dry-run flag, the invalid nanoid and the not-found error.

Run `pnpm check`, `pnpm test`, `pnpm build` and `pnpm migrate` twice.
