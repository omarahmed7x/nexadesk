# Phase 8 — RTL and accessibility review (static pass)

**Reviewed at:** commit a0f982a, `apps/web/src`.
**Method:** reading the source and counting what the code does. No page was opened, so this is a
static review only: the four display states (Arabic/English × light/dark) and the three viewport
sizes the roadmap requires are still to be inspected in a browser, and nothing here replaces that.

## RTL

What the code does well:

- **No physical direction utilities.** A search of every `.tsx`, `.ts` and `.css` file under
  `apps/web/src` finds zero uses of `ml-`, `mr-`, `pl-`, `pr-`, `left-`, `right-`, `border-l-`,
  `border-r-`, `rounded-l-`, `rounded-r-`, `text-left` or `text-right`. Spacing is symmetric
  (`px-`, `py-`, `gap-`), which cannot flip, and anything that must follow the reading direction
  belongs to the logical properties in `styles/globals.css`. This is the property the design
  documents claim and it holds.
- **Direction is set once, on the document.** `index.html` sets `dir` and `lang` in an inline
  script before first paint, and `main.tsx` re-applies it from the UI store so a language change
  needs no reload. `stores/ui.store.test.ts` asserts `dir="rtl"` and `lang="ar"` for the default
  locale, so a regression fails a unit test rather than a review.
- **Mixed-direction runs are isolated on purpose.** `components/ui/isolate.tsx` wraps ticket
  numbers, phone numbers, codes and Intl-formatted dates in `dir="ltr"` or `dir="auto"` with
  `unicodeBidi: isolate`, and the feature pages use it for exactly those fields. That is the part
  most implementations get wrong.

Not yet established:

- Icons that should mirror (back/forward, chevrons that mean "next") and icons that must not
  (search, delete, settings) were not audited per icon.
- Numbers, currency and percentage formatting through `Intl` were not compared side by side in both
  directions.
- Tables, dialogs and drawers were not inspected for overflow or clipping in RTL.

## Accessibility

Measured facts at a0f982a:

- One global `:focus-visible` rule in `styles/globals.css` (line 93); no component opts out of it.
- A `@media (prefers-reduced-motion: reduce)` block exists (line 108).
- Every `<img>` in the app carries an `alt` attribute (0 without).
- ARIA usage is thin: 52 `aria-hidden`, 28 `aria-label`, 4 `aria-haspopup`, 2 `aria-expanded`,
  2 `aria-checked`, 1 `aria-pressed` across the whole app.

Gaps to close in this phase:

1. **No skip-to-content link.** A keyboard user tabs through the sidebar on every page. Cheap to add
   in the application shell and the usual first finding of an accessibility review.
2. **Disclosure state is under-declared.** Four elements claim a popup but only two expose
   `aria-expanded`, so a screen reader cannot tell an open menu from a closed one. Menus, the
   notification centre and the organization switcher need their state on the trigger.
3. **Dialog semantics unverified.** No `role="dialog"`, `aria-modal` or focus trap was confirmed in
   the shared dialog component; this needs a keyboard pass (Escape closes, focus returns to the
   trigger, focus stays inside while open).
4. **Contrast unmeasured.** The design tokens (`--color-*` in `globals.css`) need a measured pass
   against WCAG 2.2 AA in both themes; the muted text token is the likely first failure.

## What this means for the phase

The RTL foundation is sound and needs no rework. The accessibility work is additive and small: a
skip link, declared disclosure state on the four triggers, confirmed dialog semantics, and a
contrast measurement. None of it changes architecture, the database or the product scope.
