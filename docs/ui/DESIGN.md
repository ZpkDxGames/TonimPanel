# TonimPanel Studio design system

The operator should be able to find the affected server, tell how fresh its readings are and reach the next safe action at a glance. Overview puts the proxy and backends together. Console gives its space to the stream, with a persistent command target below it. Restore gives priority to the safety checks.

## Color and elevation

Use the variables in `apps/web/src/styles/tokens.css`. System theme follows the browser until a manual preference overrides it. The display provider sets `data-color-mode` on the document and the resolved `data-theme` on the application root. The terminal retains a dark background in both themes.

| Token | Dark | Light |
| --- | --- | --- |
| `--surface-0` | `oklch(0.13 0.008 255)` | `oklch(0.972 0.003 255)` |
| `--surface-1` | `oklch(0.165 0.009 255)` | `oklch(0.998 0.001 255)` |
| `--surface-2` | `oklch(0.205 0.01 255)` | `oklch(0.942 0.005 255)` |
| `--surface-3` | `oklch(0.245 0.011 255)` | `oklch(1 0 0)` |
| `--surface-console` | `oklch(0.105 0.007 255)` | `oklch(0.14 0.008 255)` |
| `--border-subtle` | `oklch(1 0 0 / 0.07)` | `oklch(0.18 0.01 255 / 0.08)` |
| `--border-default` | `oklch(1 0 0 / 0.12)` | `oklch(0.18 0.01 255 / 0.14)` |
| `--border-strong` | `oklch(1 0 0 / 0.22)` | `oklch(0.18 0.01 255 / 0.26)` |
| `--highlight-top` | `oklch(1 0 0 / 0.06)` | `oklch(1 0 0 / 0.8)` |
| `--text-primary` | `oklch(0.95 0.005 255)` | `oklch(0.17 0.01 255)` |
| `--text-secondary` | `oklch(0.74 0.01 255)` | `oklch(0.38 0.012 255)` |
| `--text-muted` | `oklch(0.58 0.012 255)` | `oklch(0.5 0.012 255)` |
| `--text-disabled` | `oklch(0.42 0.008 255)` | `oklch(0.68 0.008 255)` |
| `--accent` | `oklch(0.68 0.155 238)` | `oklch(0.49 0.165 242)` |
| `--accent-hover` | `oklch(0.74 0.155 238)` | `oklch(0.43 0.165 242)` |
| `--accent-fg` | `oklch(0.13 0.01 255)` | `oklch(0.99 0 0)` |
| `--accent-subtle` | `oklch(0.68 0.155 238 / 0.14)` | `oklch(0.49 0.165 242 / 0.1)` |
| `--accent-glow` | `oklch(0.68 0.155 238 / 0.28)` | `oklch(0.49 0.165 242 / 0.22)` |
| `--status-running` | `oklch(0.73 0.165 152)` | `oklch(0.48 0.155 152)` |
| `--status-starting` | `oklch(0.73 0.13 215)` | `oklch(0.48 0.135 220)` |
| `--status-stopping` | `oklch(0.77 0.155 78)` | `oklch(0.55 0.155 72)` |
| `--status-warning` | `oklch(0.79 0.16 82)` | `oklch(0.56 0.16 74)` |
| `--status-crashed` | `oklch(0.65 0.2 25)` | `oklch(0.51 0.195 25)` |
| `--status-offline` | `oklch(0.58 0.012 255)` | `oklch(0.48 0.012 255)` |
| `--viz-1` | `oklch(0.68 0.155 238)` | `oklch(0.5 0.16 240)` |
| `--viz-2` | `oklch(0.73 0.16 155)` | `oklch(0.5 0.15 155)` |
| `--viz-3` | `oklch(0.78 0.155 78)` | `oklch(0.58 0.155 72)` |
| `--viz-4` | `oklch(0.69 0.175 30)` | `oklch(0.54 0.175 28)` |
| `--viz-5` | `oklch(0.74 0.125 190)` | `oklch(0.5 0.125 192)` |
| `--viz-6` | `oklch(0.7 0.145 335)` | `oklch(0.52 0.145 335)` |

Use primary and secondary text for normal reading. Reserve muted colors for decoration. Pair state colors with labels or icons. On light surfaces, use the darker `--warn` text alias at `oklch(0.48 0.13 70)`. Use the six visualization colors for categories. The ascending load ramp uses `oklch(0.55 0.11 238)`, `oklch(0.73 0.15 155)`, `oklch(0.78 0.16 78)` and `oklch(0.65 0.2 25)`.

| Level | Use | Treatment |
| --- | --- | --- |
| 0 | Canvas | Neutral base with 3% dot texture |
| 1 | Sidebar, cards | Hairline border, top inset highlight and 0 4px 12px shadow at 5% black |
| 2 | Inputs and hover | Elevated solid fill and stronger border |
| 3 | Menus, sheets and palette | Opaque fallback, overlay shadow, 58% black scrim for modal layers |

Keep blur on overlays. Use the accent for focus, selection and primary actions. Keep critical warnings visible independently of hover. The focus token uses concentric 2px surface and 4px accent shadows. The default keyboard outline is 2px with a 2px offset.

## Type, rhythm and density

Inter variable is the interface face. JetBrains Mono identifies logs, code, paths and timestamps. Both are local with swap display. Use lining tabular digits for changing values and keep units alongside their values.

| Role | Size / line height in px |
| --- | --- |
| Shortcuts | 11 / 16 |
| Metadata, compact logs | 12 / 18 |
| Compact body, normal logs | 13 / 20 |
| Comfortable body | 14 / 20 |
| Card title | 16 / 24 |
| Page title | 20 / 28 |
| Primary value | 28 / 34 |

- Space on a 4px base with 2, 4, 6, 8, 12, 16, 20, 24, 32, 40 and 48px steps.
- Corner radii progress from 4 to 6, 8 and 12px. Reserve 9999px for pills.
- The stacking order is base 0, sticky 20, header 30, drawer 40, modal 50, palette 60 and toast 70. Native dialogs also use the browser top layer.
- Comfortable mode uses 40px controls, 20px padding and 48px rows. Compact mode uses 32px, 12px and 40px respectively. Aim for at least 44px touch targets in either mode. Persist only the display choices in the display provider.

## Navigation and controls

Use a 240px desktop sidebar or its 64px rail. Below 768px use a bottom bar with safe-area padding. Keep secondary routes in More. On narrow screens stack topology cards, keep filters horizontally reachable and preserve the command bar.

Use the typed exports from `apps/web/src/ui/index.tsx`. The project uses native controls, its existing modal, drawer and menus, and TanStack Virtual. Name icon controls explicitly, retain visible focus and restore it on dismissal. Use Ctrl or Command + K to find an instance or action. Shortcuts open the same reviews as direct controls.

- Keep the OTP as one autofill-compatible input with six visible slots. Submit credentials together only after the final step.
- Use inline confirmation for player moderation and upload cancellation. Name the exact target in power, revoke and file dialogs. Require an offline reading and exact case-sensitive name to restore a world.
- Keep unknown readings distinct from zero. When a sample is stale, communicate the connection state and prevent commands. Keep history gaps visible.
- Provide meaningful empty states and recovery actions. Avoid generic labels for destructive actions, remote avatars and invented progress.

## Motion

The timing source is `apps/web/src/motion/tokens.ts`. Micro feedback takes 120ms, ordinary transitions 200ms, emphasis 320ms and route changes 500ms. Use ease-out (0.16, 1, 0.3, 1), ease-in (0.7, 0, 0.84, 0) or ease-in-out (0.65, 0, 0.35, 1).

Use layout spring stiffness 420, damping 34 and mass 0.9. Overlay values are 360, 30 and 1. Native Web Animations samples the damped response. Limit page movement to 6px and stagger at most eight initial items by 30ms. Favor transform and opacity. Keep virtual console rows static and chart series animation disabled during updates. Under reduced motion, disable pulses, movement and rolling digits. Keep fades at or below 120ms.

See DECISIONS.md for implementation choices and VERIFICATION.md for measured coverage.
