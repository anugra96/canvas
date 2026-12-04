---
name: canvas-ui
description: Drive the Canvas web app by hand, like a person, to create and edit canvases from scratch. Use when an agent must build or change a canvas through the real UI with Playwright or a browser tool, instead of importing a file or calling the API. Covers Systems (architecture cards and typed lines), API (OpenAPI resources, endpoints, schemas, security; export YAML), and Database (tables, keys, indexes, enums, sample rows with a PostgreSQL or SQLite target; export DDL).
---

# Canvas UI: build by hand

Build canvases through the real UI, one visible action at a time. Every action
uses an accessible role and an exact name or label. Verify each step on the
card before the next one. Never edit stored canvas JSON or call the API to
"help".

## Rules

1. **Target a safe app.** Use an isolated dev server with a temporary data
   directory (below). Do not create, edit, or delete canvases on a shared or
   production instance unless the user says so.
2. **Exact names only.** Always pass `exact: true`. `Add table` also matches
   `Close add table dialog` without it.
3. **Locate by role, label, or card name.** Never by CSS class, position, or
   screenshot coordinates. One exception: a card you just added is selected,
   so open it with `.react-flow__node.selected` before anything changes the selection.
   - Buttons and menu items: `getByRole('button' | 'menuitem', { name, exact: true })`.
   - Text fields and checkboxes: `getByLabel('<label>', { exact: true })`.
   - Selects: `getByRole('combobox', { name: '<label>', exact: true })`. Some
     select labels include their option text, so `getByLabel` misses them.
   - Cards: `getByRole('group', { name: '<Type> <name>', exact: true })`, e.g.
     `System Tasks API`, `Endpoint GET /tasks`, `Table app.task`. Names follow the
     saved fields, so a card's name changes when you rename it.
4. **Open a card editor** by double-clicking the card. For a lane (Schema,
   Resource), double-click its title (`header strong`), not its body: the body
   holds other cards.
5. **Edit, then Done.** Card editors close with `button "Done"`; the Database
   settings dialog closes with `button "Save"`. Read the card afterwards to
   confirm the change.
6. **The form refuses invalid edits silently or with an alert.** After Done,
   check the card. If a change is missing, read `getByRole('alert')` in the
   editor. Never retry blindly.
7. **One canvas, one profile.** The profile (Raw, Systems, API, Database) is
   chosen at creation and cannot change.
8. **Panels cover the toolbar.** Close `Review` (`button "Close review"`) and
   editors (`Done`) before you click the toolbar again. `Escape` does not
   close every editor.

## Start an isolated app

From the repository root:

```bash
DATA=$(mktemp -d) CANVAS_DATA_DIR=$DATA CANVAS_AUTH_MODE=local CANVAS_API_PORT=8788 npm run dev -w api
CANVAS_API_PORT=8788 npm run dev -w web -- --port 5174 --strictPort
```

Open `http://127.0.0.1:5174/`. Wait for `button "New canvas"` before acting:
the first accessibility read after load can be empty.

## Create a canvas

| Step | Action |
| --- | --- |
| 1 | `getByLabel('Canvas type')` → select `database` (or `raw`, `systems`, `api`) |
| 2 | Click `button "New canvas"` |
| 3 | Dialog: fill `getByLabel('Canvas name')`, click `button "Create canvas"` |
| 4 | Wait for the URL `/canvas/<id>` and the empty canvas |

## Toolbar

| Control | Use |
| --- | --- |
| `button "Add"` | Menu of card types for this profile (`menuitem` per type) |
| `button "Display"` | Edge and label visibility presets |
| `button "Export"` | Opens `dialog "Export"` on every profile. Each row names a format, says what it contains, shows `Ready` or `<n> to finish`, and offers `button "Download <format>"` and `button "Copy <format>"` for text formats. Image opens `dialog "Screenshot canvas"`; Canvas file downloads `<title>.canvas` |
| `button "More canvas actions"` | Replan or tidy layout for the profile (then `button "Apply"` in `region "Layout preview"`), `Fit cards to content`, `Zoom to fit`, `Settings` where the profile has it, `Keyboard shortcuts` |
| `button "Database target: No target"` (or `PostgreSQL` / `SQLite`) | Beside the Database profile badge: shows the current target and opens `dialog "Database settings"` when clicked |
| `button "Platform: No platform"` (or `AWS`) | Beside the Systems profile badge: shows the chosen platform and opens `dialog "Systems settings"` when clicked |
| `menuitem "Settings"` | Systems: `dialog "Systems settings"` with `combobox "Platform"` (`Not chosen`, `AWS`) and `checkbox "Ownership checks"`. Database: `dialog "Database settings"` with the target and Database fields |
| `button "Add table here"` | In a Schema lane header: open Add table with that lane's schema filled in |
| `button "Connect"` | Shown when one card is selected (Raw, Systems): click it, then the target card |
| `combobox "Group owner"` | Shown when one group is selected (Systems, Ownership checks on): picks the owning Actor card; `No owner` makes it a plain group |
| `combobox "Runs on"` | In a System editor for kinds `service`, `api`, `worker`, or `job` on an AWS canvas: `ECS Fargate` (`ecs_fargate`) or `Lambda` (`lambda`). Hidden without AWS or for other kinds; absent means ECS Fargate |
| `textbox "Schedule"` | In a System editor for kind `job` on an AWS canvas: a scheduler expression such as `rate(1 day)`, `cron(0 3 * * ? *)`, or `at(...)`. Hidden without AWS or for other kinds |
| `combobox "Endpoint"` | Shown for one selected `uses` line to an API System: picks the endpoint the call uses, or `No endpoint` |
| `button "Create or open API canvas"` | In an API System's editor: creates and links an API canvas, then opens it on the next click |
| `button "Create or open Database canvas"` | In a Database System's editor: creates and links a Database canvas, then opens it on the next click |
| `button "Review: Ready to export"` or `button "Review: <n> to finish"` | Opens the Review checklist, issues, and level readiness; the visible label is the state, the accessible name always starts with `Review:`. Close with `button "Close review"` |
| `button "Show <checklist item>"` | In the Review checklist, on an unfinished item: selects the first card concerned by that item. Done items come last and have no Show button |
| `button "Fix"` | On a Review issue row or an Export blocked row: selects the card or line and opens its editor (the field when the issue names one) |
| `button "More actions for <issue>"` | Secondary issue actions; opens the ignore-reason prompt, then `button "Ignore"` |
| `button "Zoom to fit"` | Fit all cards in view. Use it before double-clicking a card that may be off-screen |
| `button "Undo"`, `button "Redo"` | Undo the last change |

## Editor actions

| Control | Use |
| --- | --- |
| `button "Columns"`, `button "Rows"` | Edit Table tabs. Columns is the default; Rows previews sample and test data. |
| Rows cells | Every cell is one text input: `getByLabel('Sample row 1 <col>')` or `getByLabel('Test row 1 <col>')`. An empty cell is SQL NULL; the placeholder says what fills it. |
| Rows keyboard | In a cell, Tab and Shift+Tab move across cells and rows; Enter and Shift+Enter move down and up; ArrowUp and ArrowDown move rows without adding one. Tab from the last cell adds a row. |
| `button "Add row"`, `button "Generate"` | Rows tab: add a sample (limit 20) or test (limit 1,000) row; its first cell takes focus. Generate fills a valid sample row for the model. |
| `button "Delete sample row 1"`, `button "Delete test row 1"` | Rows tab: remove a saved sample row or a session test row. |
| `button "Paste rows"`, `button "Import rows"` | Rows tab: paste a markdown pipe table, CSV with a header row, or a JSON array. Test data is session-only. |
| `button "Clear"`, `input "Show invalid only"` | Rows tab: clear test data or hide its valid rows. |

## Recipes

Read the recipe for the profile before the first action. Each has a working
reference script that builds a full example by hand and checks the export.

| Profile | Recipe | Reference |
| --- | --- | --- |
| Systems | [recipes/systems.md](recipes/systems.md) | [build-simple-tasks-system.spec.ts](reference/build-simple-tasks-system.spec.ts) |
| API | [recipes/api.md](recipes/api.md) | [build-simple-tasks-api.spec.ts](reference/build-simple-tasks-api.spec.ts) |
| Database | [recipes/database.md](recipes/database.md) | [build-simple-tasks.spec.ts](reference/build-simple-tasks.spec.ts) |

## Verify the result

- **Cards:** read the card text. Table cards list `name type` per column with
  badges `PK`, `FK`, `UQ`, `NULL` (nullable), `IDX` (leads an index).
- **Any profile:** `Export` → `button "Download Canvas file"` saves pending
  edits, then downloads the canvas JSON. Cards: `nodes[].id`, `nodes[].app.entityType`,
  `nodes[].app.fields`. Lines: `edges[].fromNode` and `edges[].toNode` (card ids),
  `edges[].app.relationType`.
- **Database Rows:** open a table, choose the Rows tab, and read `N of M rows valid`.
  Saved sample rows survive Done; test data does not. Renaming or removing a
  column updates or drops its sample key.
- **Exports:** `Export` lists only this profile's formats. API: `button "Download OpenAPI 3.1 YAML"`
  or `"... JSON"`. Database: `button "Download SQL DDL"`, `"... DBML"`, or
  `"... Data dictionary"`; SQL is disabled with `button "Choose a target in Settings"`
  until a target is chosen. Systems with AWS: `button "Download Terraform (AWS)"`
  writes `<title>.tf`; without AWS the row offers `button "Choose AWS in Settings"`.
  Compare by meaning, not text (key order, cast spelling, and quoting may differ).

## Known limits (check before you promise a result)

| Cannot do by hand today | Do instead |
| --- | --- |
| Functions, triggers, policies, grants, views | Only via `Import DDL`; they are kept read-only as Extra DDL |
| Remove the last column of a table | Edit it instead; the form shows "A table needs at least one column." |
| A resource with only some operations | `Add resource` defaults to List, Get, and Create; check Update and Delete when you need them |
| A Systems database used by two systems at one level | Accept the "Unassigned at level" warning |
