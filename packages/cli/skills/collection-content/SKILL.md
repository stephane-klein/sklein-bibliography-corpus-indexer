---
name: collection-content
description: Write a collection page config, HTML body, utility classes and optional script.js interactions.
---

# collection-content

A collection presents a selection of books and documents and scopes a RAG search. You write `collections/<slug>/config.yaml`, `body.html` and optional `script.js`; an operator imports them.

## Config

```yaml
title: "Example collection"
owner_email: "owner@example.com"
draft: false
visibility: shared # private by default; shared or public
shared_with: # emails used when visibility is shared
  - "bob@example.com"
items:
  - "path/to/a/document"
```

An item is a node slug or a node nanoid; `body.html` is the body. A collection is a draft by default: `draft: true`, or no `draft` field, hides it from everyone except its owner. Write `draft: false` to publish the collection. `visibility` is `private` by default, `public` makes it visible to every user, and `shared` shares it with the users listed in `shared_with`.

## Body rules

- Use semantic HTML: headings, paragraphs, lists, blockquotes, links, tables.
- Never write `<script>`, a `style` attribute, `<iframe>` or `<form>`.
- A `<style>` block is allowed only inside `@scope (.page-body) { ... }`.
- Keep `body.html` under 262144 bytes and `script.js` under 65536 bytes.
- Link a document with `/documents/<nanoid>/`, using a nanoid from the corpus.
- The classes below are a library; a class outside it must be defined in your scoped style block.

## Colours

Twenty colours with the Tailwind names: `slate`, `gray`, `zinc`, `red`, `orange`, `amber`, `yellow`, `lime`, `green`, `emerald`, `teal`, `cyan`, `sky`, `blue`, `indigo`, `violet`, `purple`, `fuchsia`, `pink`, `rose`.

Each gives `text-<c>-700`, `bg-<c>-50`, `bg-<c>-100`, `bg-<c>-600`, `border-<c>-200` and `border-<c>-600`; use `bg-<c>-600` for a dot.

Neutrals: `bg-white`, `text-white`, `text-gray-500`, `text-gray-900`, `border-gray-300`, `border-gray-900` and `bg-[#fffdf8]`.

## Utilities

- spacing: `m`, `mt`, `mb`, `mx`, `my`, `p`, `px`, `py`, `pt`, `pb`, `pl`, `pr`, `gap`, values `0 1 2 3 4 5 6 8`;
- layout: `block`, `inline-block`, `inline-flex`, `flex`, `grid`, `hidden`, `flex-col`, `flex-wrap`, `items-start`, `items-center`, `items-baseline`, `justify-start`, `justify-between`, `grid-cols-2`, `grid-cols-3`, `grid-cols-[7rem_8rem_minmax(0,1fr)_12rem]`, `max-md:grid-cols-1`, `max-md:gap-1`, `w-full`, `h-2`, `w-2`, `max-w-[60ch]`, `max-w-[80ch]`;
- text: `text-xs`, `text-sm`, `text-base`, `text-lg`, `text-xl`, `text-2xl`, `text-3xl`, `font-normal`, `font-medium`, `font-semibold`, `font-bold`, `uppercase`, `tracking-wide`, `leading-snug`, `leading-relaxed`, `text-left`, `text-center`, `text-right`, `whitespace-nowrap`, `italic`;
- borders and links: `border`, `border-t`, `border-b`, `border-b-2`, `border-l-4`, `rounded-sm`, `rounded-full`, `no-underline`, `hover:underline`, `list-none`;
- `!m-0`, `!mb-6` and `!text-3xl` override the page typography; use them on a heading or paragraph that must keep its spacing or size.

## Custom CSS

When the library does not cover a layout, add a `<style>` block at the start of the body. Wrap it in `@scope (.page-body)`, otherwise the import stops.

```text
<style>
@scope (.page-body) { .entry-row { grid-template-columns: 7rem auto minmax(0, 1fr) 12rem; } }
</style>
```

Use the class in the body as usual; any property, media query or variable is allowed.

## Script

A filter, sort or counter needs `script.js` next to `body.html`. The body is stored HTML, so it cannot carry an inline `<script>`; the page loads `script.js` after the body.

- Anchor every query on `document.querySelector(".page-body")`.
- Listen on the body's elements, never on `window`.
- Make no network call and no navigation.
- The script runs once per page load, after the body; do not wait for `DOMContentLoaded`.
- Find elements with `data-*` attributes, not with generated ids.

The body carries the buttons and attributes; the script toggles the matching entries:

```text
<div class="flex flex-wrap gap-2">
  <button type="button" data-filter="all" class="border px-2 py-1 text-sm">All</button>
  <button type="button" data-filter="a" class="border px-2 py-1 text-sm">Theme A</button>
</div>
<article data-theme="a" class="border border-gray-200 bg-[#fffdf8] p-3">...</article>
```

```text
const root = document.querySelector(".page-body");

root.querySelectorAll("[data-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    const value = button.dataset.filter;
    root.querySelectorAll("[data-theme]").forEach((entry) => {
      entry.hidden = value !== "all" && entry.dataset.theme !== value;
    });
  });
});
```

## Check before finishing

- [ ] `config.yaml` has `title`, `owner_email` and its `items`; each item is a corpus slug or nanoid; `draft` is `false` and `visibility` is `shared` with the right `shared_with` emails, or `public`, when other users must see the collection.
- [ ] The body uses semantic HTML, no forbidden construct, and only allowed or scoped classes.
- [ ] Every `<style>` block is wrapped in `@scope (.page-body)`; sizes stay under their limits.
- [ ] A `script.js` anchors on `.page-body`, listens on its elements, makes no network call and uses `data-*` attributes.
- [ ] The filter needs no JavaScript: every entry is visible when the script does not run.
