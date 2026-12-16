# Design

Cuppa uses the Poster direction: flat colour, thick ink borders and hard offset shadows. The styles live in `public/style.css`.

## Palette

The palette is four custom properties on `:root`. Every colour in the stylesheet reads from them, so no rule contains a raw hex value.

| Property  | Value     | Use                                      |
| --------- | --------- | ---------------------------------------- |
| `--green` | `#00A446` | Main actions, the host stage             |
| `--cream` | `#FFEEA4` | Panels, inputs, secondary buttons        |
| `--blue`  | `#8EBBDA` | Page background                          |
| `--ink`   | `#111111` | All text, borders, shadows               |

## Contrast rule

All text is ink, or cream on an ink label. Never use white or green text. Measured on this palette, white on green is 3.28:1 and green on cream is 2.82:1, and both fail WCAG AA (4.5:1). Ink on green is 5.75:1, ink on cream and ink on blue are higher, and cream on ink is higher still.

## Poster traits

- The page is blue. Panels and inputs are cream.
- The host stage has a green frame and backdrop with an 8px hard ink shadow. Joiner tiles are cream with 3px ink borders.
- The wordmark is heavy, uppercase, tightly spaced, 44px on desktop and 34px on a phone. In the lobby and the live room it shrinks to a 15px corner mark, because the session name is the headline there.
- The session name is Arial Black at `clamp(28px, 6vw, 56px)` in normal case, wrapping onto as many lines as it needs. Under it, a monospace byline reads "with <host> · N here".
- Buttons have a 3px ink border, square corners, a 4px hard ink shadow and uppercase heavy type. Main actions are green and secondary actions are cream. End session is ink with a cream label so nobody mistakes it for a main action.
- Small status text is uppercase monospace.
- Names on video tiles are at least 14px, bold, normal case, cream on an ink label.
- Video fills its tile with `object-fit: cover`.
- There is no motion. Add a `prefers-reduced-motion` rule if you add any.

## Theming

White-label theming (#88) will let creators swap the palette. Keep colours in the four properties so that work only has to override them.

## Session layout

- The stage holds the host video and, under it, a cream strip with the viewer's controls. It sticks to the top of the viewport while the member grid scrolls. On a desktop it is the right column (about 1.15 times the grid's width). At 700px and below it spans the full width above a three-column grid.
- A joiner's strip holds their own camera tile (120px, 96px on a phone), Cam on/off and Leave on one row. Their own tile is never in the grid and never covers the host. The host's strip holds the invite link, Copy link, Cam, Mic and End session on two rows.
- A member tile's Remove button (host only) shows on hover, on keyboard focus, or after a tap on the tile on touch screens.
- Inputs and buttons are at least 44px tall. `npm run layout` checks the live host and joiner views with 100 members at 1280, 375 and 320px, plus every other screen at 375 and 320px.
