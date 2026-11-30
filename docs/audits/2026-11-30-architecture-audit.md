# Canvas architecture audit — 2026-11-30

Audit mode. No product code, tests, config, or CI changed. Evidence was gathered from the checked-out
revision, unit tests, and scratch probes with fake dependencies.

## 1. Scope

| Item | Value |
| --- | --- |
| Revision | `fee3fa19d921565f4c00c1a89b0b939bb6f21495` (`fee3fa1`, `main`) |
| Checkout | `/Users/anugrashah/Documents/projects/skyward-canvas` |
| Working tree | Clean at start; only ignored `.scratch/` and built `web/dist/` were written |
| Date | 2026-11-30 |
| Previous review | `docs/architecture-review.md`, branch `stable-foundation` at `bae6860`, 2026-11-10 |
| Remote/deployed baseline | Unknown. No network. `docker-compose.yml` was read as the declared local stack |

Covered: contract model, migrations, merge, Review/profile rules, database targets and exports, API routes
and all three stores, the web document/save state machine, validation, composition root, unit-test and CI
configuration, and the previous review.

Not covered, and therefore unknown: production traffic or deployment, live MinIO/S3, Playwright or any
browser test, dev servers, visual/CSS review, frame-rate profiling, custom runtime ontology under a real
workspace, external API/MCP consumers, and actual CI timings. The E2E suite was intentionally not run.

## 2. Map

### Entry points to durable state

| Entry point | Route / action | Durable state | Main consumers |
| --- | --- | --- | --- |
| Canvas list | `GET /v1/canvases` | `CanvasDocument` summaries from memory, file, or S3 | `CanvasListPage` |
| Create | `POST /v1/canvases` | New document plus profile metadata | List page, editor |
| Import | `POST /v1/canvases/import` | Normalized canvas stored as a new document | List page |
| Editor load | `GET /v1/canvases/:id` | Document read, stores migrate on read | `CanvasEditorPage` / `CanvasEditor` |
| Save | `PUT /v1/canvases/:id` with `If-Match` | Document, etag, counters, timestamps | `useCanvasDocument` autosave/explicit save |
| Conflict | `412` with `detail.latest` | No write | `mergeCanvas`, conflict bar |
| Rename / delete | `PATCH` / `DELETE` with `If-Match` | Title or hidden/deleted object | List page, editor |
| Download | `GET /v1/canvases/:id/download` | Stored canvas, not live editor state | Browser download |
| Runtime ontology | `GET /v1/ontology` | Built-in or `CANVAS_ONTOLOGY_PATH` JSON | Editor, validation |
| Exports | OpenAPI, DDL, derived SVG/PNG, screenshot | None server-side; built from live editor state | Clipboard/download |

Durable canvas state is one JSON document: `id`, `title`, `schemaVersion`, `etag`, timestamps, counts, and
`canvas { nodes, edges, app }`. `app` carries profile metadata plus `reviewMode`, `districts`, `target`, and
web-defined `validationSuppressions`.

### Client-state inventory

| State | Owner | Writers | Persisted where |
| --- | --- | --- | --- |
| Nodes, edges, selection, geometry | `CanvasEditor` / graph hooks / React Flow | graph hooks, imports, validation fixes, undo/reload/conflict | Canvas `nodes`/`edges` on save |
| Undo/redo history | `useCanvasHistory` | `observe`, `undo`, `redo`, `reset` | Memory only; snapshots include `databaseTarget` only |
| `reviewMode` | `useCanvasDocument` | change handler, save success, 409 merge, reload | `app.reviewMode` for profiled canvases |
| `districtsEnabled` | `useCanvasDocument` | change handler, save success, 409 merge, reload | `app.districts` (absent means on) |
| `databaseTarget` | `useCanvasDocument` | change handler, save success, 409 merge, reload, undo/redo | `app.target` |
| `suppressions` | `CanvasEditor` + validation | ignore/restore, save success, 409 merge, reload | `app.validationSuppressions` |
| `baseCanvas`, `etag` | `useCanvasDocument` | load, save, conflict, reload, rename | Server document |
| Title | `useCanvasDocument` | load, rename | Server document |
| Display preset / hidden classes | `display.ts` | Display control | `localStorage` keyed by canvas id |
| Viewport | `viewport.ts` | canvas viewport | `localStorage` keyed by canvas id/layout |
| Theme, ambience, focus tone | `themes.ts`, `ambience/index.ts` | appearance controls | `localStorage` |
| Dialogs, selection, revealed cards, layout preview | `CanvasEditor` / hooks | local UI events | Not persisted |

### Canvas-level flag writer matrix

| Writer | `reviewMode` | `districts` | `target` | `suppressions` |
| --- | --- | --- | --- | --- |
| Initial load | read | read | read | read |
| Change handler | set + dirty | set + dirty | set + dirty | set + dirty |
| Save success | reset from response | reset from response | reset from response | reset from response |
| 409 merge | reset from merged | reset from merged | reset from merged | reset from merged |
| Reload latest | reset from latest | reset from latest | reset from latest | reset from latest |
| Undo / redo | unchanged | unchanged | restored | unchanged |
| Stale save completion | reset from old response | reset from old response | reset from old response | reset from old response |

All four flags are folded into `currentCanvas` before save (`web/src/canvas/editor/document/useCanvasDocument.ts:86`).
The inconsistent writers are the 409 merge (A5), stale completion (A2), undo (only `target`), and Review's
reader for `target` (A6).

## 3. Eight properties

**1. Single owner and strong types.** Finding: canvas-level settings have one save owner but no single
merge owner; `mergeCanvas` treats `app` as one opaque key (`packages/canvas-contract/src/merge.ts:191`), so
concurrent flag writes are last-writer-wins. Strength: the TypeScript contracts are strong; issue-code
labels, tiers, and priorities are `Record<ProfileIssueCode, …>` and fail typecheck when a code is added
without an entry (`web/src/canvas/editor/validationPresentation.ts:68`,
`packages/canvas-contract/src/review.ts:16`, `web/src/canvas/editor/prioritizeIssues.ts:20`). Evidence gap:
the API does not enforce profile/Review rules at save time.

**2. Pure decisions.** Finding: pure modules do the heavy lifting (`merge.ts`, `review.ts`,
`database/exportDatabase.ts`, `openapi/exportOpenApi.ts`, `layout/planLayout.ts`), but save policy and
recovery live inside a React hook with clocks, requests, and state setters (`useCanvasDocument.ts:117`).
The hook has no direct transition tests. Strength: merge, validation, migration, and export decisions are
separately unit-tested. Evidence gap: no state-machine test for save/conflict/reload/undo.

**3. DRY primitives.** Finding: document stamping, etag compare, rename, and remove are copied across
memory, file, S3, and the mock client (`api/src/store/memoryCanvasStore.ts:67`,
`api/src/store/fileCanvasStore.ts:152`, `api/src/store/s3CanvasStore.ts:190`, `web/src/api/mockClient.ts:90`).
The S3 copy already diverged by omitting a conditional write (A4). `downloadText` is duplicated
(`web/src/canvas/editor/CanvasEditor.tsx:132`, `web/src/canvas/editor/capture/exportFile.ts:63`). Strength:
`insertNodes`, the command registry, the theme registry, and the pixel kit removed several previous copies.
Evidence gap: no shared store contract test runs the same race against all adapters.

**4. One source of truth.** Finding: the import path skips canvas migrations (A7); runtime ontology is
loaded for the UI but pure import/add-table/migration code uses `DEFAULT_ONTOLOGY`
(`api/src/ontology.ts:17`, `packages/canvas-contract/src/migrations.ts:202`,
`packages/canvas-contract/src/database/importDatabase.ts:571`); the pre-paint theme allowlist in
`web/index.html:10` lists 5 of 20 themes. Strength: status → label → tier → priority is compile-enforced;
profile versions match current migrations; database target values are validated by the profile schema.
Evidence gap: no test runs a custom ontology through import/add-table/migration.

**5. Locality and legibility.** Finding: `CanvasEditor.tsx` is 1,158 lines with 17 `useState`, 33
`useCallback`, and 40 imports; adding a canvas setting touches roughly 5–6 files and adding an export
format touches 2–4. The PG AST parser is a weak boundary: 21 `any` uses plus a file-level
`no-explicit-any` disable (`packages/canvas-contract/src/database/importDatabase.ts:1`). Strength: the
document, graph, commands, capture, and links hooks are extracted, so the root is materially smaller than
the 2,286-line version. Evidence gap: no dependency-cycle or import-graph measurement was run.

**6. Concurrency and clients.** Finding: A1–A5 are the material risks. In particular, S3 has no
conditional write, the client clears dirty on any successful response, and the conflict guard is not part
of in-app navigation. Strength: the file store serializes mutations per process
(`api/src/store/fileCanvasStore.ts:43`); the memory store's check-and-set is synchronous; linked-endpoint
loading uses a request generation token (`web/src/canvas/editor/validation/useCanvasValidation.ts:126`);
the leave guard covers browser unload. Evidence gap: no tests exercise overlapping saves or a normal
control in the product suite.

**7. Enforceable boundaries.** Finding: the repository has no test that would fail on the stale-save,
Keep-Mine, back-navigation, app-merge, or S3-race behaviours found here. Strength: `npm run typecheck`
protects exhaustive code tables; ESLint has an existing `no-restricted-imports` guard that keeps Tiptap
behind `MarkdownEditorLazy`; the theme test reads `themes.css`. Proposed gates are named in the findings
and waves below; none were added.

**8. Evidence first.** Finding: this audit reproduced A1–A5, A7 with probes, and left A6/A11/A12 as source
readings. It does not establish production incidence, traffic, or deployment configuration. Strength: 511
unit tests pass; the suite is fast. Evidence gap: E2E, browser, production, and frame-time evidence are
missing, as are coverage numbers.

## 4. Findings

Ranked by risk to users' data and trust first. "Reproduced" means a scratch probe exercised production
code, not that a live deployment was observed.

### A1. In-app navigation discards unsaved or conflicted work

| Field | Detail |
| --- | --- |
| Consumer | Editor users leaving via Back / trail / linked canvas |
| Kind | Reproduced bug |
| Evidence | `back()` ignores the save result and navigates unconditionally (`web/src/canvas/editor/document/useCanvasDocument.ts:234`). Conflict handling sets `dirty` false and status `conflict` (`:150`). Linked-canvas and trail navigation check only `dirty` (`web/src/canvas/editor/links/useCanvasLinks.ts:122`, `:150`, `:157`). The leave guard only covers browser unload/visibility (`web/src/canvas/editor/saveSafety.ts:30`). Probes: "navigates back even when the save before leaving fails" and "lets Back leave while a merge conflict is unresolved" both call `onBack` while the local version is not saved (`.scratch/audits/2026-11-30/use-canvas-document.probe.test.tsx`). |
| Smallest safe change | One `hasUnsavedWork = dirty || status === 'saving' || conflicts.length > 0 || pendingLocal !== null` guard. `back()` awaits save and navigates only on success or explicit discard. Trail/linked-canvas navigation uses the same guard. |
| Acceptance | A rejected save keeps the user on the canvas with a visible error. An open conflict blocks Back/linked navigation until Keep Mine or Reload succeeds. The two probes become red-first regression tests. |

### A2. A stale save completion clears newer edits and canvas flags

| Field | Detail |
| --- | --- |
| Consumer | Editor users editing while a save is in flight |
| Kind | Reproduced bug |
| Evidence | `save()` captures `local` and `etag`, then on success unconditionally writes `setBaseCanvas`, all four flag states, `setDirty(false)`, and `setStatus('saved')` (`useCanvasDocument.ts:117`–`:135`). A `markDirty` during the request is overwritten. The autosave effect then has `dirty === false` and schedules nothing (`:185`). Probe "clears dirty after a stale save completion even when a newer edit is on screen" resolves a deferred save after rerendering with the edit; it observes `dirty === false`, status `saved`, and a total of one save call after 1.4 s. |
| Smallest safe change | Add a monotonically increasing local revision; capture it with the save. Apply the response only if the revision is unchanged; otherwise keep `dirty`/conflicts and save again. Reject overlapping saves or queue them by revision. |
| Acceptance | Edit during a deferred save: after the old response, `dirty` stays true and the next save sends the edited canvas. Edit a canvas flag during save: the flag is not reset. A tab close still prompts. |

### A3. A failed Keep Mine clears the conflict guard and never retries

| Field | Detail |
| --- | --- |
| Consumer | Users resolving a 409 conflict |
| Kind | Reproduced bug |
| Evidence | `keepMine` clears conflicts before awaiting save (`useCanvasDocument.ts:265`). A network failure then sets only status `offline`; `dirty` stays false, so autosave never retries (`:163`–`:167`, `:185`). The toolbar still says "Offline, retrying" (`web/src/canvas/editor/CanvasToolbar.tsx:38`). Probe "drops the conflict guard when Keep mine cannot reach the API" sees conflicts `[]`, dirty `false`, status `offline`, and no second retry after 1.4 s. |
| Smallest safe change | Clear conflicts and `pendingLocal` only after a successful save. On failure keep the conflict bar and dirty/pending guard, surface the error, and retry with the existing backoff. |
| Acceptance | Keep Mine against an unreachable API leaves the conflict bar and local version intact; a later retry commits the local version. Probe added as regression. |

### A4. S3 saves (and rename/remove) have no conditional write

| Field | Detail |
| --- | --- |
| Consumer | Two tabs or two API requests saving the same canvas on the S3/MinIO stack |
| Kind | Reproduced bug; prior review finding #2 still open |
| Evidence | `S3CanvasStore.save` reads, compares the etag, then calls `PutObject` without `IfMatch` (`api/src/store/s3CanvasStore.ts:190`–`:210`; `writeDocument` at `:123`). `rename` and `remove` repeat the same read-check-write (`:212`–`:246`). The local stack uses S3 (`docker-compose.yml:38`). Probe with a barrier fake S3 client lets two saves read the same etag before either writes; both resolve, two unconditional `PutObject` calls succeed, and one result is overwritten without a 412 (`.scratch/audits/2026-11-30/s3-race.probe.test.ts`). The file store serializes through `writeQueue` (`fileCanvasStore.ts:55`); memory's check-and-set has no await (`memoryCanvasStore.ts:74`). |
| Smallest safe change | Use conditional `PutObject` with the read object's ETag/`If-Match`, map precondition failure to `CanvasConflictError`, and do the same for rename/delete (or add a single document repository with conditional mutation). Keep file/memory adapters behind the same contract. |
| Acceptance | Two concurrent saves from one etag: exactly one 200 and one 412. Concurrent save/delete cannot delete a just-saved version. A fake-S3 contract test asserts the condition is sent; no network required. |

### A5. Canvas-level flags and suppressions merge last-writer-wins with no conflict

| Field | Detail |
| --- | --- |
| Consumer | Two editors changing different canvas settings at the same time |
| Kind | Reproduced bug |
| Evidence | `mergeTopLevel` compares `app` as one value and keeps the remote value when both sides changed it; it never records a conflict (`packages/canvas-contract/src/merge.ts:191`–`:213`). The client folds all flags into `app` (`useCanvasDocument.ts:86`), then resets them from the merged canvas after a 409 (`:138`–`:148`). Probe: base `{profile, version}`, local adds `reviewMode: publish`, remote adds `districts: false`; merged conflicts are empty and the local review mode is gone (`.scratch/audits/2026-11-30/merge-flags.probe.test.ts`). Suppressions are in the same `app` blob and would be lost the same way. |
| Smallest safe change | Merge known `app` keys individually (`reviewMode`, `districts`, `target`, `validationSuppressions`) and add a conflict only when the same key changed differently; or preserve each side's changed keys. Define suppression merge as union by fingerprint or as a conflict. |
| Acceptance | Local review mode plus remote districts yields both. Both sides changing `reviewMode` differently raises a conflict. Suppression changes from both sides are not silently dropped. |

### A6. Review uses the saved database target, not the live target

| Field | Detail |
| --- | --- |
| Consumer | Database-profile Review and publish/export gate |
| Kind | Source reading only |
| Evidence | `useProfileValidation` receives `baseCanvas`, explicitly patches the live districts setting, but has no target argument (`web/src/canvas/editor/useProfileValidation.ts:19`–`:58`; comment at `:42`). `validateProfileCanvas` reads the target from that canvas (`packages/canvas-contract/src/profile.ts:369`). `useCanvasValidation` passes `baseCanvas` only (`web/src/canvas/editor/validation/useCanvasValidation.ts:184`). `baseCanvas` changes only after save/conflict/reload. DDL export, by contrast, explicitly uses the live target (`web/src/canvas/editor/CanvasEditor.tsx:595`). So an unsaved switch to SQLite exports SQLite DDL while Review and `guardExport` still use the previous target. |
| Smallest safe change | Add `databaseTarget` to `useProfileValidation`, apply `withCanvasDatabaseTarget(..., databaseTarget)` the same way districts are applied, pass it from `CanvasEditor`/`useCanvasValidation`, and include it in the memo dependencies. |
| Acceptance | With a PostgreSQL canvas, switch to SQLite and open Review before saving: SQLite issues appear immediately and a publish export is blocked. Switching back clears them. Save/reload is not required. |

### A7. Import bypasses canvas migrations

| Field | Detail |
| --- | --- |
| Consumer | Importing an older database `.canvas` file |
| Kind | Reproduced bug |
| Evidence | `normalizeImportedCanvas` runs only `migrateOntologyCanvas` (`packages/canvas-contract/src/importCanvas.ts:34`). The database-target migration is private to the document migration (`packages/canvas-contract/src/migrations.ts:376`). Probe: an old database canvas with `target` absent and a `timestamp` column imports with no target and the old type; the same canvas through `migrateCanvasDocument` gets `target: postgres` and `timestamp without time zone` (`.scratch/audits/2026-11-30/import-migration.probe.test.ts`). With no target, the DDL command is disabled (`web/src/canvas/editor/commands.ts:353`). |
| Smallest safe change | Extract the canvas-level migration chain and run it from `normalizeImportedCanvas` after the file-node conversion, or construct a synthetic document and call `migrateCanvasDocument`. Keep the current file-node behavior. |
| Acceptance | Import the old database fixture: target becomes PostgreSQL and Export DDL is enabled. Existing systems import tests stay green. |

### A8. Review rules are advisory only; the API and download path can bypass them

| Field | Detail |
| --- | --- |
| Consumer | API clients, scripts, and download/export consumers |
| Kind | Product decision / structural boundary |
| Evidence | `PUT /v1/canvases/:id` validates JSON Canvas shape, duplicate ids, and edge endpoints only (`api/src/app.ts:174`); profile rules are called from the web validation hook. Export blocking is client-side (`web/src/canvas/editor/CanvasEditor.tsx:399`). `GET /download` returns the stored canvas without a Review gate (`api/src/app.ts:143`). A direct client can save a profile-invalid canvas and download it. |
| Smallest safe change | Decide and document whether Review is advisory. If release artifacts must be gated, move the pure profile rules into the contract (partly there already) and add a server publish/export check; otherwise make the advisory status explicit in API docs and add a contract test pinning what the API guarantees. |
| Acceptance | An API test saves a canvas with a known profile warning and the response states the guaranteed outcome (accepted as advisory, or rejected with issue codes). No silent bypass remains undocumented. |

### A9. CI repeats typecheck/build/prod E2E work; E2E setup is the local hot spot

| Field | Detail |
| --- | --- |
| Consumer | Contributors and CI wall time |
| Kind | Structural cleanup; measured locally and from static suite inventory |
| Evidence | `make verify` already includes `e2e-prod` (`Makefile:35`); CI then runs `make e2e-prod` again (`.github/workflows/verify.yml:31`). Each build script is `tsc --noEmit` (web also runs Vite), so `make verify` runs typecheck, then repeats TypeScript during build. Measured locally: typecheck 4.32 s, lint 4.99 s, build 4.64 s, unit tests 4.15 s (511 tests). E2E is 86 tests on 1 worker across 13 spec files (`web/playwright.config.ts`). `canvas.spec.ts` has 42 of them, 10 `waitForSaved` calls with a fixed 1.3 s sleep (13 s), 14 explicit `waitForTimeout` calls (4.95 s), and 16 full-page screenshots. The suite has 74 root `goto` calls and 60 UI `createCanvas` calls. Total explicit waits are 7.43 s; `waitForSaved` adds about 18.2 s. |
| Smallest safe change | Remove the duplicate CI `make e2e-prod` step or drop `e2e-prod` from `verify`; run the production smoke once. Stop repeating `tsc` in the `build` target where typecheck already ran. Replace `waitForSaved`'s fixed sleep with a status poll. Seed canvases through the API in setup-heavy tests. |
| Acceptance | CI logs one production E2E run; `make verify` no longer runs typecheck twice; E2E wall time drops without losing a scenario. Local timings are not CI timings; measure in CI before and after. |

### A10. Store protocol and editor composition still have high edit locality

| Field | Detail |
| --- | --- |
| Consumer | Maintainers; indirectly users, because the S3 divergence was a copy that missed a fix |
| Kind | Structural cleanup |
| Evidence | Four save/rename/remove implementations: memory (`memoryCanvasStore.ts:67`), file (`fileCanvasStore.ts:152`), S3 (`s3CanvasStore.ts:190`), mock (`client.ts` caller / `mockClient.ts:90`). `CanvasEditor.tsx` is 1,158 lines with 17 states, 33 callbacks, 40 imports; 22 `as CanvasNode`/`CanvasEdge`/`unknown as` casts remain in production canvas code; 15 `selected: false` reset sites remain. Adding Review mode spans contract (`review.ts`), metadata schema (`profile.ts`), document hook, workspace/panel, and tests; adding database target spans another six sites. Adding an export format touches the command registry, the editor handler, and an exporter (2–4 files). `downloadText` is copied twice. |
| Smallest safe change | Extract one document repository over a tiny blob adapter (get/put/delete/list with conditional mutation), one export-descriptor registry, and one download helper. Keep distinct protocols distinct, but keep one owner for the transition table. |
| Acceptance | A store semantics change (etag, stamps, conflicts) is one edit plus adapter-specific tests. A new export format is one descriptor plus its serializer. `CanvasEditor` continues shrinking; no behaviour change in E2E. |

### A11. The validation pipeline still reruns on every drag position update

| Field | Detail |
| --- | --- |
| Consumer | Large Systems/API/Database canvases; editor responsiveness |
| Kind | Source reading only; prior review finding #4 still open |
| Evidence | `useProfileValidation` memoizes on `nodes`, `edges`, and the rest, then rebuilds the canvas and runs profile, schema/Ajv, API, endpoint-link, semantic, and level checks (`web/src/canvas/editor/useProfileValidation.ts:40`–`:58`). `onNodesChange` calls `setNodes` for every position change, including while dragging (`web/src/canvas/editor/graph/useCanvasNodes.ts:98`–`:108`). There is no content key or deferral. No frame-time probe was run, so the cost on a 100-card canvas is unmeasured. |
| Smallest safe change | Key validation on content excluding positions, or defer the full pass to drag end while keeping cheap checks live. Preserve current issue counts and ordering. |
| Acceptance | A 100-card drag keeps Review results stable and reduces validated passes/jank; measure frame time before/after. This remains an evidence gap until measured. |

### A12. Deployment posture is still local-only with wildcard CORS

| Field | Detail |
| --- | --- |
| Consumer | Any non-local deployment |
| Kind | Product decision; prior review findings #1 and #3 still open |
| Evidence | `authenticate` returns `null` for `cognito` (`api/src/auth.ts:28`), so only `Bearer local-dev` works. CORS defaults to `*` (`api/src/app.ts:74`); the compose stack sets no `CANVAS_CORS_ORIGIN` (`docker-compose.yml:37`). `docs/auth.md` is a proposed replacement, not built. |
| Smallest safe change | Do not patch around it. Take the auth spec through security review, implement real sessions/tenants, and require an explicit CORS origin per environment. This is an owner decision, not a cleanup. |
| Acceptance | Signed-token and wrong-audience/expired-token tests; foreign-origin writes refused; a real deployment smoke with two tenants cannot see each other's canvases. |

## 5. Proposed remediation waves (not executed)

| Wave | Work | Pins first | Proof |
| --- | --- | --- | --- |
| 0. Pin behaviour | Turn the scratch probes into product tests: stale save revision, Back failure, conflict Back, Keep Mine failure, app flag merge, interleaved S3 saves, old database import | Current buggy behaviour is visible and repeatable | New unit tests fail for the right reason before fixes; all 511 existing tests stay green |
| 1. Save and navigation | A1, A2, A3: revision token, overlap policy, one unsaved-work guard, commit conflict state only after save | No accepted response can erase a newer local revision or a conflict | Deterministic deferred/failing-client tests; manual tab-close check; no E2E required |
| 2. Durable concurrency | A4 + A10 repository: conditional S3 mutation, shared document stamping, same contract for memory/file/S3 | One etag has exactly one winner | Concurrent store contract test for all adapters; save/delete interleaving |
| 3. Canvas metadata | A5 + A6: per-key app merge, target-aware Review, suppression policy | Canvas settings survive a 409 and Review matches the live target | Merge and target-switch unit tests; export gate check |
| 4. Import continuity | A7: shared canvas migration chain used by import | Old database `.canvas` files arrive in current shape | Migration/import equality test; Export DDL enabled |
| 5. Release boundary | A8: decide advisory versus server gate; document and test the promised outcome | One stated contract for API save/download/export | API contract test for the chosen outcome |
| 6. Cost and locality | A9 + A10: remove duplicate CI prod/build and typecheck; poll instead of sleep; extract export/store primitives | CI does each job once; new formats/stores are one edit plus tests | CI timing before/after; edit-locality table; E2E unchanged |
| 7. Performance and deployment | A11 frame probe and content-keyed validation; A12 auth/CORS decision | Measured drag cost; a real tenant model | Frame-time probe; security review; signed-token tests |

## 6. Checks actually run

| Check | Result | Time |
| --- | --- | --- |
| `git rev-parse HEAD` / `git status --porcelain` | `fee3fa1…` on `main`; clean | — |
| `npm test` | 511 passed, 0 failed, 0 skipped: web 171, api 22, contract 318; mcp no test files | 4.15 s wall |
| `npx vitest run --reporter=json` per workspace | Same counts; slowest web test `App` 763 ms, slowest contract test 153 ms | 2.54 / 0.55 / 0.94 s wall |
| `npm run typecheck` | Pass, all four workspaces | 4.32 s |
| `npm run lint` | Pass, all four workspaces | 4.99 s |
| `npm run build` | Pass; Vite built in 234 ms; editor chunk 509.43 kB | 4.64 s |
| Scratch probes | 7 passed, 0 failed, 4 files | 3.23 s |
| `npm run` Playwright / `make verify` | Not run (hard rule: no browser tests or dev servers); 0 formal E2E checks | — |

Probe files and outcomes:

| Probe | Result |
| --- | --- |
| `.scratch/audits/2026-11-30/merge-flags.probe.test.ts` | Local `reviewMode` lost; merged app equals remote; no conflict |
| `.scratch/audits/2026-11-30/s3-race.probe.test.ts` | Two same-etag saves both succeed, two unconditional puts, one overwritten |
| `.scratch/audits/2026-11-30/use-canvas-document.probe.test.tsx` | Stale save clears dirty; Back navigates after save failure; conflict Back navigates; Keep Mine failure clears guard and does not retry |
| `.scratch/audits/2026-11-30/import-migration.probe.test.ts` | Import leaves old database canvas unmigrated; document migration updates target/type |

Timing caveat: all timings are local macOS measurements, not CI. The reported ~2.6 min `make verify` was
not reproduced; this audit measured only the non-browser parts.

## 7. Status of `docs/architecture-review.md` findings

| # | Prior finding | Status at `fee3fa1` | Evidence |
| --- | --- | --- | --- |
| 1 | Cognito mode is a stub | Still open | `api/src/auth.ts:28`; `docs/auth.md` proposes replacement, not built |
| 2 | S3 saves can lose updates | Still open, broadened | `s3CanvasStore.ts:190`–`:246`; A4 probe adds rename/remove |
| 3 | CORS defaults to `*` | Still open | `api/src/app.ts:74`; no explicit origin in compose |
| 4 | Validation runs on every drag frame | Still open, source only | `useProfileValidation.ts:40`; `useCanvasNodes.ts:98`; no frame probe |
| 5 | One god component | Changed, partially fixed | 2,286 → 1,158 lines; document/graph/commands/capture/links extracted; 17 states and 40 imports remain |
| 6 | Repeated mutation patterns | Partially fixed, still open | `insertNodes` extracted, but 15 `selected: false` sites and 22 canvas casts remain |
| 7 | Two toolbars, one command list | Fixed for commands | Toolbar, mobile sheet, help, and shortcuts read `commands.ts`; `shortcuts.ts` holds only non-command editing keys |
| 8 | Validation in three layers and ten files | Still open | Contract rules plus web schema/semantics; API only calls generic `validateCanvas` |
| 9 | Store logic copied three times | Still open, now four copies | Memory/file/S3/mock; A4 is the missed copy |
| 10 | Theme facts in four places | Mostly fixed; one residual | Registry + CSS + E2E now share `THEMES`; `web/index.html:10` still hard-codes 5 theme ids |
| 11 | Pixel-art helpers duplicated | Fixed | `auroraShore.ts` imports the shared `../pixel` kit |
| 12 | Heavy code loads eagerly | Fixed for the named targets | `MarkdownEditorLazy` and dynamic scene/ambience loaders; editor chunk remains 509 kB against a 510 kB warning limit |
| 13 | `mcp/` is a one-line scaffold | Still open | `mcp/src/index.ts` is one export; workspace build/lint/test still run it |
| 14 | Styling concentration | Still open, worsened | `web/src/styles.css` is 10,084 lines with 37 `@media` blocks (was 6,660 / 12) |
