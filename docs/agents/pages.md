# Instance pages

The instance publishes Markdown pages from a private RustFS bucket. The About
page and the other pages linked from the footer come from this bucket. The
application reads the bucket on each request; the browser never reaches RustFS.

## Bucket and key layout

- Bucket: `rustfs.pagesBucket`, default `sklein-bibliography-corpus-pages`.
- Key: `<lang>/<slug>.md`, for example `fr/a-propos.md` and `en/about.md`.
- The slug is one lowercase segment: letters, digits and hyphens.
- The page URL is `/<slug>/`.

## Frontmatter

Every file starts with YAML frontmatter:

| Field             | Required | Meaning                                                              |
| ----------------- | -------- | -------------------------------------------------------------------- |
| `title`           | yes      | Page title and footer label                                          |
| `lang`            | yes      | `en` or `fr`; it must match the key folder                           |
| `visibility`      | yes      | `public` or `authenticated`                                          |
| `footer`          | no       | `true` adds the page to the footer, default `false`                  |
| `order`           | no       | Footer order, lowest first, default `0`                              |
| `author`          | no       | Author name shown in the page header                                 |
| `published_at`    | no       | Publication day, `YYYY-MM-DD`; shown only when present               |
| `reading_minutes` | no       | Reading time in minutes, integer of at least `1`; shown when present |

Example:

```markdown
---
title: À propos
lang: fr
visibility: public
footer: true
order: 10
author: Stéphane Klein
published_at: 2026-12-08
reading_minutes: 4
---

Texte de la page.
```

The page header shows the author, an avatar with the author's initials, then the
publication day and the reading time when the frontmatter provides them. A page
without `author` shows no header.

An invalid file is logged and skipped. The route then returns 404.

## Language fallback

The route tries the current language first, then the other language. A page with
only `en/about.md` is served at `/about` when the visitor reads French.

The footer keeps one entry per slug. When both languages provide the slug, the
current language wins. Otherwise the other language provides the title.

## Access

- A `public` page is served to everyone.
- An `authenticated` page is served to a signed-in user or an API token.
- An anonymous visitor gets a 403 page with a message and a link to `/login`.

## Rendering and cache

The page body goes through `renderMarkdown`. Raw HTML stays escaped, as in the
corpus.

The application loads the pages once and keeps them in memory. The cache holds
the parsed frontmatter, the body and the rendered HTML. The footer and the
`[slug]` route read the same cache. The access check still runs on every
request.

The cache has a 24-hour safety lifetime. The normal refresh happens after an
upload:

```bash
$ curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" \
    "$URL/api/v1/admin/pages/cache/refresh"
```

The endpoint is `POST /api/v1/admin/pages/cache/refresh`. It returns the page
count and the load time, or `503` when RustFS is unavailable. When a refresh
fails, the previous cache stays in service.

The dev task `upload-dev-pages` calls the endpoint after the upload. If the call
fails, the task fails, so a missed refresh is visible.

Metrics: `pages_cache_age_seconds`, `pages_cache_loads_total` and
`pages_cache_refresh_total`.

With several replicas, each process has its own cache. The 24-hour lifetime
bounds the divergence; a shared cache would be needed for an immediate refresh
on every pod.

## Upload

Use [`rclone`](https://rclone.org/). The MinIO `mc` client is archived upstream.
The chart README shows the complete procedure:
[Upload instance pages with rclone](../../helm/sklein-bibliography-corpus-indexer/README.md#upload-instance-pages-with-rclone).

## Local development

The repository ships fixture pages in `fixtures/pages/`. Start the stack, then
upload them:

```bash
$ pitchfork start
$ mise run upload-dev-pages
```

Pass another folder as the first argument; the path is relative to the
repository root:

```bash
$ mise run upload-dev-pages path/to/pages
```

The task mirrors the folder to the local pages bucket with `rclone sync`, then
calls the admin cache refresh. It requires the RustFS service, the
`S3_PAGES_BUCKET` variable that `scripts/load_rustfs_variables.sh` exports, the
webapp URL and the admin token. If the refresh fails, the task fails.

Preview the change with `--dry-run`:

```bash
$ mise run upload-dev-pages -- --dry-run
$ mise run upload-dev-pages path/to/pages -- --dry-run
```

The pages cover `/about/`, `/mentions-legales/`, `/espace-membres/` and
`/colophon/`. Sign in to read `/espace-membres/`; an anonymous visitor gets the
403 message.

## Troubleshooting

- **404 on a page** — check the key, the frontmatter fields, and the `lang`
  value against the key folder. The application logs the key of an invalid page.
- **503 on a page** — RustFS is down or the bucket is missing. Check the
  `rustfs` pod and the `rustfs-init` Job.
- **The footer shows no dynamic page** — set `footer: true` in the frontmatter,
  then check that the file is in the pages bucket.
- **The footer shows a page in the other language** — the slug is missing in the
  current language. Add the same slug under the current language folder.
- **A page change does not appear** — the cache is still warm. Call
  `POST /api/v1/admin/pages/cache/refresh`, or wait for the 24-hour lifetime.
  The dev upload task calls it for you.
