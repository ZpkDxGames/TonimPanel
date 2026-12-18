# TonimPanel 2.0 — Phase 2 shared primitives

This slice builds on Phase 1's semantic CSS tokens and leaves application layouts, telemetry and daemon contracts unchanged.

| Primitive | Current integration |
|---|---|
| `Select` | Settings, player game rules, Activity filters, Preferences. Custom combobox/listbox with viewport-aware portal, single-character typeahead, arrow/Home/End keyboard navigation and hidden form value where required. Native modal descendants use a manual top-layer popover attached to the dialog, not an inert background portal. |
| `NumberStepper` | Existing integer Settings limits, including guarded bounds, repeat after 350 ms, focusable direct entry and proportional range track. |
| `FileDropzone` | Mods & files. Validates safe .jar filename and nonempty size <= 256 MiB; browsing/dragging selects but never uploads without explicit confirmation. The invisible file input invokes the OS chooser. Existing XHR route sends the file and success requires HTTP 204. |
| `Modal`, `ConfirmDialog`, `Drawer` | Existing management confirmations and JAR inspector retain their exact callbacks and locks; native dialog top layer, explicit focus wrap/restore, cancel-first focus, desktop glass, mobile sheet and scrollable body. |
| `PopupMenu` | Player row actions, with real membership-specific choices and existing confirmation function. |
| `ToastStack` | Existing operation result provider publishes real request outcomes, errors remain until dismissed, success expires after eight seconds of unpaused time (hover/focus/tab visibility pause). |
| `NotificationCenter` | Existing audit endpoint, results/errors remain honest, All/Alerts filters, session-local read IDs only; no daemon unread or notification mutation. |
| `CommandPalette` | Existing navigation shortcut, view/instance results, accent commands, and eligible server-specific restart/stop/kill **review** commands which can only open the existing guarded confirmation. Navigation and expiry clear unconsumed intents. |

Phase 4 will migrate the remaining FleetDeck, History and instance-create native selectors (five JSX occurrences), complete row-action adoption, refine the unsaved-diff presentation and update layouts. Phase 3 will handle the shell/Overview. Browser-native file chooser access remains intentionally available through a hidden input. No new dependencies or external requests were introduced.

Verification: `pnpm typecheck`, `pnpm lint` (existing warnings/infos only), `pnpm test`, `pnpm build --outDir /tmp/tp-v2-phase2-dist`. Local Chromium with the canonical fictional API fixtures exercised 1440×900 and 390×844: custom selector keyboard/typeahead, number increment and existing unsaved state, player contextual menu and Ban confirmation, backup confirmation typed gate+keyboard trapping+mobile docking, invalid/valid JAR selection and inspector, and command palette restart **review** without a power request. A real VPS was neither needed nor contacted.
