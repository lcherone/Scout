# Scout branding and UI direction

Scout should look like a polished developer tool rather than an admin dashboard.

## Brand character

- dark;
- technical;
- precise;
- compact;
- vibrant without becoming neon-heavy everywhere;
- confident rather than playful/cartoonish;
- generous empty space on the landing page;
- information-dense only after the user asks for something.

The compass/navigation mark represents Scout finding and routing context.

## Supplied assets

```text
assets/scout-logo.png
assets/scout-icon.png
assets/scout-readme-banner.png
assets/favicon.ico
assets/favicon-16.png
assets/favicon-32.png
assets/favicon-48.png
assets/favicon-64.png
assets/favicon-128.png
assets/favicon-256.png
assets/favicon-512.png
assets/apple-touch-icon.png
```

Use the icon alone on the landing page and compact application navigation.

Use the full logo where a wordmark is useful.

Use the README banner at the top of the GitHub README.

## Default dark palette

The current prototype is a strong starting point:

```css
:root {
    --bg: #090b10;
    --surface: #0f1219;
    --surface-2: #141821;
    --surface-3: #191e29;
    --border: #242a36;
    --border-strong: #333b4d;

    --text: #f4f6fb;
    --muted: #929aa9;
    --muted-2: #687181;

    --accent: #8f84ff;
    --accent-soft: #1b1835;
    --cyan: #35d9ff;
    --teal: #25e0b2;
    --blue: #4c9dff;
    --violet: #7e46ff;

    --success: #69ddb1;
    --success-soft: #10251d;
    --warning: #f3c777;
    --danger: #f0747f;
}
```

Use gradients sparingly for brand moments:

```css
--brand-gradient: linear-gradient(135deg, #25e0b2 0%, #35d9ff 35%, #4c79ff 68%, #7e46ff 100%);
```

Do not use the full gradient on every control.

The logo and key highlight states can carry the vibrancy while normal UI remains restrained.

## Typography

Use the local/system font stack initially:

```css
font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
```

Do not add a remote font dependency.

Monospace/code:

```css
font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
```

## Layout principles

Landing:

- no full header;
- centred icon;
- centred primary question;
- large prompt composer;
- understated examples/counters;
- full-page navigation links in the footer;
- tiny integration health status below the links.

Result/detail screens:

- compact top navigation;
- strong content hierarchy;
- cards should be subtle, not floating dashboard tiles everywhere;
- breadcrumbs on drill-down pages;
- restrained borders instead of heavy shadows;
- one primary action per region.

## Theme readiness

All components must use semantic variables.

A future light/custom theme should be possible with:

```html
<html data-theme="light">
```

and a token override.

Do not build a theme editor in the initial version.
