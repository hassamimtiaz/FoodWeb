# Design system

One set of tokens and components for the product's portals (restaurant admin, platform
admin). Change a token once and every screen follows, in both themes.

## Layers

| Layer | Where | Example | Who uses it |
|---|---|---|---|
| 1. Primitives | `app/globals.css`, first `:root` block | `--accent-700: #0f766e` | Only the semantic layer |
| 2. Semantic tokens | `app/globals.css`, light `:root` and `[data-theme="dark"]` | `--accent`, `--ink-muted`, `--danger-soft` | Tailwind theme, rare inline styles |
| 3. Utilities | `@theme inline` in `app/globals.css` | `bg-accent`, `text-ink-muted`, `border-line` | Components |
| 4. Components | `components/ui/*` | `Button`, `Badge`, `Card` | Pages |

- **Rebrand the portals:** change the `--accent-*` primitives.
- **Change what a role looks like** (e.g. muted text, borders): change the semantic token,
  in the light block and the dark block.
- **Change a component everywhere:** edit it here; pages don't restyle components.

## Tokens

| Token | Use |
|---|---|
| `canvas` | Page background |
| `surface` | Cards, sidebar, inputs |
| `subtle` | Table headers, quiet fills, segmented controls |
| `hover` | Hover overlay on rows and ghost buttons |
| `backdrop` | Dimmed page behind a dialog |
| `line`, `line-strong` | Borders: default, and inputs/hovered cards |
| `ink`, `ink-muted`, `ink-faint` | Text: primary, secondary, tertiary (placeholders, captions) |
| `accent`, `accent-hover`, `accent-fg` | Primary actions; `accent-fg` is text on `accent` |
| `accent-soft`, `accent-soft-fg` | Selected nav item, accent badges |
| `success`, `warning`, `danger` (+ `-soft`) | Status text/icons on their soft backgrounds |
| `panel`, `panel-fg`, `panel-muted`, `panel-line` | Dark showcase panel (sign-in) |
| `--tone-1` … `--tone-6` (`-bg`, `-fg`) | Avatar tints |
| `rounded-control`, `rounded-card` | Radius for controls and cards |
| `shadow-card`, `shadow-pop` | Resting and raised elevation |

All text/background pairs meet WCAG 2.2 AA (4.5:1) in both themes; the ratios are noted
beside the tokens in `globals.css`. Check new pairs before adding them.

## Rules

1. **No raw colors.** Tailwind's default palette is switched off, and ESLint rejects
   palette classes (`bg-red-500`, `text-white`) and hex colors in markup.
2. **No `dark:` variants.** Semantic tokens already switch with the theme. If something
   needs a different value in dark mode, it needs a token.
3. **Pages compose components.** Add a variant to a component rather than restyling it in
   a page. A new pattern used twice becomes a component.
4. **Status never relies on color alone.** Badges carry a label, and `dot` for scanning.
5. **Product name from config.** `ProductMark` takes `PRODUCT_NAME`; never write a brand
   into code.

## Dialogs

`Dialog` wraps the native `<dialog>`: focus stays inside, Esc and the backdrop close it,
focus returns to the button that opened it. Use it for confirmations of sensitive actions
(spec 13.1); put the form inside and keep the destructive button last, `variant="danger"`.

## Forms

`Field`, `SelectField`, `TextAreaField`, `CheckboxField` and `RadioField` wrap native controls
in their label, so they need no ids. Put a group of `RadioField`s with one `name` in a
`<fieldset>` with a `<legend>` that asks the question. `ColorField` is a hex text box with the browser's colour picker
beside it (outside the label, so the text box's name is just the label). Pass `error` to show a message and mark the control invalid.
A form whose `<select>` is controlled must not use `<form action>`: React resets the form
after the action and the select shows a different option than its state. Submit with
`onSubmit` and `startTransition` instead (see the menu item form).

## Themes

Light, dark or system, chosen with `ThemeToggle` and stored in `localStorage` (`theme`).
`ThemeScript` (root layout, `<head>`) sets `<html data-theme>` before first paint and
follows OS changes in system mode.

## Storefronts

Restaurant storefronts (later milestones) use the same semantic token names, filled from
the tenant's published branding (spec 7.4) on the storefront's root element, with contrast
validated when branding is saved. Admin components then render in the restaurant's colors
without changes. `themeTokens()` in `@repo/core/branding-theme` builds those tokens from a
validated theme; the branding preview in Settings already uses it. Brand colours arrive as
data, never as literals in code, so the colour lint still applies.

The storefront's own pieces live in `app/_storefront/` (offer bar, header, hero, info strip with
the pickup/delivery switch and hours dialog, category tiles, shelves, menu with search and
category tabs, item cards with badges and one-tap add, item sheet, "Order again", cart panel
with suggestions, cart bar, footer). Use `brandButton()` from
`app/_storefront/brand-button.ts` for storefront buttons: it uses the brand tokens only, and
its alignment, padding and corners give way to ones passed in `className` (`cn` only joins
classes, it doesn't resolve conflicts). `kind: "onPanel"` is for buttons on the dark brand bar.
Corners follow the brand with `rounded-(--brand-radius)`. Storefront icons: `BagIcon`,
`ClockIcon`, `MapPinIcon`, `PhoneIcon`, `ChatIcon`, `SearchIcon`, `MinusIcon`, `ScooterIcon`,
`ArrowRightIcon`, `RotateIcon`, the badge icons `SparkleIcon`, `StarIcon`, `FlameIcon`, `TagIcon`,
`LeafIcon`, the outline social icons `InstagramIcon`, `FacebookIcon`, `TikTokIcon`, and
`WhatsAppIcon` (the filled WhatsApp glyph, still coloured by text colour). The banner carousel uses `PauseIcon` and `PlayIcon`;
the admin banner list uses `ImageIcon` and `TrashIcon`.

### Image uploads with cropping

`ImageUploadField` (`app/admin/_components/`) takes an optional `crop` (`CropOptions`): a
chosen file opens `ImageCropper` first, and only the cropped part (drawn on a canvas, PNG
for logos, JPEG for photos) is uploaded. The server still checks and re-encodes every upload
(ADR-021). Item photos crop to a square, logos to any shape, square or wide, cover photos to
a 2:1 banner at least 800 pixels wide.
