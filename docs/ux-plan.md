# UX plan: easier to use, same power

Status: Plan (2026-11-30), executing in waves. Evidence: `docs/audits/2026-11-30-ux-evidence.md`
(71 steps, 404 clicks across six journeys) and `docs/audits/2026-11-30-architecture-audit.md`.
Extends `ui-simplification.md` (one row of chrome, one command list). Infrastructure export:
`infra-export.md`.

## What users came to do

```text
Sketch ──► Refine ──► Get feedback ──► Fix until ready ──► Export to build it
Systems    API, DB    Review           Fix actions          Terraform, OpenAPI, DDL, DBML, docs
```

The audit shows the first two steps work. The loop breaks at the last three: Review says "Valid"
for unfinished designs, issues do not lead to their fix, Database has no Review at all, and exports
are scattered and thin.

## Principles (every work order follows these)

1. **Same shell everywhere.** Every canvas type has the same top-row commands in the same places:
   Add, Views (where it applies), Review, Export, Settings. Same name, same icon, same place.
2. **"Done" is a state the app states.** Review shows what is left before export, as a short
   checklist per canvas type, and says "Ready to export" when nothing is left. "Valid" alone is
   never shown for an empty or unfinished design.
3. **Feedback leads to the fix.** Every issue has a plain title, one line on why it matters, and a
   **Fix** action that opens the exact card and field. Ignore is secondary. Codes never appear in
   the interface.
4. **Show less, keep everything.** Start with the common path; advanced options stay one click
   away (More, Advanced, settings). Nothing is removed that a user relies on.
5. **One Export.** One Export dialog per canvas lists the formats for that canvas type, says what
   each contains and whether the design is ready for it; Copy or Download is a choice inside it.
6. **One word per idea.** card, line, group, owner, canvas, view, level. Not node, edge, board,
   district, entity in the interface.
7. **Phone works.** No sideways scrolling; every top-row command is in the phone sheet.

## Waves

| Wave | Fixes (evidence ids) | Shape of the change |
| --- | --- | --- |
| UX1 Bugs and blockers | U1, U8, U9, U13, U14, test-data label | Review on Database (toolbar and phone sheet); screenshot dialog never sticks; no phone overflow; Duplicate keeps the group and adds "copy"; Generate fills key columns so foreign keys can point at them |
| EXP1 Database documents | U15 (database part) | Contract exporters: DBML (dbdiagram, ChartDB, DrawDB) and a Markdown data dictionary with a Mermaid ER diagram |
| UX2 Feedback loop | U2, U3, U10 | Readiness checklist per canvas type; "Ready to export" / "N to finish" in the top row; Fix-first issue rows and Publish dialog; plain titles; target badge |
| UX3 One shell | U4, U5, U12, inventory duplicates | Empty states for Systems and API; Add menu order with one-line descriptions; Export dialog (existing formats + EXP1); Canvas settings; Resource scaffold lets the user pick operations; one glossary; duplicate "fit" commands merged |
| EXP2 Terraform (AWS) | U15 (infrastructure part) | `infra-export.md` Phase 1, shown in the Export dialog |
| Later | U6, U7, U11 | Linking discoverability, Levels 3–4 from linked canvases, grouping and ownership flow |

## Readiness per canvas type (UX2)

| Canvas | Ready to export when |
| --- | --- |
| Systems | Every card has a name; every line has a relation; in Publish mode no errors remain; with ownership checks on, every system is in an owned group; with a platform chosen, no `aws_` errors |
| API | An API card with title and version; every endpoint has a success response, and security when the API has any; no errors in Publish mode |
| Database | A target is chosen; every table has a primary key; no errors for that target |

Warnings never block; errors block only in Publish mode (today's rule). The checklist is computed from
the existing Review issues plus the few structural checks above, in the contract package.
