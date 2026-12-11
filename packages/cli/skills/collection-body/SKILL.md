---
name: collection-body
description: Write the HTML body of a collection page with the allowed utility classes.
---

# collection-body

A collection presents a selection of books and documents and scopes a RAG search. You write `collections/<slug>/config.yaml` and `body.html`; an operator imports them.

## Config

```yaml
title: "Example collection"
owner_email: "owner@example.com"
items:
  - "path/to/a/document"
```

An item is a node slug or a node nanoid; `body.html` is the body.

## Hard rules

- Use semantic HTML: headings, paragraphs, lists, blockquotes, links, tables.
- Never write `<script>`, a `style` attribute, `<iframe>` or `<form>`.
- A `<style>` block is allowed only inside `@scope (.page-body) { ... }`.
- Keep the file under 262144 bytes.
- Link a document with `/documents/<nanoid>/`, using a nanoid from the corpus.
- The classes below are a library; a class outside it must be defined in your block. For buttons and filters, add `script.js` and read the `collection-script` skill.

## Colours

Twenty colours with the Tailwind names: `slate`, `gray`, `zinc`, `red`, `orange`, `amber`, `yellow`, `lime`, `green`, `emerald`, `teal`, `cyan`, `sky`, `blue`, `indigo`, `violet`, `purple`, `fuchsia`, `pink`, `rose`.

Each gives `text-<c>-700`, `bg-<c>-50`, `bg-<c>-100`, `bg-<c>-600`, `border-<c>-200` and `border-<c>-600`: use `bg-<c>-600` for a dot.

Neutrals: `bg-white`, `text-white`, `text-gray-500`, `text-gray-900`, `border-gray-300`, `border-gray-900`, and `bg-[#fffdf8]`.

## Utilities

- spacing: `m`, `mt`, `mb`, `mx`, `my`, `p`, `px`, `py`, `pt`, `pb`, `pl`, `pr`,
  `gap`, values `0 1 2 3 4 5 6 8`;
- layout: `block`, `inline-block`, `inline-flex`, `flex`, `grid`, `hidden`,
  `flex-col`, `flex-wrap`, `items-start`, `items-center`, `items-baseline`,
  `justify-start`, `justify-between`, `grid-cols-2`, `grid-cols-3`,
  `grid-cols-[7rem_8rem_minmax(0,1fr)_12rem]`, `max-md:grid-cols-1`,
  `max-md:gap-1`, `w-full`, `h-2`, `w-2`, `max-w-[60ch]`, `max-w-[80ch]`;
- text: `text-xs`, `text-sm`, `text-base`, `text-lg`, `text-xl`, `text-2xl`,
  `text-3xl`, `font-normal`, `font-medium`, `font-semibold`, `font-bold`,
  `uppercase`, `tracking-wide`, `leading-snug`, `leading-relaxed`, `text-left`,
  `text-center`, `text-right`, `whitespace-nowrap`, `italic`;
- borders and links: `border`, `border-t`, `border-b`, `border-b-2`,
  `border-l-4`, `rounded-sm`, `rounded-full`, `no-underline`, `hover:underline`,
  `list-none`;
- `!m-0`, `!mb-6` and `!text-3xl` override the page typography. Use them on a
  heading or a paragraph that must keep its spacing or size.

## Custom CSS

When the library does not cover a layout, add a `<style>` block at the start of
the body. Wrap the whole block in `@scope (.page-body)`, otherwise the import
stops.

```text
<style>
@scope (.page-body) { .entry-row { grid-template-columns: 7rem auto minmax(0, 1fr) 12rem; } }
</style>
```

Use the class in the body as usual. Any property, media query or variable is allowed.

## Dummy example

One intro paragraph, then one section per year: a level-2 heading with the year
and a count, then one article per entry. The row holds the date, the source with
its dot, the title as a link, and the theme with a coloured left border; the
summary goes under the row.

```text
<p class="!mb-6 leading-relaxed text-gray-700">Example collection: three transcripts, from 2001 to 2003.</p>
<section class="mt-8">
  <h2 class="!m-0 flex items-baseline gap-3 border-b-2 border-gray-900 pb-1 !text-3xl font-bold">
    <b>2001</b><span class="text-xs uppercase tracking-wide text-gray-500">1 entry</span>
  </h2>
  <div class="mt-3 flex flex-col gap-2">
    <article class="border border-gray-200 bg-[#fffdf8]">
      <div
        class="grid grid-cols-[7rem_8rem_minmax(0,1fr)_12rem] items-center gap-4 px-4 pt-2 pb-1 max-md:grid-cols-1 max-md:gap-1"
      >
        <span class="text-sm text-gray-500">12 March 2001</span>
        <span class="inline-flex items-center gap-1 text-sm font-semibold text-gray-700">
          <span class="inline-block h-2 w-2 rounded-full bg-teal-600"></span>Author A
        </span>
        <a
          class="text-base font-semibold no-underline hover:underline"
          href="/documents/aaaaaaaaaa/"
          >Dummy title one</a
        >
        <span class="border-l-4 border-teal-600 pl-2 text-xs uppercase tracking-wide text-teal-700">Theme A</span>
      </div>
      <p class="!m-0 px-4 pt-2 pb-3 text-sm leading-relaxed text-gray-700">A dummy summary, one sentence.</p>
    </article>
  </div>
</section>
```
