# Ekspertiza keyboard shortcuts

Existing shortcuts (unchanged, verified by characterization/golden tests where they affect behavior):

| Shortcut | Action |
| --- | --- |
| `Ctrl+S` | Save current document to history (or save the order when editing a NALOG) |
| `Ctrl+Shift+P` | Export current document as PDF (print route / vector printer) |
| `Ctrl+E` | Export current document as Word (DOCX) |
| `Esc` | Close the active non-mandatory dialog (settings, history, statistics, mail, order chooser, batch export); with no dialog: close document/template menus, or go back from the form to the dashboard |
| `Enter` | In the form: move to the next enabled text field (textareas need `Ctrl+Enter`-style / button; buttons are skipped); in autocomplete lists: confirm the highlighted suggestion; arrows navigate suggestions |

Added in Phase 3 (implemented in `ui/shortcuts.js`; no UI redesign):

| Shortcut | Action |
| --- | --- |
| `Ctrl+Alt+N` | New order (`newNalog()`); from a form it asks for confirmation before replacing the current entry |
| `Ctrl+Alt+F` | Focus dashboard search (`#dq`); from a form it first returns to the dashboard (respecting unsaved NALOG confirmation) |
| `/` | On the dashboard (not while typing): focus search (`#dq`) |
| `Ctrl+Alt+H` | Open Documents/history dialog |
| `Ctrl+Alt+D` | Return to dashboard (uses existing `goDash()` save/confirm behavior) |
| `Ctrl+Alt+O` | Open settings dialog |
| `Ctrl+Alt+1` … `Ctrl+Alt+6` | Jump to form sections: Predmet, Testiranje, Elektrolit, Revers, Nalaz, Fotografije (only sections applicable to the current document type; each uses the existing navigation handler) |

Safety rules:
- New shortcuts are ignored while typing in `input` (text-like), `textarea`, `select` or `contenteditable` fields, so normal typing and AltGr characters are not intercepted.
- Shortcuts are ignored while any modal dialog is open (except `Esc`, which closes the active non-mandatory dialog; the mandatory first-run setup wizard cannot be closed with `Esc`).
- Held keys (`repeat`) are ignored; actions are dispatched once through the existing app functions/buttons (no duplicate listeners).
- Existing inline handlers/characterization behavior remain compatible; tooltips on the relevant buttons show the shortcuts.
