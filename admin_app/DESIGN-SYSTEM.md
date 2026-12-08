# Shadow console design system

The operator console (`admin_app/`) is where Octagon9 adds client companies, connects their Odoo, watches the link and bills them. This file is the reference for anyone changing its screens. The tokens live in `src/app/globals.css`, the components in `src/components/ui/primitives.tsx`.

Built with the **unslop** skill by Damir Sokolovsky ([@heydamir](https://x.com/heydamir), CC BY 4.0) and Anthropic's **frontend-design** skill.

## Direction

| | |
|---|---|
| Product | Octagon9's console for running Shadow: connect a company's Odoo to the employee app, keep the link healthy, bill it |
| Character | exact, steady, operational |
| World | a switchboard of live links between company Odoo servers and employees' phones, in the mobile app's own navy and cobalt |
| Moments | revenue by client (ranked bars on Overview) and each client's Odoo link (connected, latency, version) |
| Signature | the octagon, for Octagon Nine: every status marker is an 8 px octagon (`.oct`), never a circle or a pill |

## Colour

One neutral ink ramp for every surface; colour is reserved for meaning.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#F4F6F9` | page |
| `--surface` | `#FFFFFF` | cards, tables, inputs |
| `--bg-subtle` | `#F8F9FB` | table header, row hover |
| `--raised` | `#ECEFF4` | plan tags, chips, bar tracks |
| `--line` / `--line-soft` / `--line-strong` | ink at 9 / 6 / 18 % | hairlines, dividers, control borders |
| `--text` / `--text-2` / `--text-3` | `#111827` / `#4B5565` / `#6B7487` | primary, secondary, muted (meta only) |
| `--accent` | `#2563EB` | the app's cobalt: primary button, selection, billed revenue |
| `--accent-ink` | `#1E4BB8` | accent used as text on light surfaces |
| `--pos` `--warn` `--neg` | `#15803D` `#B45309` `#C8312F` | paid/connected, needs a look, unpaid/broken; each has `-soft` and `-line` |
| `--side-*` | navy `#0B0D17` ramp | sidebar and login only |

Rules: no gradients between hues, no glows, no coloured shadows. Shadows are `--shadow-sm` on cards and `--shadow-float` on dialogs.

## Type

IBM Plex Sans for the interface, IBM Plex Mono for figures, codes and slugs (`.mono`, `.num` for tabular figures). Weights 400 and 500, 600 only for rare emphasis. Sentence case everywhere, no uppercase tracked labels, nothing under 12 px.

| Use | Size / line |
|---|---|
| Meta, counts, table headers | 12 / 16 |
| Secondary text | 13 / 20 |
| Body, nav, buttons | 14 / 20 |
| Card titles | 15 |
| Stat figures | 30 / 36 (detail page 22 / 28) |
| Page title | 28 / 32, weight 500 |

## Space, radius, motion

- 4 px grid. Controls 36 tall (32 small), nav rows 36, table cells 12 × 16, card padding 20, page padding 32.
- Radius: tags 6, controls 8, cards 12, dialogs 16.
- One easing curve `--ease` = `cubic-bezier(0.22, 1, 0.36, 1)`; 140 ms for hover and press, 200 ms for menus and dialogs, 360 ms for the single page entrance. Only colour, background, border, opacity and transform animate. The only looping motion is the pulse on a connection that is being checked right now.

## Components

| Component | Notes |
|---|---|
| `DSStatusBadge` | octagon + plain label. Statuses read as: Active, Trial, Payment overdue, Suspended, Cancelled, **Setup pending** (was "draft"). Hover shows what the status means |
| `DSHealthDot` / `HealthCheck` | Connected · 120 ms, Not reachable, Checking |
| `DSRenewalBadge` | date, then "in 3 days" (warn) or "12 days late" (neg) |
| `DSStatCard` / `MiniStat` | a label, a figure, what it compares to. No icons or sparklines |
| `DSTabs` | underlined row, scrolls horizontally on narrow screens |
| `Btn`, `.btn-primary/secondary/ghost` | one primary action per screen |
| `.table-card` + `.table` | the one table style for every list |
| `.next-step` | the single sentence on a client page that says what to do next |

## Copy

- Name things by what the operator sees: "Phones" not "Devices", "Mobile check-in" not "Attendance", "Go-live test" not "Certification", "Employees on the app" not "Registered users".
- Changes say what they compare to. Errors say what happened and what to do. Empty states invite the next action.
- No exclamation marks, no trailing periods on labels and buttons.

## Checklist before shipping a screen

- [ ] Only tokens, no raw hex (SVG attributes may keep a hex from the ramp)
- [ ] Every status uses the octagon marker
- [ ] One primary button
- [ ] Figures in mono with tabular numbers, one money format (`$1,240`)
- [ ] Keyboard focus visible, nothing under 12 px
- [ ] Works at 1100 px and 760 px (grids collapse, sidebar becomes icons under 900 px)
