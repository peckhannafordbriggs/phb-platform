# Analyze: saved chats - captures

2026-12-07. The Analyze tab with the chats panel, captured from a scratch
database on a local dev server. **Every name is invented**: the buildings,
the points, the person and every figure in an answer. The answers were
written into the scratch database by hand for the capture; no model wrote
them.

| File | What it shows |
|---|---|
| `01-panel-new-chat.png` | The panel beside a new chat: the person's chats newest first, each dated simply with its building or project |
| `02-chat-reopened.png` | A chat reopened from the panel, at its newest turn. Opening it made one request, `GET /api/modules/bas/analyze/chats/5`, and nothing else |
| `03-chat-reopened-top.png` | The same chat from its first question: older turns fold only their rows table |
| `04-rename.png` | Rename, in place on the open chat's row |
| `05-delete-confirm.png` | Delete asks first, and says what goes and what stays |
| `06-panel-closed-wide.png` | The panel closed on a wide window; the choice is remembered |
| `07-narrow-panel-closed.png` | An 820 px window: the panel starts closed, and the *Chats* button opens it |
| `08-narrow-panel-open.png` | The same window with the panel open, laid over the conversation |

Known and not changed: at about 820 px the module's tab row and the two
header buttons are wider than the page by about 3 px. The row is the shared
kit's `TabBar`, which every module draws; nothing in this change alters it.

The record is `docs/bas-analyze-chats-verification.md`.
