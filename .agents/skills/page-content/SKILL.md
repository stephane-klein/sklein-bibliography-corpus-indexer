---
name: page-content
description: Write or edit instance pages and slideshows, including bucket keys, frontmatter fields, Markdown rules, slides and footer manifest.
---

# page-content

Writes the Markdown files of instance pages and slideshows. This skill covers the files only; publishing them is the project's own step.

## Files and URLs

- `_footer.yaml` at bucket root is shared by both languages.
- `<lang>/<slug>.md` is a page, or a standalone slideshow when `type: slide`. `<lang>/<slug>/slides.md` is attached to that page and must say `type: slide`.
- `<lang>` is `en` or `fr` matching the frontmatter; `<slug>` matches `^[a-z0-9]+(?:-[a-z0-9]+)*$`.
- Page URL is `/<slug>/`; slideshow URL is `/slides/<slug>/` from the frontmatter `slug`, not the file or folder name.

## Page frontmatter

YAML frontmatter between `---` lines (`footer` and `order` do not exist and are ignored):

| Field             | Required | Value                                                         |
| ----------------- | -------- | ------------------------------------------------------------- |
| `type`            | no       | `page` (default)                                              |
| `title`           | yes      | Non-empty text; page title and footer label                   |
| `lang`            | yes      | `en` or `fr`, matching the folder                             |
| `visibility`      | yes      | `public` or `authenticated`                                   |
| `slides`          | no       | Slideshow slug; shows a link to `/slides/<slug>/` in the page |
| `author`          | no       | Non-empty text, 80 characters at most                         |
| `published_at`    | no       | Real calendar day, `YYYY-MM-DD`                               |
| `reading_minutes` | no       | Integer of at least `1`                                       |

## Slideshow frontmatter

| Field        | Required | Value                                                                 |
| ------------ | -------- | --------------------------------------------------------------------- |
| `type`       | yes      | Must be `slide`                                                       |
| `slug`       | yes      | Lowercase segment; the slideshow URL is `/slides/<slug>/`             |
| `title`      | yes      | Non-empty text, 120 characters at most                                |
| `lang`       | yes      | `en` or `fr`, matching the folder                                     |
| `page`       | no       | Standalone only: its page slug; attached: same as the folder, or omit |
| `visibility` | no       | `public` (default) or `authenticated`                                 |
| `return_url` | no       | Internal path starting with `/`; Close target                         |

An attached file belongs to its folder page without `page`. A flat `type: slide` file is a standalone slideshow and has no page unless `page` names one. A page shows the slideshow link when its frontmatter sets `slides: <slideshow-slug>`.

```markdown
---
type: slide
slug: about
title: About
lang: en
---

## First slide

Text.

---

## Second slide

Text.
```

## Images

- Put an image in the folder named by the Markdown file: `<lang>/<slug>/<file>.<ext>`. The `<slug>` is the Markdown file name without extension, not the slideshow frontmatter `slug`. A page and its attached slideshow share `<lang>/<slug>/`; a flat standalone slideshow `<lang>/<name>.md` uses `<lang>/<name>/`.
- Allowed extensions are `png`, `jpg`, `jpeg`, `webp`, `gif` and `avif`. The name before the extension matches `^[a-z0-9][a-z0-9_-]*$`. Do not use SVG, subfolders or uppercase letters.
- Reference a local image by its relative file name: `![Description](photo.png)` or `![Description](./photo.png)`. The application serves it at `/media/<lang>/<slug>/<file>`; do not write that URL directly. An `https:` or `data:` URL still works.
- An image is readable when at least one page or slideshow that references it is readable. A public document makes the image public. An image referenced only by an `authenticated` document requires a signed-in user. An unreferenced image returns 404.
- Upload images with the Markdown files: `rclone sync` copies the whole folder. After the upload, call `POST /api/v1/admin/pages/cache/refresh`. Prepare images before upload; the application does not resize or convert them. A slide is 1280 by 720 pixels.
- In a slide, a paragraph that holds only images becomes a centered media block that takes the space left by the headings and the captions. The image keeps its aspect ratio and is never cropped. Several images in one paragraph form a centered row. An image mixed with text is centered and limited to 320 logical pixels high. Add image options in curly braces directly after the image reference: `{frame}` adds a thin border, `{stretch}` fills the remaining space, `{cover}` uses a single image as a cropped full-slide background and `{contain}` uses one without cropping. Raw HTML stays escaped, unknown options stay as visible text and `{cover}` wins over `{contain}`.

## Slides

- Separate slides with a `---` line that has a blank line before and after it. A `---` inside a fenced code block or a Setext heading (`Title` followed directly by `---`) is not a separator. A slide has a fixed logical size of 1280 by 720 and scales to fit; a taller slide is clipped, so keep every slide short. Slide content starts at the top of the frame. A slide that holds only a heading is a section title slide and is centered vertically. Put a `{center}` line as the first block of a slide to center another slide vertically; the line is not rendered.

## Markdown rules

- Use standard Markdown: headings, paragraphs, lists, blockquotes, tables, code, emphasis, links and footnotes. Raw HTML is escaped, not rendered; the body cannot carry script or inline HTML. Link internal pages with `/slug/`; local images follow the Images section, and external images use `https:` or `data:` URLs.

## Footer manifest

`_footer.yaml` lists the footer entries in display order and replaces the whole list:

```yaml
items: [page:about, page:privacy, mcp, opds, api-reference, stats]
```

- `page:<slug>` shows the page title and links to `/<slug>/`. Built-ins are `mcp`, `opds`, `api-reference` and `stats`; `stats` appears only to signed-in users.
- An absent or invalid manifest uses the default order: pages sorted by title in the current language, then `stats`, `mcp`, `opds`, `api-reference`.
- An empty list is valid and shows no footer link; an unknown or page-less key is skipped with a warning; a duplicate keeps the first occurrence. The footer keeps one entry per slug, preferring the current language.

## Language and access

- The route tries the current language first, then the other; a slug present only in `en/` is also served to a French reader. `public` is served to everyone; `authenticated` requires a signed-in user or an API token, otherwise a 403 page links to `/login`; a missing or invalid file returns 404.

## Check before finishing

- [ ] Key path, `lang`, slug and every frontmatter field follow the rules above.
- [ ] Slideshow says `type: slide`, has a non-empty body and uses its frontmatter `slug` for the URL.
- [ ] Slide separators are `---` with blank lines around them; every slide is short enough for the frame; a page shows its slideshow link through `slides: <slug>`.
- [ ] `_footer.yaml` entries are valid and ordered; labels come from page titles.
- [ ] Local images stay in the document folder, use supported names and extensions, and use relative references; 404 checks cover wrong keys, invalid frontmatter, `lang` mismatches, a `type: slide` file opened as a page, and unreferenced images.
