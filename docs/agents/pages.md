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

| Field        | Required | Meaning                                             |
| ------------ | -------- | --------------------------------------------------- |
| `title`      | yes      | Page title and footer label                         |
| `lang`       | yes      | `en` or `fr`; it must match the key folder          |
| `visibility` | yes      | `public` or `authenticated`                         |
| `footer`     | no       | `true` adds the page to the footer, default `false` |
| `order`      | no       | Footer order, lowest first, default `0`             |

Example:

```markdown
---
title: À propos
lang: fr
visibility: public
footer: true
order: 10
---

Texte de la page.
```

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

There is no cache. Each request reads the bucket, and each footer render lists
the bucket and reads every page. This is acceptable for a few pages. The cache
follow-up is tracked in `stephane-beads-0er`.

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

The task mirrors `fixtures/pages/` to the local pages bucket with `rclone sync`.
It requires the RustFS service and the `S3_PAGES_BUCKET` variable that
`scripts/load_rustfs_variables.sh` exports.

Preview the change with `--dry-run`:

```bash
$ mise run upload-dev-pages -- --dry-run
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
