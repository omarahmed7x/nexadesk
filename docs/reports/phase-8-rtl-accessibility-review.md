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
3. **There is no dialog at all.** No component in `apps/web/src` declares `role="dialog"` or
   `aria-modal`, and nothing renders through a portal. The one destructive confirmation in the app
   (`features/tickets/ticket-detail-page.tsx:311`, archiving a ticket) calls `window.confirm`. That is
   accessible by default and blocking by design, but the specification asks for Dialog, Drawer and
   ConfirmationDialog as shared components, and none exists. This is a component-library gap rather
   than a regression: nothing to fix in a dialog, because there is no dialog.

4. **Contrast, measured.** Ratios computed from the token values in `styles/tokens.css` against the
   surfaces they sit on. Normal text needs 4.5:1 for AA; non-text UI (icons, borders, dots) needs 3:1.

   | Theme | Pair | Ratio | Verdict |
   |---|---|---|---|
   | light | `--text-on-primary` on `--color-primary-500` | 4.47 | just under AA for normal text |
   | light | `--color-success` on `--bg-surface` | 3.30 | fails as text, passes as non-text UI |
   | light | `--color-warning` on `--bg-surface` | 3.19 | fails as text, passes as non-text UI |
   | light | `--color-danger` on `--color-danger-soft` | 3.95 | fails as badge text |
   | light | `--color-success` on `--color-success-soft` | 3.00 | fails as badge text |
   | light | `--color-warning` on `--color-warning-soft` | 2.86 | fails as badge text, and as non-text UI |
   | dark | `--text-muted` on `--bg-surface` | 3.73 | fails as text |
   | dark | `--text-muted` on `--bg-canvas` | 3.96 | fails as text |
   | dark | `--text-muted` on `--bg-surface-2` | 3.34 | fails as text |
   | dark | `--text-on-primary` on `--color-primary-500` | 4.47 | just under AA for normal text |

   Every other pair measured passes: primary and secondary text on all three surfaces in both
   themes, white on `--color-primary-600` (6.29), and the danger and success tokens as text on a
   surface.

   What this means: the muted token in dark mode is the one real problem, because muted text is used
   for secondary labels everywhere and 3.73 is not a marginal miss. The soft-background badges are
   the second: those pairs are only safe if the badge text is not the token colour itself. The two
   4.47s are a rounding miss on the primary button and are fixed by using `--color-primary-600` as
   the button background, which is already the darker of the two.

   None of these tokens was changed in this pass. Colour is the design system's, a change needs a
   visual check in all four display states, and that check is what this phase still owes.

## What this means for the phase

The RTL foundation is sound and needs no rework. The accessibility work is additive and small: a
skip link, declared disclosure state on the four triggers, confirmed dialog semantics, and a
contrast measurement. None of it changes architecture, the database or the product scope.
