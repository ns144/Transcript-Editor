# Web App Style Guide — "Schaber" Design System

> Derived from **https://nikolasschaber.de/** — the personal portfolio of Nikolas Schaber (photographer, filmmaker, developer).
> This guide is written **for AI-assisted development**: when generating code, components, or UI copy with an AI coding assistant, treat the rules below as hard constraints, not suggestions. Reference this file in your AI system prompt / rules file (e.g. `CLAUDE.md`, `.cursorrules`, `.github/copilot-instructions.md`).

---

## 1. Design Principles

1. **Minimal & editorial.** Content first. Huge use of whitespace, no decorative clutter.
2. **Two fonts only.** A high-contrast serif for headings, a monospace for everything else. Never add a third typeface.
3. **Soft off-white, not pure white.** The background has a subtle green tint (`#FBFEFB`); pure `#FFFFFF` is not used.
4. **Dark, near-black cards.** Media/feature cards are almost black (`#05050A`) with monospace white titles.
5. **One accent color.** A muted sage/slate-teal (`#819191`) for accents, links-hover, and secondary headings. No rainbow palettes, no gradients.
6. **Light/Dark mode** is a first-class requirement (site uses `data-theme` on `<html>`).

---

## 2. Fonts

### 2.1 Typefaces (Google Fonts)

| Role | Family | Weights used | Load snippet |
|---|---|---|---|
| **Headings / display** | **Playfair Display** (serif) | 400–900 (variable), 700 for H1 | `https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400..900;1,400..900&display=swap` |
| **Body, UI, nav, labels, code, captions** | **IBM Plex Mono** (monospace) | 400, 500, 600, 700 + italics 400, 600 | `https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:ital,wght@0,400;0,500;0,600;0,700;1,400;1,600&display=swap` |

Fallback stacks:

```css
--font-serif: "Playfair Display", Georgia, serif;
--font-mono:  "IBM Plex Mono", "Courier New", monospace;
--font-sans:  Karla, ui-sans-serif, system-ui, sans-serif; /* fallback only */
```

### 2.2 Type Scale & Usage Rules

- **H1 (hero name):** Playfair Display, 700, ~35px mobile / scales up on desktop, line-height ≈ 1.5, color `text-base`.
- **Section headings / blog titles:** Playfair Display 700. On blog/article lists the heading is rendered in the **accent color** `#819191`, not `text-base`.
- **Body text, buttons, nav, meta, timestamps, form labels, code:** IBM Plex Mono 400. `code`, `kbd`, `pre`, `samp` all use IBM Plex Mono.
- **Eyebrow text** (e.g. "Hey, ich bin"): IBM Plex Mono 400, regular case, above the serif heading.
- **Dates/meta rows:** monospace, italic-friendly, e.g. `Oct 11, 2024 | 05:20 AM` with a small calendar icon prefix.
- **Link arrows:** appended as a text glyph `→`, not an icon component (e.g. "Weitere Coding Artikel →").
- Never use `text-transform: uppercase` + wide letter-spacing on body text — it's not part of this system.

---

## 3. Logo

- **File:** `assets/logo.svg` (doubles as `favicon.svg`), `viewBox="0 0 320 320"`.
- **Description:** an abstract, angular double-stroke mark resembling a **zigzag lightning bolt / stylized "N"** — two sharp diagonal slashes meeting in a chevron. Hand-drawn path style, not geometric.
- **Fill:** white (`#FFF`) with a 1.4px white stroke.
- **Theming:** the source logo is white; in **light mode it is inverted via CSS**: `html[data-theme=light] #header-logo { filter: invert(1); }` so it appears near-black on the light background.
- **Placement:** fixed top-left in the header; ~2rem tall. The logo never gets a background chip, border, or shadow.
- **AI rule:** do not regenerate, redesign, "improve", or auto-generate this logo. Always reference the existing SVG asset. If a wordmark is needed, set "Nikolas Schaber" in **Playfair Display 700** next to the mark — never in a monospace or sans-serif logotype style.

---

## 4. Icons

The site uses a deliberately small, mixed icon vocabulary:

| Icon set | Style | Used for | How |
|---|---|---|---|
| **Font Awesome (Solid)** | filled, chunky | large decorative skill/portfolio icons (camera, play ▶, keyboard), arrow-down | inline SVG, `viewBox="0 0 512 512"` / `448 512`, `fill="currentColor"` |
| **Tabler Icons** | 24×24 stroke, round caps/joins, ~2px stroke | UI + footer icons: hamburger menu, calendar, sun/moon, Instagram, LinkedIn, GitHub, mail, layout/grid icons (`class="icon-tabler"`) | inline SVG copied from [tabler.io/icons](https://tabler.io/icons) |
| **Text glyphs** | — | arrows (`→`, `↓`), separators (`|`) | plain characters in IBM Plex Mono |

Icon rules:

- Icons are **monochrome**, inheriting `currentColor` — they take `text-base` or `accent`.
- No colored icons, no icon backgrounds/pills, no gradients on icons.
- Icon sizing follows the layout scale: small UI icons `h-6 w-6` / `h-10 w-10`; decorative hero icons `h-12 w-12` up to `h-32 w-32`.
- Stroke icons and filled icons are **not mixed within the same component row** (footer social row = Tabler; hero row = Font Awesome solid).
- The theme toggle uses a hand-inlined **sun SVG / moon SVG pair** toggled purely by CSS (`html[data-theme=dark] #moon-svg { display:none }`).
- Hamburger menu icon is a custom 3-line SVG (stroke `currentColor`, round caps).

### 4.1 ⚠️ Explicitly forbidden: "typical AI icons" and AI-style aesthetics

**Do NOT use the iconography that AI tools default to.** When generating UI, avoid:

- ✨ **Sparkle / stars / "magic wand" icons** — the single most common AI-generated cliché for anything labeled AI.
- 🤖 **Robot faces, brain outlines, circuit-board hearts** or any generic "AI" pictogram.
- Glow effects, neon halos, or gradient-filled icons.
- Emoji used as interface icons (🚀 ⚡ 💡 🎯 ✅) inside buttons, headings, or nav.
- The purple/blue "AI gradient" visual language (indigo→violet→cyan).
- Over-decorated, multi-color icon sets where this system uses only 1–2 color monochrome icons.

If a feature genuinely needs an "AI" affordance, use a **plain Tabler stroke icon** (e.g. a simple message, chip, or wand-free abstract shape) in `currentColor`, sized like every other UI icon. When in doubt: **no icon at all** — the site's aesthetic prefers typography and whitespace.

---

## 5. Color Tokens

Defined as CSS custom properties (RGB triplets for Tailwind `rgb(var(--x) / <alpha-value>)` usage) and switched via `html[data-theme]`.

### 5.1 Light theme (default)

| Token | Value | Usage |
|---|---|---|
| `--color-fill` | `rgb(251, 254, 251)` `#FBFEFB` | page background (soft green-tinted white) |
| `--color-text-base` | `rgb(40, 39, 40)` `#282728` | primary text, headings, icons |
| `--color-accent` | `rgb(129, 145, 145)` `#819191` | hover states, blog/article headings, links (`hover:text-skin-accent`) |
| `--color-card` | `rgb(209, 225, 225)` `#D1E1E1` | light card surfaces |
| `--color-card-dark` | `rgb(5, 5, 10)` `#05050A` | media/video/project cards, near-black |
| `--color-card-muted` | `rgb(205, 205, 205)` `#CDCDCD` | muted surfaces, image placeholders |
| `--color-coding` | `rgb(241, 244, 241)` `#F1F4F1` | code-section background |
| `--color-border` | `rgb(236, 233, 233)` `#ECE9E9` | hairline dividers, borders |

### 5.2 Dark theme (`html[data-theme=dark]`)

| Token | Value |
|---|---|
| `--color-fill` | `rgb(15, 15, 20)` `#0F0F14` |
| `--color-text-base` | `rgb(230, 230, 230)` `#E6E6E6` |
| `--color-accent` | `rgb(255, 255, 255)` `#FFFFFF` |
| `--color-card` | `rgb(129, 145, 145)` `#819191` |
| `--color-card-dark` | `rgb(5, 5, 10)` `#05050A` |
| `--color-card-muted` | `rgb(89, 107, 129)` `#596B81` |
| `--color-coding` | `rgb(5, 5, 10)` `#05050A` |
| `--color-border` | `rgb(59, 70, 85)` `#3B4655` |

### 5.3 Color rules for AI-generated code

- Always reference **tokens**, never hard-coded hex values, and never introduce new hues.
- Semi-transparent variants exist on the site: `rgb(251 254 251 / 0.9)` (header), `rgb(5 5 10 / 0.5)` (overlays), `rgb(5 5 10 / 0.1)` (shadows/tints).
- No brand-blue, no Material defaults, no Tailwind default `blue-500`/`indigo-500` for interactive states — interactive states use **accent**.

---

## 6. Components & Layout Patterns

- **Header:** fixed, translucent (`fill @ 90%` + blur), logo left, hamburger menu right (mobile-first, collapsible nav with anchor links to `#photography`, `#videography`, `#coding`).
- **Cards:** rounded corners (Tailwind `rounded-*`), media cards are `card-dark` with an overlaid centered **play button** (Font Awesome solid triangle, white) and bottom-left monospace title + muted description.
- **Lists/articles:** serif heading in accent color → monospace excerpt → monospace date row with Tabler calendar icon → hairline `--color-border` divider between items.
- **Dividers:** 1px `--color-border`, no heavy rules.
- **Footer:** centered Tabler social icons (Instagram, LinkedIn, GitHub, mail) + monospace copyright (`Copyright © YYYY / All rights reserved.`).
- **Scrollbar (custom):** 8px, transparent track, `rgb(99 99 99 / 0.54)` thumb, fully rounded (`border-radius: 9999px`).
- **Spacing/layout:** Tailwind utility classes; mobile-first responsive breakpoints (`sm:`, `lg:`); generous vertical section margins.

---

## 7. Tech Stack & Conventions

- **Framework:** Astro (static-first), Tailwind CSS utilities, vanilla TS/JS for theme toggle.
- **Theming:** `data-theme="light|dark"` attribute on `<html>`; CSS variables per theme; icons/`#header-logo` swapped via CSS selectors.
- **Fonts:** loaded async via Google Fonts `<link>` with `display=swap` + `preconnect`.
- **Accessibility:** icons are decorative → `aria-hidden="true"`; icon-only links get descriptive text (`Nikolas Schaber on Instagram`) or `aria-label`.

---

## 8. Rules for AI Code Generation (summary checklist)

When you (the AI assistant) generate UI for this design system:

1. ✅ Playfair Display for headings, IBM Plex Mono for everything else. Two fonts max.
2. ✅ Use the CSS color tokens from §5. No new colors, no gradients, no purple/indigo.
3. ✅ Monochrome icons only, from **Tabler (stroke UI)** or **Font Awesome Solid (decorative)**; `currentColor` only.
4. ❌ **No typical AI icons**: no sparkles ✨, no robots, no glow/halo icons, no emoji-as-icons, no "AI gradient" styling.
5. ❌ Don't redesign or regenerate the zigzag logo; reference `assets/logo.svg` and use the `filter: invert(1)` light-mode trick.
6. ❌ No heavy shadows, glassmorphism, or 3D effects — flat surfaces, hairline borders.
7. ✅ Support both light and dark themes via `data-theme`.
8. ✅ Arrows as text `→`; dates as `Mon DD, YYYY | HH:MM AM` in monospace.
9. ✅ Rounded media cards on `#05050A` with white play buttons for video content.
10. ✅ Whitespace over decoration — if in doubt, remove an element.
