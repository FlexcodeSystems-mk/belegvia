# Belegvia brand

Belegvia is the name of the product. "Beleg" is the business document, "via" is the way it takes: written, checked, sent, received, filed.
The promise: every invoice that leaves the tool is checked and correct.

Claim: "E-Rechnungen, die stimmen." In English: "E-invoices that check out."

## Names

- Belegvia: the product
- Belegvia Community: the free, self-hosted edition
- Belegvia Cloud: the hosted edition

Write the name as one word with a capital B in running text. Not "BelegVia", not "Beleg Via", not in capitals. Inside the logo the name is set in lower case.

## Logo

| File | Use |
| --- | --- |
| `logo.svg` | Mark and name on light backgrounds |
| `logo-dark.svg` | Mark and name on dark backgrounds |
| `logo-community.svg`, `logo-community-dark.svg` | The free edition |
| `mark.svg`, `mark-on-dark.svg` | The mark alone: favicon, app icon, small spaces |
| `mark-mono.svg` | One colour, takes the text colour around it |
| `wordmark.svg` | The name alone |
| `app-icon.svg`, `icon-512.png` | App icon on a green tile |
| `social-card.png` | Link preview, 1200 x 630 |

The logo is the name itself: the "v" in "belegvia" is drawn as a check mark, so the word says that every invoice is checked. There is no separate symbol next to the name.
The name is set in Outfit Bold (SIL Open Font License) in lower case and stored as outlines, so no font file is needed. Text is ink (#102033) with a seal green check on light grounds, white with a mint check on dark grounds.
The app icon and favicon show the check alone on a green tile; the mint dot is the start of the way ("via"). The direction was chosen from three explored in Claude Design.

- Keep free space of half the mark's height around the logo.
- Smallest size: 16 px for the mark, 96 px wide for mark and name.
- Do not recolour, stretch, rotate or outline the logo. Do not place it on photos or on colours outside the palette.

## Colours

| Name | Value | Use |
| --- | --- | --- |
| Siegelgrün | `#0F6E6B` | Primary: buttons, links, the mark |
| Siegelgrün dunkel | `#0B5552` | Hover, pressed |
| Mint | `#7FD1C4` | The primary colour on dark backgrounds |
| Grün hell | `#DDEFEC` | Soft fills, selected rows |
| Tinte | `#102033` | Dark surfaces, the name |
| Text | `#1B2430` | Body text |
| Grau | `#5C6B7A` | Secondary text |
| Papier | `#F5F3EE` | Page background |
| Linie | `#E4E1D8` | Borders |
| Stempel | `#E9A23B` | Highlights and marks, never for text |
| Geprüft | `#1F7A46` | A passed check |
| Hinweis | `#8A5A00` | A warning, as text |
| Rotstift | `#9B2C2C` | An error |

White text on Siegelgrün and on Tinte, and Text on Papier, all pass the WCAG AA contrast of 4.5 to 1.
Colour never carries a status alone. A status always has a word or an icon as well.

## Type

- Source Sans 3 for everything: Regular 400, Semibold 600, Bold 700. It ships with the product under the Open Font License.
- Amounts and invoice numbers use tabular figures (`font-variant-numeric: tabular-nums`).
- Headings are Semibold or Bold with slightly tight letter spacing. No capitals for whole headings.

## Shape

- Corner radius 14 px for cards, 10 px for buttons and fields, a quarter of the size for the mark.
- One soft shadow for cards. No gradients on controls.
- Icons are drawn with round line ends, like the check mark.

## Voice

Plain, calm and exact. The tool speaks German with "Sie".

- Say what is wrong and what to do: "Die USt-IdNr. des Kunden fehlt. Bitte beim Kontakt eintragen."
- No alarm and no blame: not "Fehler!" and not "Ungültige Eingabe".
- No jargon where a plain word exists: "prüfen", not "validieren". Standard names stay as they are: XRechnung, ZUGFeRD, EN 16931.
- Short sentences. One thought each. No exclamation marks.
- Never promise what the law decides: "geprüft nach EN 16931", not "rechtssicher".

## Before the name goes public

A web search found no product called Belegvia. That is not a trademark search.
Check the registers of the DPMA and the EUIPO (classes 9 and 42) and the domains before printing or publishing anything.
To change the name later: `src/brand.ts`, `public/index.html`, the logo files and the two readme files.
