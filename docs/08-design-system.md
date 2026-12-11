# 08 — Design system and visual identity

**Source:** PART 4 (languages and RTL), PART 5 (design system), PART 33 (localization and RTL).
**Related:** the page specification in `09-ui-spec.md`, token implementation in `10-roadmap.md`
(Phase 1).

**The standard:** a modern enterprise SaaS product: clean, calm, and dense with information without
being crowded. Not an off-the-shelf admin template.

---

## 1. The five principles

1. **Calm before decoration.** Enough white space, light borders, one primary colour. Colour directs
   attention; it does not decorate.
2. **Measured density.** The user sits in this system for hours. Tables are dense and orderly, numbers
   line up, and the eye finds what it is looking for quickly.
3. **Direction is native, not mirrored.** Arabic is built in as the origin, and spacing and borders are
   logical (`inline-start`), not `left/right`.
4. **Every state has a shape.** Empty, loading, error, no permission, offline — all designed. An empty
   screen is not "no data".
5. **Accessibility is part of the design.** Contrast, visible focus, keyboard navigation and a screen
   reader are not a review at the end.

---

## 2. Visual identity

### 2.1 The logo and its use

- The name `NexaDesk` in Inter SemiBold, with a simple geometric mark (a rounded square and a dot).
- In Arabic the name is written out only when needed; the Latin name is the base.
- Clear space equals the height of the letter "N". Changing the proportions, adding a shadow or
  rotating it is forbidden.
- In dark mode the logo takes the primary text colour, not pure white.

### 2.2 Colours (design tokens)

**Primary — Indigo**

| Token | Hex | Use |
|-------|-----|-----|
| `--color-primary-50` | `#EEF2FF` | light badge background |
| `--color-primary-100` | `#E0E7FF` | light hover |
| `--color-primary-200` | `#C7D2FE` | selected border |
| `--color-primary-400` | `#818CF8` | icons in dark mode |
| `--color-primary-500` | `#6366F1` | the primary element (button, link) |
| `--color-primary-600` | `#4F46E5` | hover and active |
| `--color-primary-700` | `#4338CA` | text on a light background |
| `--color-primary-900` | `#312E81` | chart gradients |

**Neutral — Slate**

| Token | Hex | Use |
|-------|-----|-----|
| `--color-neutral-25` | `#FCFCFD` | page background (light) |
| `--color-neutral-50` | `#F8FAFC` | secondary surface background |
| `--color-neutral-100` | `#F1F5F9` | row hover |
| `--color-neutral-200` | `#E2E8F0` | borders |
| `--color-neutral-300` | `#CBD5E1` | strong borders |
| `--color-neutral-400` | `#94A3B8` | disabled secondary text |
| `--color-neutral-500` | `#64748B` | secondary text |
| `--color-neutral-600` | `#475569` | strong secondary text |
| `--color-neutral-700` | `#334155` | primary text (light mode) |
| `--color-neutral-800` | `#1E293B` | headings |
| `--color-neutral-900` | `#0F172A` | primary text, dark |

**Semantic**

| Token | Hex (light) | Hex (dark) | Use |
|-------|-------------|------------|-----|
| `--color-success` | `#16A34A` | `#4ADE80` | resolved, success |
| `--color-warning` | `#D97706` | `#FBBF24` | SLA approaching, warning |
| `--color-danger` | `#DC2626` | `#F87171` | breach, delete, error |
| `--color-info` | `#0284C7` | `#38BDF8` | information, in progress |

**Surfaces and text (semantic tokens)**

| Token | Light | Dark | Note |
|-------|-------|------|------|
| `--bg-canvas` | `#FCFCFD` | `#0B1120` | page background |
| `--bg-surface` | `#FFFFFF` | `#111827` | cards, tables |
| `--bg-surface-2` | `#F8FAFC` | `#1A2233` | table header, sidebar |
| `--bg-elevated` | `#FFFFFF` | `#1F2937` | menus, dialogs |
| `--border-subtle` | `#E2E8F0` | `#243044` | separators |
| `--border-strong` | `#CBD5E1` | `#334155` | fields |
| `--text-primary` | `#0F172A` | `#E5E7EB` | primary text |
| `--text-secondary` | `#475569` | `#94A3B8` | secondary text |
| `--text-muted` | `#64748B` | `#64748B` | hints |
| `--text-on-primary` | `#FFFFFF` | `#FFFFFF` | text on the primary button |
| `--focus-ring` | `#6366F1` | `#818CF8` | focus ring |

**A strict rule:** every colour in a component points at a semantic token (`--bg-surface`), never at a
raw colour (`#FFF`). The reason is that dark mode then changes in one place and contrast is tuned
once.

### 2.3 Fonts

| Use | Font | Weights | Note |
|-----|------|---------|------|
| Arabic | IBM Plex Sans Arabic (or Alexandria) | 400, 500, 600, 700 | local `woff2`, `font-display: swap` |
| English and numbers | Inter | 400, 500, 600, 700 | the same approach |
| Code and technical numbers | JetBrains Mono | 400, 500 | ticket numbers, ids |

**The type scale**

| Token | Size | Line height (Arabic / English) | Use |
|-------|------|-------------------------------|-----|
| `--text-xs` | 12px | 1.7 / 1.4 | labels, badges |
| `--text-sm` | 13px | 1.7 / 1.45 | tables, secondary text |
| `--text-base` | 14px | 1.75 / 1.5 | primary text |
| `--text-md` | 16px | 1.75 / 1.55 | paragraphs, forms |
| `--text-lg` | 18px | 1.6 / 1.4 | subheading |
| `--text-xl` | 20px | 1.5 / 1.35 | card title |
| `--text-2xl` | 24px | 1.4 / 1.3 | section title |
| `--text-3xl` | 30px | 1.35 / 1.25 | page title |
| `--text-4xl` | 36px | 1.3 / 1.2 | hero |
| `--text-5xl` | 48px | 1.25 / 1.15 | large hero |

**Arabic type rules:** a taller line height (1.7 to 1.8) because Arabic letters need room for marks and
descenders. Negative `letter-spacing` on Arabic is forbidden (it breaks the joins). `text-transform:
uppercase` on Arabic is forbidden (meaningless and harmful). Numbers in the Arabic interface: Western
Arabic digits are the default for clarity, with an Eastern Arabic option in the settings if needed.

### 2.4 Spacing, radii and shadows

| Scale | Values |
|-------|--------|
| Spacing (`--space-*`) | 0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 64 |
| Radii (`--radius-*`) | `sm` 4px, `md` 6px, `lg` 8px, `xl` 12px, `2xl` 16px, `full` 999px |
| Shadows (`--shadow-*`) | `xs` 0 1px 2px rgb(15 23 42 / .04), `sm` 0 1px 3px /.06, `md` 0 4px 12px /.08, `lg` 0 12px 32px /.12, `xl` 0 24px 64px /.16 |
| Borders | always 1px; in dark mode the same width in a different colour (parity) |
| Elevation (`z-index`) | base 0, sticky 10, dropdown 20, drawer 30, modal 40, toast 50, tooltip 60 |

**The elevation rule:** in dark mode a shadow is invisible, so elevation is carried by a lighter border
(`--border-subtle`) rather than a stronger shadow.

### 2.5 Motion

| Token | Duration | Use |
|-------|----------|-----|
| `--motion-fast` | 120ms | hover, colour change |
| `--motion-base` | 180ms | dropdown, tooltip, tabs |
| `--motion-slow` | 240ms | modal, drawer |
| `--motion-slower` | 320ms | sidebar, page transitions |
| `--ease-out` | `cubic-bezier(0.2, 0, 0, 1)` | entering |
| `--ease-in-out` | `cubic-bezier(0.4, 0, 0.2, 1)` | transitions |

Forbidden: animating more than two elements at the same moment, motion longer than 320ms, or any motion
that delays reading data. `prefers-reduced-motion: reduce` sets every duration to 0ms and removes the
transform.

---

## 3. Grid and responsiveness

| Item | Decision |
|------|----------|
| Grid | 12 columns, 24px gap (desktop) / 16px (tablet) / 12px (mobile) |
| Container width | 1440px maximum for content, with tables taking the full width |
| Sidebar | 264px open, 72px collapsed (icons only), a drawer on mobile |
| Top bar | 64px desktop, 56px mobile |
| Breakpoints | 360, 390, 768, 1024, 1440, 1920 |
| Table behaviour | desktop: a full table. Tablet: fewer columns. Mobile: cards, or a horizontally scrolling table with the first column pinned |
| Forms | one column on mobile, two columns at 1024 and above, with a maximum of 720px for comfortable reading |

**Rule:** a new screen is reviewed at 360px first, then at 1440. If it works at 360, the larger sizes
work.

---

## 4. RTL and LTR — the real rules

### 4.1 The technical basis

```css
/* right */
.card { padding-inline: var(--space-4); border-inline-start: 1px solid var(--border-subtle); margin-inline-start: var(--space-2); }
/* wrong */
.card { padding-left: 16px; border-left: 1px solid #eee; margin-left: 8px; }
```

| Use | The logical alternative |
|-----|-------------------------|
| `margin-left/right` | `margin-inline-start/end` |
| `padding-left/right` | `padding-inline-start/end` |
| `left/right` (positioning) | `inset-inline-start/end` |
| `border-left/right` | `border-inline-start/end` |
| `text-align: left/right` | `text-align: start/end` |
| `float: left` | `float: inline-start` |
| `transform: translateX(…)` | a value from a variable depending on direction, or a logical translate |
| a directional shadow | a shadow with no direction, or values that change with `dir` |

### 4.2 Icons

| Type | Rule |
|------|------|
| fixed semantic icons (search, delete, settings, user, lock) | **never mirrored** |
| navigation and progress arrows (back, next, chevron) | **mirrored** in RTL |
| directional icons (send, sign out, enter) | mirrored by context (send points left in RTL) |
| media icons (play, pause) | not mirrored |
| logos and flags | not mirrored |

**Implementation:** one `<Icon flipOnRtl />` component, not `transform: scaleX(-1)` scattered through
the code.

### 4.3 Directional content fields

| Field | Direction | Alignment |
|-------|-----------|-----------|
| Email | `dir="ltr"` | `start` for the field, but the text itself is LTR |
| Phone | `dir="ltr"` plus `inputmode="tel"` | LTR |
| Links | `dir="ltr"` | LTR |
| Ticket numbers and ids | `dir="ltr"` plus a mono font | LTR |
| Serial numbers and technical codes | `dir="ltr"` | LTR |
| Names and text | follows the interface language | `start` |

**Rule:** a field whose content is LTR stays LTR even in an Arabic interface. That is not mirroring; it
is respecting the content.

### 4.4 Components that need special handling

| Component | In RTL |
|-----------|--------|
| Table | the first column on the right, `text-align: start`, numbers at `end` |
| Pagination | "next" on the left |
| Breadcrumbs | the separator mirrors (`/` becomes `\` or `‹`) |
| DatePicker | the grid from the right, Arabic day names, the week starting Saturday or Sunday per the setting |
| Charts | the time axis from right to left, with readable numbers |
| Drawer | opens from the end side (`inline-end`) |
| Toast | bottom end |
| Progress bar | from the right |
| Slider | the minimum value on the right |
| Copying text | copies the value itself with no direction marks |

### 4.5 Direction testing

Four screenshots per page: `ar/light`, `ar/dark`, `en/light`, `en/dark`. A page without all four is
incomplete (I18N-17).

---

## 5. Dark mode

- **Shape parity:** the same borders, widths, radii and spacing; only the colours change. A white
  element must never stay white.
- **No flash:** the theme is decided before the first paint (a small script in `index.html` reads the
  preference) so there is no flash.
- **Contrast:** primary text on a dark background at least 7:1, secondary text at least 4.5:1.
- **Charts:** the same series colours, 15% lighter, with grid lines in `--border-subtle`.
- **Images and logos:** light logos need a dark version.
- **Shadows:** replaced by borders, because a black shadow on black is invisible.

---

## 6. The component library

34 components. Each one has its states (default/hover/active/focus/disabled/loading/error), its sizes,
and support for both directions.

| Component | States and important differences |
|-----------|----------------------------------|
| Button | primary / secondary / ghost / danger / link × sm/md/lg × loading/disabled |
| Input | default / focus / error / disabled / with-prefix / with-suffix / RTL content |
| Textarea | auto-grow, character counter, RTL |
| Select | a custom menu (the browser menu is forbidden), internal search, groups, RTL |
| MultiSelect | badges, removal, a maximum, search |
| DatePicker | Arabic and English calendars, day/month/year selection, disabled states |
| DateRangePicker | a range with shortcuts (today, 7, 30, 90 days) |
| Checkbox / Radio / Switch | RTL, visible focus, an indeterminate state |
| Tooltip | four directions, a 300ms delay, no interactive elements inside |
| Dropdown | groups, icons, keyboard shortcuts, closes on Esc |
| Popover | rich content, smart positioning |
| Dialog | sm/md/lg sizes, a close button, trapped focus, Esc |
| Drawer | right or left by direction, variable width, collapsible |
| Tabs | an underline, horizontal scrolling on mobile, RTL |
| Accordion | multiple open, smooth motion |
| DataTable | sorting, selection, hideable columns, a sticky header, horizontal scroll, RTL |
| Pagination | numbers plus page size, RTL |
| Badge | semantic colours, dot or text |
| Avatar / AvatarGroup | initials fallback, borders, +N |
| Card / StatCard / ChartCard | header, content, actions, loading state |
| EmptyState | icon plus title plus description plus action |
| LoadingSkeleton | shaped like the content, with no motion under reduced motion |
| ErrorState | a message plus retry plus `requestId` |
| Toast | success, error, information, four seconds, manual dismissal |
| ConfirmationDialog | title plus description plus a dangerous action in the danger colour |
| FileUploader | drag and drop, progress, a size limit, preview |
| SearchInput | a 300ms delay, clear, the `/` shortcut |
| RichTextEditor | a toolbar, images, links, clean paste, sanitisation on the server |

**The component rule:** a new component joins the library first, and is not written inside a page. A
component that appears twice across two pages is a shared component.

---

## 7. Tables (the most important component in the product)

- Row height 44px (comfortable) or 36px (dense) — a user setting.
- A sticky header while scrolling, and a pinned first column while scrolling horizontally.
- Numbers aligned at `end` in a mono font; text at `start`.
- Row states: hover, selected, new (a light flash once), SLA breached (a thin red side bar).
- Sorting by clicking the header with a clear arrow that mirrors in RTL.
- Multi-select with an action bar above the table.
- Empty: an EmptyState inside the table, not an empty row.
- Loading: a skeleton with the same number of columns.
- On mobile: cards with a title, three key fields and actions, or a scrolling table with the first
  column pinned.

---

## 8. Charts (Recharts)

| Item | Decision |
|------|----------|
| Colours | a series from `--chart-1..8` derived from the primary and the semantic colours |
| Axes | light lines, 12px labels, abbreviated numbers (1.2k) |
| RTL | the time axis from the right, with readable values |
| Tooltip | a small card with the full information, following the cursor |
| States | empty (no data), loading (skeleton), error |
| Accessibility | a visually hidden data table for every chart for screen readers, and colours that do not rely on colour alone |
| Performance | data aggregated on the server, not filtered in the browser |

---

## 9. Forms and validation

- The label is always above the field, bound with `id` (never a placeholder instead of a label).
- Validation on blur and on submit, not on every keystroke.
- The error below the field in the danger colour plus an icon plus text that explains the fix.
- Required fields are marked, and optional ones say "optional".
- The submit button is disabled during the request and shows a loading state.
- Server errors are distributed onto the related fields, with general errors above the form.
- Losing the user's input on an error is forbidden — the form keeps what was typed.
- RTL: fields stack vertically, and everything about direction is logical.

---

## 10. Accessibility (WCAG 2.2 AA)

| Requirement | Implementation |
|-------------|----------------|
| Text contrast | at least 4.5:1 for body text, at least 3:1 for large text and interactive elements |
| Focus | a 2px ring in `--focus-ring` with a 2px offset, visible on every interactive element |
| Keyboard | everything reachable by Tab in a logical order, and `Esc` closes dialogs |
| Screen reader | semantic HTML, `aria-label` on icons, `aria-live` for toasts and errors |
| Forms | `<label for>`, `aria-describedby` for the error, `aria-invalid` |
| Tables | `<th scope>`, `caption`, `aria-sort` |
| Dialogs | `role="dialog"`, `aria-modal`, trapped focus, focus returned on close |
| Skip link | a "skip to content" link at the top of the page |
| Motion | respect `prefers-reduced-motion` |
| Size | touch targets at least 44×44px on mobile |
| Zoom | works at 200% with no content lost |

---

## 11. Copy and tone

- Tone: direct, professional, no exaggeration. "Changes saved", not "Awesome! Saved successfully!".
- Error messages say what happened and what the user should do.
- Arabic: simplified Modern Standard Arabic, no dialect, consistent terminology (ticket, department,
  agent, customer, policy).
- Every string goes through a translation key. A missing key in development is a visible error.
- Key naming: `namespace.resource.action`, such as `tickets.actions.assignToMe`.

---

## 12. The design review checklist (applied to every screen)

1. The five states exist: normal, empty, loading, error, no permission.
2. Arabic and English, light and dark, with nothing broken.
3. 360px with no horizontal overflow.
4. Numbers and technical fields are LTR.
5. Focus is visible and the keyboard path is complete.
6. Every colour comes from a token, and every space from the scale.
7. No hardcoded text inside a component.
8. Every button does something real (PROC-04).
