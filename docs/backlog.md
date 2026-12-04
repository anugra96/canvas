# Canvas Backlog

Ordered. Specs are linked where they exist. Updated 2026-12-03.

## Checkpoint 2026-12-03

- Live: `main` at `5ee1af5` is pushed, green in GitHub CI, and running on http://127.0.0.1:8090
  (`make deploy-local`; rollback images tagged `rollback-20261203-235640`).
- Since 2026-11-24: SQLite target (D3); architecture and UX audits with all save and integrity
  findings fixed; readiness checklist, Fix, one Export dialog, Settings, starter panels, one word per
  idea; DBML and data dictionary exports; AWS Terraform export Phases 1 and 2.
- Checks at this point: unit 265 web / 46 api / 463 contract, E2E 98, production smoke 4;
  `terraform validate` (hashicorp/aws 6.75.0) passes on every export design.
- `make verify` runs `terraform validate` on 6 export designs (`2ca718c`, local); the CI step waits for
  the owner (Next 3).
- Audit trail: `audits/2026-11-30-architecture-audit.md`, `audits/2026-11-30-ux-evidence.md`,
  `audits/2026-11-30-remediation-review.md`, `ux-plan.md`.

## Direction: the city model

The Systems canvas is read as a city map: places keep their address, auto
layout proposes moves instead of reflowing, and Review rules cover districts,
gates, and route manifests. Internal design language first; a visible Map mode
later. Glossary and phases: `city-model.md`. Layout: `urban-planner.md`.

Rule for every new field (from `ontology-audit.md`): it ships in the same
change as the Review rule, planner law, or rendering that reads it.

## Next

Proposed order after the 2026-12-03 checkpoint; the owner has not chosen yet.

| # | Item | Spec | After | Note |
| --- | --- | --- | --- | --- |
| 1 | Terraform import: a folder of `.tf` files becomes a Systems canvas, with a report of what became cards, what was absorbed, and what was skipped | — (spec first) | 2 for DynamoDB | Skyward Terraform (flightsapi, skyward-engine, registry-api) has no modules but uses DynamoDB, SNS, SSM, and VPC resources; reading HCL needs a parser (new package needs the owner's OK) |
| 2 | D4 DynamoDB target with access pattern cards; then DynamoDB in the AWS export | `database-targets.md` Phase 4, `infra-export.md` Phase 2 | — | DynamoDB is in every Skyward Terraform project |
| 3 | `terraform validate` in CI | `infra-export.md` open question 2 | — | `make verify` part built (`2ca718c`); CI setup-terraform + provider cache waits for the owner; it caught the schedule `tags` bug (`5ee1af5`) that unit tests missed |
| 4 | Structural cleanup: one canvas-settings object instead of five hand-wired flags, download helper, store repository (A10); validation keyed by content, not rerun on drag (A11) | `audits/2026-11-30-architecture-audit.md` | — | No visible change; lowers bug risk |
| 5 | UX later: linked-canvas discoverability (U6), Levels 3–4 from linked canvases (U7), grouping and ownership flow (U11) | `ux-plan.md` | — | U7 overlaps Levels Step 2 (6) |
| 6 | Levels Step 2: drill into linked API and Database canvases | `levels.md` | — | "Enter a district's own canvas, breadcrumb back" |
| 7 | Manifests (`schemaRef` on cross-district routes), pins, `stage` | `city-model.md`, `urban-planner.md` Step 2 | — | `stage` open question: here or `deployment-platform.md` |
| 8 | Other city forms, then the Map mode experiment | `city-model.md` | 7 | Add a form only when a real canvas needs it |
| 9 | AWS export Phase 3: CloudFormation from the same plan; Phase 4: one Implementation pack | `infra-export.md` | 1, 2 | |

## Database track

| # | Item | Spec | Note |
| --- | --- | --- | --- |
| D1 | Database targets Phase 1: neutral types, `app.target`, Postgres behind an adapter, Target select | `database-targets.md` | Built 2026-11-24 (`9ca0c18`..`7331ff9`) |
| D2 | Rows preview: sample and test rows typed like a markdown table, validated against neutral types and keys | `database-targets.md` Phase 2 | Built 2026-11-24 (`a9a3422`..`5cc4b6f`) |
| D3 | SQLite target: types, rules, DDL export | `database-targets.md` Phase 3 | Built 2026-11-24 (`c5be1d4`..`fee3fa1`) |
| D4 | DynamoDB target with access pattern cards | `database-targets.md` Phase 4 | Next 2 |
| D5 | Exports: DBML (dbdiagram, ChartDB, DrawDB) and a data dictionary with a Mermaid ER diagram | `ux-plan.md` (EXP1) | Built 2026-11-30 (`8be2fe5`, `4d9de39`); checked against hand-written files because installing `@dbml/core` was not allowed |

## Beside the main line

Different files from Next 1 and 2, so these can run in parallel.

| Item | Spec | Note |
| --- | --- | --- |
| Database Phase 2: checks | `database-profile.md` | |
| Header: the Systems pill overlaps **Add** at 1280 px wide | — | Small; recheck after the UX3 top row |
| Add resource dialog shows validation errors before the user types | — | Small polish seen in the UX3b check |
| Default relation for a new line | — | Product decision; not proposed yet |
| Schema builder follow-ups: job System schemas, suggest schema from rows, array sub-tables | `schema-builder.md` | |

## Parked

| Item | Spec | Waiting for |
| --- | --- | --- |
| Auth: Postgres sessions, workspaces (audit A12) | `auth.md` | Security review (Aegis) |
| MCP tools | `mcp-plan.md` | Ready to unpark: `planLayout` is built and gives MCP the same placement |
| Deployment platform | `deployment-platform.md` | Decision on `stage` (Next 5) |
| Database Phase 3: migration diff | `database-profile.md` | Phase 2 |
| Codex as a user: Track A evaluation | — | Deferred |

## Built

| Item | Spec | Commits |
| --- | --- | --- |
| AWS Terraform export Phase 2: `name_prefix`, inputs header, Cloud Map service discovery, ALB (HTTPS) or API Gateway for APIs, EventBridge Scheduler jobs with a Schedule field and `aws_schedule_invalid` | `infra-export.md` (Phase 2) | `d94b6e7`, `8532f9d`, `c4fc4c8`, `9172c52`, `61f768a`, `6d5d42a`, `081b4e4`, `e53561c`, `5ee1af5` |
| AWS Terraform export Phase 1: Platform, Runs on, storage kind, deployment plan, writer, `aws_` Review; Lambda VPC and invoke wiring | `infra-export.md` | `408a183`, `a54817d`, `2cb7cc8`, `cd1bb62`, `d2d92f3`, `9940e40`, `2842f3e`, `fd4e6a2` |
| UX3b: starter panels for Systems and API, described Add menus, Add resource picks operations, one word per idea | `ux-plan.md` | `7369a44`, `03bced7`, `3d16049`, `ddd1eef` |
| UX3a: one Export dialog, Settings per canvas type, platform badge, AWS Review, checklist polish | `ux-plan.md` | `e410f7e`, `28c68b5`, `d2d92f3`, `9940e40`, `efb2afc` |
| UX2: readiness checklist, "Ready to export" / "N to finish", Fix opens the field, fix-first publish dialog | `ux-plan.md` | `b18c88e`, `0c26284`, `3cc01c2`, `ce94bd2` |
| UX1: key columns in sample rows, Duplicate keeps the group, phone toolbars, screenshot timeout, Test data label, Review on Database | `ux-plan.md` | `4625d0f`, `f5e977c`, `82a0716`, `1b27e60`, `bfbeccc`, `a0812ed` |
| Save safety and data integrity (audit A1–A9, review R1–R9): one save in flight, leave guard and Back button, S3 conditional writes and archive-first delete, per-key settings merge, live target in Review, import migrations, CORS off by default | `audits/2026-11-30-architecture-audit.md`, `audits/2026-11-30-remediation-review.md` | `9e0374a`..`e13bde9` |
| Audits: architecture (A1–A12), UX evidence (U1–U15, 6 journeys), UX plan, independent remediation review | `audits/`, `ux-plan.md` | `46a272c`, `d2da40f`, `8b79c23`, `b9932b2` |
| CI runs the production smoke once | — | `9a832d3` |
| API and Database Phase 4: Database canvas link, Endpoint picker on `uses` lines, `endpoint_stale` | `api-profile.md`, `database-profile.md` | `dadfc8b`, `684bc9b`, `47ae9ab` |
| Districts and zoning: district flag and owner, 4 zoning rules, database and queue icons; Views fit to window | `city-model.md` (Districts) | `4e60049`, `6ea5563`, `16f2a6f` |
| Local CI/CD: pre-push `make verify` hook, `make deploy-local` with rollback and start-up check | `README.md` | `ef2b111` |
| Urban planner Step 1: `planLayout` place and replan, Replan preview, seeded derived views, prod chunk fix | `urban-planner.md` | `dd6b745`, `d59b203`, `9e21876`, `efb50e2`, `61f5bb7`, `0334aa4`, `7d5063e` |
| Systems v5: five cards, note kinds, four lines; schema v3 migration | `ontology-audit.md`, `systems-profile.md` | `c3c3202`, `c5c3fdb` |
| canvas-ui skill with Systems and API recipes | `skills/canvas-ui` | `7102789`, `42b799c`, `337409c` |
| Database Phase 1: model, DDL import and export | `database-profile.md` | `aa7b002`, `92d5588` |
| Edge classes and the Display control | `edge-classes.md` | `acd8a01`, `cd0fe92` |
| Levels Step 1, Review modes, view readiness | `levels.md` | `70685ac`, `e669947` |
| Schema workbench (Fields, Rows) and embedded schemas on Artifact | `schema-builder.md` | `7cd39be`, `5694a9c` |
| API Phases 1 to 3: model, import, design tools, review, breaking changes | `api-profile.md` | `aa92b9d`, `f1833bb`, `d8a4a94` |
| Focus tones and 432 Hz tuning | `focus-tones.md` | `d151305` |
| Bug round: per-category naming, path-level parameters, `$ref` response arrows | — | `e4fbf8b`, `4de7417`, `c170951` |
| CI on `main` green again: App create test waits for the lazy editor | — | `28a7d17` |
