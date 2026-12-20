# ADR-019: One token-based design system, light and dark themes

**Date:** 2026-12-21 · **Status:** Accepted

## Context

The portals will grow to dozens of screens, and the product is white-label: it will be
renamed, and each restaurant brings its own colors (spec 7.4). Colors scattered through
pages would make a rebrand, a dark theme or tenant theming a rewrite.

## Decision

- **Tokens in layers** (`apps/web/app/globals.css`): primitives (raw scales), semantic
  tokens (`canvas`, `surface`, `ink`, `accent`, `danger`, ...), and Tailwind utilities
  generated from the semantic tokens. Tailwind's default palette is switched off.
- **Components** in `apps/web/components/ui` (Button, Field, Badge, Card, Avatar, Alert,
  EmptyState, PageHeader, StatCard, ThemeToggle). Pages compose them; they don't restyle them.
- **Guard rails:** ESLint rejects raw palette classes and hex colors in markup.
- **Themes:** light, dark and system. The choice is kept in `localStorage`; an inline
  script sets `<html data-theme>` before first paint (Next.js guide "Preventing flash
  before hydration"). Each semantic token has one light and one dark value.
- **Portal accent:** deep teal ("Ink & Basil"). It's neutral toward restaurant brands, which
  are usually red, orange or yellow, so the admin never looks like one tenant's site, and
  order status colors (amber, green, red) stay distinct from the accent.
- **Contrast:** every text/background pair meets WCAG 2.2 AA in both themes.
- **Product name** comes from `PRODUCT_NAME`, never from code.

Storefronts will fill the same semantic token names from the tenant's published branding,
with contrast checked when branding is saved.

## Consequences

Rebranding the portals means changing the `--accent-*` primitives. A new color need means
a new semantic token with a light and a dark value, not a one-off class.

## Revisit when

Tenant branding (M3+) lands, or a second product surface needs its own token set.
