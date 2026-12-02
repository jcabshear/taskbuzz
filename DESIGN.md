# Design

## Identity

The bee stands for coordination: one signal, many workers, a fast answer. The mark is a bee seen from
above inside a honeycomb cell — three shapes on a 32-unit grid, legible at 16px
(`src/web/ui/Logo.tsx`, `public/favicon.svg`). No previous TaskBuzz logo was available in the repository,
so this is a new mark that keeps the bee and the honey colour. The hexagon recurs quietly: empty-state
icons, numbered steps, the success tick, a faint honeycomb texture on brand panels.

Tone: capable and calm. No mascots, no emoji, no exclamation-mark copy.

## Tokens (`src/web/styles.css`)

| Token | Value | Use |
|---|---|---|
| `honey-400` | `#F5B82E` | Primary actions, brand, selected-nav tint. **Never as text on white** |
| `honey-700 / 800` | `#8A560A` / `#6B430D` | Honey-coloured text (AA on white and on `honey-50`) |
| `ink` | `#18181B` | Primary text; always the text colour on honey |
| `muted` | `#71717A` | Secondary text |
| `canvas` / `surface` / `line` | `#F8F9FB` / `#FFFFFF` / `#E4E4E7` | Background, cards, borders |
| `success` / `warning` / `danger` / `info` | `#15803D` / `#B45309` / `#DC2626` / `#1D4ED8` | Status only. Warning text is darkened from the brief's `#D97706` to pass AA |

Type: Inter Variable, self-hosted (no third-party font request). App body 15px; inputs 16px on phones so
iOS does not zoom. In-app headings stay small (20–22px page titles); the marketing site uses 40–64px.
Radius 6/8/12/16. Shadows are barely there; borders do the structural work. No gradients.

## Principles

1. **One primary action per screen**, in honey. Everything else is neutral.
2. **Status is a badge, never colour alone** — every badge carries a label, most a dot.
3. **Progressive disclosure.** The job composer shows five things; the rest is behind four labelled
   disclosures. Creating a simple job never looks complicated.
4. **Say what will happen before it happens.** The send panel shows who gets the text, who does not and
   why, the exact text, the segment count and an estimate, before the button is pressed.
5. **Mobile is designed, not shrunk.** Tables become cards, the calendar becomes an agenda, the inbox shows
   list *or* thread, navigation becomes a tab bar with Create in the middle.
6. **Empty, loading and error states are part of the design.** Skeletons for lists, a bee loader for whole
   pages, inline retry on errors, toasts for confirmations.

## The contractor job page

The most important screen. Organization-branded header (their accent colour and logo, with text colour
chosen by contrast), "Sent with TaskBuzz" in the footer. Facts as a short definition list with icons. A
fixed, opaque action bar in thumb reach with one large primary button. Accepting takes two deliberate taps
(Accept → "Yes, accept"), which also guards against link scanners and pocket taps. Every state has its own
plain-language panel: yours, filled (with backup option), changed (please reconfirm), canceled, expired,
link invalid.

## Organization branding

Organizations choose an accent colour and logo. The accent is applied to contractor-facing headers and
primary buttons; text on it is black or white, whichever contrasts more, and the server rejects a colour
where neither reaches 4.5:1. TaskBuzz honey remains on the business's own primary actions so the app keeps
one identity.

## Motion

| Where | What | How |
|---|---|---|
| Route change | 280ms rise-and-fade of content | CSS |
| Modals / sheets | Fade backdrop, sheet rises | CSS |
| Loading | The bee hovers, wings flick | SVG + CSS |
| Job sent | Signal ring pulses from the bee | CSS |
| Job accepted | Tick draws itself inside a hexagon | SVG stroke animation |
| Marketing hero | Five-phase loop: compose → send → delivered → accepted → filled | React state + CSS/SVG |
| Buttons | 2% press scale | CSS |

All of it is CSS/SVG: no animation library, no video, no Lottie. Nothing delays content, there is no
intro to sit through, and `prefers-reduced-motion` removes every animation (the hero renders its final
state). A browser test asserts no animation runs under that preference.

## Accessibility

Semantic landmarks and a skip link; visible focus rings; labelled controls (`Field` wires label, hint and
error); modals trap focus, close on Escape and restore focus; menus close on outside click and Escape;
`aria-live` on toasts and state changes; 44px minimum targets on contractor pages; text contrast AA.
**Not yet done:** a formal WCAG audit and screen-reader pass (ROADMAP.md).

## Creative assets and fal.ai

Budget authorised: $0.50. **Spent: $0.00.** See COSTS.md for the reasoning. All brand assets are
hand-authored SVG/CSS in the repository; `public/og.png` and `public/apple-touch-icon.png` were rendered
from that same SVG.
