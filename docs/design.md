# Design

Cuppa uses the Poster direction: flat colour, thick ink borders and hard offset shadows. The styles live in `public/style.css`.

## Palette

The palette is six custom properties on `:root`. Every colour in the stylesheet reads from them, so no rule contains a raw hex value. The stylesheet's defaults are Poster.

| Property      | Poster    | Use                                          |
| ------------- | --------- | -------------------------------------------- |
| `--bg`        | `#8EBBDA` | Page background                              |
| `--accent`    | `#00A446` | Main actions, the host stage, the live dot   |
| `--panel`     | `#FFEEA4` | Panels, inputs, secondary buttons, tiles     |
| `--second`    | `#8EBBDA` | The initial circle on a camera-off tile      |
| `--ink`       | `#111111` | Text, borders, shadows                       |
| `--on-accent` | `#111111` | Text on accent buttons                       |

## Theming

A host picks a palette on the go-live form: Poster, Blush, Steel, Oat or a custom pair. A palette is two colours, a background and an accent. `derive()` in `shared/palette.ts` works out the other four and the worst WCAG contrast between any text colour and the surface it sits on. A palette is readable when that is at least 4.5:1. The form refuses an unreadable pair, and so does the server when the host goes live. `client/theme.ts` writes the derived colours onto the document root, for the host and for every joiner, from the lobby on.

Poster was picked by hand before palettes were derived, so `derive()` pins its panel, second, ink and on-accent to the values above.

## Contrast rule

Text is ink on bg, panel or second, panel on an ink label, or on-accent on accent. `derive()` checks all of these, so never put text on a surface it does not check. On Poster, white on green would be 3.28:1 and green on cream 2.82:1, and both fail WCAG AA (4.5:1).

## Poster traits

- The page is the background colour. Panels and inputs are the panel colour.
- The host stage has a green frame and backdrop with an 8px hard ink shadow. Joiner tiles are cream with 3px ink borders.
- The wordmark is heavy, uppercase, tightly spaced, 44px on desktop and 34px on a phone. In the lobby and the live room it shrinks to a 15px corner mark, because the session name is the headline there.
- The session name is Arial Black at `clamp(28px, 6vw, 56px)` in normal case, wrapping onto as many lines as it needs. Under it, a monospace byline reads "with <host> · N here".
- Buttons have a 3px ink border, square corners, a 4px hard ink shadow and uppercase heavy type. Main actions are green and secondary actions are cream. End session is ink with a cream label so nobody mistakes it for a main action.
- Small status text is uppercase monospace.
- Names on video tiles are at least 14px, bold, normal case, cream on an ink label.
- Video fills its tile with `object-fit: cover`.
- There is no motion. Add a `prefers-reduced-motion` rule if you add any.

## Session layout

- The stage holds the host video and, under it, a cream strip with the viewer's controls. It sticks to the top of the viewport while the member grid scrolls. On a desktop it is the right column (about 1.15 times the grid's width). At 700px and below it spans the full width above a three-column grid.
- A joiner's strip holds their own camera tile (120px, 96px on a phone), Cam on/off and Leave on one row. Their own tile is never in the grid and never covers the host. The host's strip holds the invite link, Copy link, Cam, Mic and End session on two rows.
- A member tile's Remove button (host only) shows on hover, on keyboard focus, or after a tap on the tile on touch screens.
- Inputs and buttons are at least 44px tall. `npm run layout` checks the live host and joiner views with 100 members at 1280, 375 and 320px, plus every other screen at 375 and 320px.

## Landing page

`/` is the landing page: `public/index.html`, `public/landing.css` and `client/landing.ts`. The go-live form is at `/host`. `public/host.html` is the app shell for `/host` and for session links.

- Tapping a colour repaints the page with `applyTheme()` and swaps the phone for a real room in that palette. Every section uses the palette properties, so a new section must too.
- The images in `public/landing/` are captures of the real app. After a change to the go-live form, the lobby, the live room or the presets, run `npm run landing-shots`. The camera feeds in them are Unsplash photos of desks, with no faces. Never use a real creator's name or picture.
- Many phones don't have Arial Black, so the landing page falls back to a bundled Archivo Black.
- "Run a free session with me" asks one question at a time, then opens WhatsApp with the answers filled in. The number comes from the `WHATSAPP_NUMBER` secret: digits only, with the country code. Without it, the Worker removes the offer from the page.
- `npm run landing` checks the page at 1280, 375 and 320px.

## Scheduled sessions

The go-live form switches between Go live now and Schedule for later. Scheduling asks for a start up to 60 days ahead, then shows the session name, the start time, the share link and a private host link that carries the host key in its `#host=` fragment. The server keeps only the key's SHA-256 hash, and only a hello with the key can take the session live. The host's browser keeps the key in `localStorage`, under `cuppa.hostKey.<id>`. Opening the host link moves the key there and removes it from the address bar.

A joiner who opens the link early sees the name, the host, the start in their own time zone and how long until it starts, with no Join button. Join appears without a reload when the host goes live. A session more than 24 hours past its start that never went live reads "This session didn't happen."

## Link preview

A session link unfurls as a 1200x630 card in the session's palette: the CUPPA mark top left, a LIVE NOW badge top right (for a scheduled session, the start in the host's time zone, such as STARTS SAT 19 DEC · 3 PM EST), the session name as the headline and "Body double with <host>" under it. The Worker serves `/`, `/host` and `/s/<id>` itself, adds Open Graph tags with HTMLRewriter, and renders the card at `/api/session/<id>/card.png` with satori and resvg. The fonts are Archivo Black and IBM Plex Mono Bold, bundled from `@fontsource`. The headline shrinks with the name's length so 60 characters fit in four lines.

The home page, an ended session and an unknown session use the static brand card, `public/card.png`. A card that fails to render falls back to it too. After changing the brand card, regenerate it with `npm run preview -- --write-brand-card`. `npm run preview` fails while the committed file differs from what the renderer draws.
