---
name: collection-script
description: Add buttons and filters to a collection page with an optional script.js file.
---

# collection-script

A collection page may need a filter, a sort or a counter. The body is HTML stored in the database, so it cannot carry an inline `<script>`. Put the JavaScript in a `script.js` file next to `body.html`; the page loads it after the body.

```text
collections/<slug>/
├── config.yaml
├── body.html
└── script.js
```

## Rules

- Anchor every query on `document.querySelector(".page-body")`.
- Listen on the body's elements, never on `window`.
- Make no network call and no navigation.
- The script runs once per page load, after the body; do not wait for `DOMContentLoaded`.
- Keep the file under 65536 bytes.
- Find elements with `data-*` attributes, not with generated ids.

## Filter pattern

The body carries the buttons and the attributes:

```text
<div class="flex flex-wrap gap-2">
  <button type="button" data-filter="all" class="border px-2 py-1 text-sm">All</button>
  <button type="button" data-filter="a" class="border px-2 py-1 text-sm">Theme A</button>
</div>
<article data-theme="a" class="border border-gray-200 bg-[#fffdf8] p-3">...</article>
```

The script toggles the matching entries:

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

## Check

- every button has a `data-filter` value;
- every filterable entry has the matching `data-*` attribute;
- the script only reads and toggles;
- the page still shows every entry when JavaScript is off.
