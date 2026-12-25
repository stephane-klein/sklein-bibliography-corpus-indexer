# Instance content: pages and slideshows

The instance publishes Markdown pages, slideshows and their images from a
private RustFS bucket. The About page, the pages linked from the footer, the
full-page slideshows and their images come from this bucket. The application
reads the bucket on each request; the browser never reaches RustFS.

The authoring contract (key layout, frontmatter fields, Markdown rules, slide
separators and the footer manifest) lives in the `page-content` skill at
`.agents/skills/page-content/SKILL.md`. The CLI packages the same file and
prints it with `print-page-skill`, so an agent in another repository gets the
contract without this document. Publishing the files is each project's own
step.

## Bucket and key layout

- Bucket: `rustfs.pagesBucket`, default `sklein-bibliography-corpus-pages`.
- Flat key: `<lang>/<slug>.md`, for example `fr/about.md` and `en/about.md`.
- Attached slideshow key: `<lang>/<slug>/slides.md`, for example
  `fr/about/slides.md`.
- Image key: `<lang>/<slug>/<file>.<ext>`, for example
  `fr/about/photo.png`. It sits in the folder of its page or slideshow.
- The key slug is one lowercase segment: letters, digits and hyphens.
- A page URL is `/<slug>/`, built from the key.
- A slideshow URL is `/slides/<slug>/`, built from the frontmatter `slug`
  field.
- The frontmatter `type` field decides whether a flat document is a page or a
  standalone slideshow. An attached `slides.md` key is always a slideshow.

## Frontmatter

Every file starts with YAML frontmatter:

| Field             | Required | Meaning                                                              |
| ----------------- | -------- | -------------------------------------------------------------------- |
| `type`            | no       | `page` or `slide`; default `page`                                    |
| `title`           | yes      | Page title and footer label                                          |
| `lang`            | yes      | `en` or `fr`; it must match the key folder                           |
| `visibility`      | yes      | `public` or `authenticated`                                          |
| `slides`          | no       | Slideshow slug linked from the page; no link when absent             |
| `author`          | no       | Author name shown in the page header                                 |
| `published_at`    | no       | Publication day, `YYYY-MM-DD`; shown only when present               |
| `reading_minutes` | no       | Reading time in minutes, integer of at least `1`; shown when present |
| `toc`             | no       | Boolean, default `true`; `false` hides the page table of contents    |

Example:

```markdown
---
type: page
title: À propos
lang: fr
visibility: public
slides: presentation
author: Stéphane Klein
published_at: 2026-12-08
reading_minutes: 4
---

Texte de la page.
```

The page header shows the author, an avatar with the author's initials, then the
publication day and the reading time when the frontmatter provides them. A page
without `author` shows no byline.

When the page frontmatter sets `slides`, the header shows a link to
`/slides/<slug>/`. The link is in the page, not in the footer.

On screens at least `64rem` wide, an instance page shows a table of contents at
the left. It lists the section headings `h2` to `h4`. The table of contents
shows when the page body has at least one section heading. Set `toc: false` in
the frontmatter to hide it.

An invalid file is logged and skipped. The route then returns 404.

## Slideshows

A slideshow is a separate Markdown file. Its content is independent of the page,
so a document that is not suitable for slides can keep its normal page.

The frontmatter must say `type: slide`:

| Field        | Required | Meaning                                                                |
| ------------ | -------- | ---------------------------------------------------------------------- |
| `type`       | yes      | Must be `slide`                                                        |
| `slug`       | yes      | URL slug, one lowercase segment; the slideshow is at `/slides/<slug>/` |
| `title`      | yes      | Title shown in the slideshow top bar, at most 120 characters           |
| `lang`       | yes      | `en` or `fr`; it must match the key folder                             |
| `page`       | no       | Fallback page for Close; only used by a flat standalone slideshow      |
| `visibility` | no       | `public` or `authenticated`, default `public`                          |
| `return_url` | no       | Internal Close target; the origin URL and the page slug are fallbacks  |

There are two key forms:

- `fr/about/slides.md` is attached to the page `fr/about.md`. The folder names
  the page, so the frontmatter needs no `page` field. The frontmatter `slug`
  names the slideshow URL. With `slug: about`, the URL is `/slides/about/`.
  The slug may differ from the folder; for example `slug: presentation` gives
  `/slides/presentation/` while the slideshow stays attached to `about`.
- A flat file such as `fr/presentation.md` with `type: slide` is a standalone
  slideshow. Its URL comes from the frontmatter `slug`, not from the file name.
  It has no page unless the frontmatter carries `page: about`. The page URL
  `/presentation/` returns 404 because the document is not a page.

The body holds the slides, separated by a `---` line with a blank line before
and after:

```markdown
---
type: slide
slug: about
title: À propos
lang: fr
return_url: /about/
---

## Pourquoi ce corpus ?

Texte de la première slide.

---

## Comment l'utiliser ?

Texte de la deuxième slide.
```

A `---` inside a fenced code block does not split the slideshow. A Setext
heading (`Title` followed by `---`) is not a separator either, because it has no
blank line before the rule.

Slide content starts at the top of the frame, so the title keeps the same height
from one slide to the next. A slide that holds only a heading is a section
title slide; its content stays centered vertically. Put a `{center}` line as the
first block of a slide to center another slide vertically. The `{center}` line
is not rendered. An unknown directive stays visible.

The footer shows page links only. It does not show a link to a slideshow. A
page shows its slideshow link only when its frontmatter sets `slides`.

The Close button uses `return_url` first, then a valid `?return=` query, then
`/<page>/`, then `/`.

The deck has a fullscreen button when the browser supports the Fullscreen API.
The `F` key toggles fullscreen too. `Échap` exits fullscreen first; a second
`Échap` closes the deck. If the browser does not support the API, the button is
hidden and the deck stays in the page viewport.

In fullscreen, the top bar, the bottom bar and the progress bar hide. They
reappear when the pointer moves, when it hovers a bar, or when a control gets
keyboard focus. They hide again after 2.5 seconds without pointer movement,
unless a control keeps keyboard focus. Outside fullscreen they stay visible.

The slide uses a fixed logical size of 1280 by 720 pixels. The deck scales it
uniformly to fit the area between the top and bottom bars, like Reveal.js. The
scale is recomputed when the window or the fullscreen state changes. A slide
that is taller than the logical page is clipped, so keep each slide short. On a
narrow portrait screen the scale becomes small; rotate the device for a readable
view.

The current slide is in the URL hash, for example `/slides/about/#/3`. The
position starts at 1. A URL without a hash opens the first slide, and an unknown
or out-of-range hash is ignored. Changing the slide replaces the current history
entry, so the browser Back button leaves the slideshow. The query string,
including `?return=`, stays in the URL.

## Images

A page and its attached slideshow use images from their key folder. The page
`fr/about.md` and the attached `fr/about/slides.md` share `fr/about/`. A flat
standalone slideshow `fr/talk.md` uses `fr/talk/`.

The accepted extensions are `png`, `jpg`, `jpeg`, `webp`, `gif` and `avif`. The
file name is one lowercase segment with letters, digits, hyphens and
underscores, followed by the extension. SVG is excluded because it can carry
script.

Markdown references a local image by its relative file name:

```markdown
![Schéma de l'instance](photo.png)
```

The renderer turns that reference into `/media/fr/about/photo.png`. External
`https:` and `data:` URLs stay unchanged. A reference to a subfolder, a parent
folder, an unsupported extension or another local path is not rewritten.

The media route `GET /media/<lang>/<slug>/<file>` checks access and streams the
object from RustFS. The cache records which valid pages and slideshows reference
each image. An image is readable when at least one referencing document is
readable by the visitor. A public page makes its images public. An image
referenced only by an `authenticated` document returns 403 to an anonymous
visitor. An image without a reference returns 404.

The route returns `Content-Type` from the file extension, sets
`X-Content-Type-Options: nosniff`, and sends `Cache-Control: private,
max-age=300`.

### Images in slides

In a slideshow, a paragraph that holds only images becomes a media block. The
block takes the space that the headings and the captions leave. The image is
centered horizontally and vertically inside the block. It keeps its aspect
ratio and is never cropped. A slide with a title, an image and a caption shows
the title at the top, the image in the middle and the caption at the bottom,
like `r-stretch` in Reveal.js. Several images in the same paragraph form a
centered row. An image mixed with text is displayed as a centered block and is
limited to 320 logical pixels high.

An image can carry options in curly braces directly after its Markdown
reference. Raw HTML stays escaped. Unknown options stay as visible text.

| Option      | Effect                                                            |
| ----------- | ----------------------------------------------------------------- |
| `{frame}`   | Adds a thin border around the image                               |
| `{stretch}` | Makes a small image fill the remaining slide space                |
| `{cover}`   | Uses the single image as a full-slide background and crops it     |
| `{contain}` | Uses the single image as a full-slide background without cropping |

`{cover}` and `{contain}` apply when the paragraph holds one image. Text in
the same slide is drawn over the full-slide image. `{cover}` wins when both
options are present.

```markdown
![Menu de KOReader](opds-menu.jpg){frame}
```

## Footer navigation manifest

The footer order lives in one manifest at the root of the pages bucket:
`_footer.yaml`. The file is shared by both languages.

```yaml
items:
  - page:about
  - page:privacy
  - mcp
  - opds
  - api-reference
  - stats
```

The keys are:

- `page:<slug>` shows the page `/<slug>/` with the page title.
- `mcp` shows the MCP link.
- `opds` shows the OPDS link.
- `api-reference` shows the API reference link.
- `stats` shows the statistics link for a signed-in user only.

The line order is the footer order. The manifest is the complete list: an item
that is absent does not appear. The footer layout and the API reference page
both use the same list.

When the manifest is absent, the default order applies: pages sorted by title in
the current language, then `stats`, `mcp`, `opds` and `api-reference`.

The application loads the manifest with the pages and keeps it in the same
cache. After an upload, call `POST /api/v1/admin/pages/cache/refresh`.

Manifest errors:

- An unknown key or a `page:<slug>` entry with no page is skipped with a
  warning.
- A duplicate keeps the first occurrence and logs a warning.
- An empty list is valid and shows no footer link.
- An invalid file is logged as an error and the default order applies.

The page frontmatter has no `footer` or `order` field. Older files that still
carry these fields are read normally and the fields are ignored.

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
corpus. The renderer adds `quote` to every blockquote, `exergue` to opening
blockquotes before the first body paragraph, and `quote-source` to a last
paragraph that starts with `— `. A blockquote whose first line is a callout
marker such as `> [!ENCADRÉ]` becomes an `<aside class="callout">` block with a
title paragraph instead. The shared `.markdown-prose` blockquote and callout
rules in `src/app.css` style document pages, collection and public pages, and
slides.

The application loads the content once and keeps it in memory. The cache holds
pages and slideshows: the parsed frontmatter, the body and the rendered HTML.
It also maps each image key to the visibility of the documents that reference
it. The page route, the slideshow route, the media route and the footer read
the same cache. The access check still runs on every request.

The cache has a 24-hour safety lifetime. The normal refresh happens after an
upload:

```bash
$ curl -X POST -H "Content-Type: application/json" \
    -H "Authorization: Bearer $ADMIN_TOKEN" \
    "$URL/api/v1/admin/pages/cache/refresh"
```

The endpoint is `POST /api/v1/admin/pages/cache/refresh`. It returns the page
count, the slideshow count and the load time, or `503` when RustFS is
unavailable. When a refresh fails, the previous cache stays in service.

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
calls the admin cache refresh. It copies images together with the Markdown
files. It requires the RustFS service, the `S3_PAGES_BUCKET` variable that
`scripts/load_rustfs_variables.sh` exports, the webapp URL and the admin token.
If the refresh fails, the task fails.

Preview the change with `--dry-run`:

```bash
$ mise run upload-dev-pages -- --dry-run
$ mise run upload-dev-pages path/to/pages -- --dry-run
```

The fixtures cover `/about/`, `/privacy/`, `/mentions-legales/`,
`/espace-membres/` and `/colophon/`. Sign in to read `/espace-membres/`; an
anonymous visitor gets the 403 message. They also include the attached slideshow
form: `fr/about/slides.md` and `en/about/slides.md` are attached to the About
page, and `fr/privacy/slides.md` is attached to the Privacy page and linked from
the French Privacy page through `slides: privacy`. The French About page and its
slideshow use the fixture image `fr/about/photo.png`.

## Troubleshooting

- **404 on a page** — check the key, the frontmatter fields, and the `lang`
  value against the key folder. The application logs the key of an invalid page.
- **503 on a page** — RustFS is down or the bucket is missing. Check the
  `rustfs` pod and the `rustfs-init` Job.
- **The footer shows no dynamic page** — add the `page:<slug>` entry to
  `_footer.yaml`, check that the file is in the pages bucket, then refresh the
  cache.
- **The footer order ignores the manifest** — check the YAML shape and the cache
  log for an invalid manifest error, then refresh the cache.
- **A page shows no slideshow link** — set `slides: <slug>` in the page
  frontmatter, where `<slug>` is the slideshow `slug`.
- **The footer shows a page in the other language** — the slug is missing in the
  current language. Add the same slug under the current language folder.
- **A page or slideshow change does not appear** — the cache is still warm. Call
  `POST /api/v1/admin/pages/cache/refresh`, or wait for the 24-hour lifetime.
  The dev upload task calls it for you.
- **A local image returns 404** — check the folder name, the file extension and
  the relative reference. The folder uses the Markdown file slug. The cache must
  include the page or slideshow that references the image.
- **A local image returns 403** — the image is referenced only by an
  `authenticated` page or slideshow. Sign in to read it.
- **An image does not appear after upload** — the page or slideshow is still
  cached. Refresh the cache after `rclone sync`, then reload the page.
- **A flat document returns 404 as a page** — its frontmatter says `type: slide`.
  Use `/slides/<slug>/` instead, or set `type: page`.
- **A nested slideshow is skipped** — `.../slides.md` must say `type: slide`, must
  carry a valid `slug`, and a `page` field, when present, must match the folder
  name.
- **A slideshow URL is not the one you expect** — the URL comes from the
  frontmatter `slug`, not from the file or folder name.
