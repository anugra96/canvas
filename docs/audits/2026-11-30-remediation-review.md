# Canvas remediation review — 2026-11-30

Independent, read-only review of the remediation wave after `46a272c`. No product, test, or config file was
changed. The only committed artifact is this report. Probes live in ignored `.scratch/review/`.

## 1. Scope and method

| Item | Value |
| --- | --- |
| Base | `46a272c` (`Add architecture audit of canvas at fee3fa1`) |
| Wave tip reviewed | `2f40568` (`Guard the browser Back button like All canvases`) |
| Range read | `git log --oneline 46a272c..2f40568`, `git diff 46a272c..2f40568`, and each commit's own diff |
| Excluded by instruction | `9a832d3` (CI workflow) and `408a183` (draft infrastructure spec); both checked for incidental breakage only |
| Landed during review | `d2da40f` (UX evidence audit) and `8b79c23` (UX plan) are another audit's documentation-only commits; they were not reviewed or touched |
| Date | 2026-11-30 |
| Environment | Headless; no Playwright, servers, Docker, or network. Ports untouched |

The review read the audit findings A1–A8 and A12 (CORS), every prod file in the combined diff, the new tests,
and the existing entry points named in the brief. Suspects were exercised with small probes under
`.scratch/review/` using vitest/jsdom and fakes for the API client, S3 client, and React history/navigation.

## 2. Defects

Ordered by severity. "Confirmed" means a probe exercised production code and asserted the observed behaviour;
the probe passing confirms the defect, not a fix.

### R1. Major — The top-left brand button leaves the editor without saving or prompting

- **Location:** `web/src/App.tsx:23` (`onClick={() => setCanvasTrail(() => [])}`).
- **Scenario:** Open a canvas, edit a card (or reach a conflict / failed save), then click the "Canvas /
  Workspace" brand at the top left.
- **What happens:** `setCanvasTrail` clears the trail directly. The editor unmounts immediately; the
  `useCanvasDocument` navigation guard is only consulted from `window` `popstate` (`web/src/navigation.ts:70`),
  not from this call. No save request, beforeunload prompt, or unsaved-changes dialog appears. Unsaved work is
  discarded.
- **What should happen:** The brand must go through the same leave flow as Back / trail / linked canvases:
  save first, stay on failure, and offer Try again / Leave without saving / Stay.
- **Confirmed:** `.scratch/review/brand-leave.probe.test.tsx` renders the production `App`, `useCanvasTrail`,
  and `useCanvasDocument` with a fake editor page, marks work dirty, clicks the brand, and asserts the list is
  shown with `saveCanvas` never called. Probe passes (defect reproduced). The fake is only the heavy editor
  page; the brand, trail, and document hook are production code.
- **Smallest fix:** Add a navigation helper that invokes the registered guard before running a trail update
  (for example `navigateWithGuard(proceed)` in `navigation.ts`), and use it for the brand. Do not call
  `setCanvasTrail` directly from the brand while an editor is open.
- **Note:** This path predates the wave, but `1300f40` claims "every way out" is guarded, so it is a
  remediation gap rather than an unrelated old bug.

### R2. Major — Keep mine silently drops edits made after the conflict and marks them saved

- **Location:** `web/src/canvas/editor/document/useCanvasDocument.ts:450-452` (`keepMine` uses the
  `pendingLocal` snapshot) and `:227-239` (success clears `dirty`).
- **Scenario:** A save returns 409 with a real conflict on a node. The editor shows the conflict bar. The user
  edits a different part of the canvas after the conflict, then clicks Keep mine.
- **What happens:** `keepMine` sends `pendingLocal`, which was captured when the conflict was applied, so the
  post-conflict edit is not in the request. The response succeeds, `setDirty(false)` and `setConflicts([])`
  run, and the UI now shows the newer edit as saved even though the server has the older local snapshot. A
  reload loses the edit. The same applies to canvas flags changed after the conflict.
- **What should happen:** Whatever is on screen is either included in the Keep-mine save or remains dirty and
  guarded. Never clear `dirty` for content the save did not carry.
- **Confirmed:** `.scratch/review/keep-mine-after-edit.probe.test.tsx` creates a conflict, rerenders with an
  edited node plus `markDirty()`, calls `keepMine()`, and observes the saved node text is `local` (pre-edit)
  while `dirty` becomes `false` and conflicts clear. Probe passes (defect reproduced).
- **Smallest fix:** While `conflicts.length > 0`, either make the conflict state block canvas edits, or record
  the post-conflict revision and merge the local delta onto `pendingLocal` before saving. Do not clear dirty
  unless the saved revision covers the current one.
- **Note:** The snapshot behaviour predates the wave, but `9e0374a` ("Keep edits and conflicts until they are
  saved") and A3's local-version acceptance make it part of this remediation's promise.

### R3. Major — A conflict-free auto-merge blocks leaving with a conflict message and can trap the user offline

- **Location:** `web/src/canvas/editor/document/useCanvasDocument.ts:315`
  (`if (conflicts.length > 0 || pendingLocal !== null)`) and `:187` (`setPendingLocal(local)` is called even
  when the merge has no conflicts).
- **Scenario:** A 409 arrives while the local and remote edits touch different content. `mergeCanvas` produces
  no conflicts, the editor sets `pendingLocal` and `dirty`, and schedules an autosave. Before that autosave
  completes, the user presses Back (toolbar, breadcrumb, linked canvas, or browser Back). If the network is
  down, the follow-up save keeps failing.
- **What happens:** `requestLeave` sees `pendingLocal !== null`, returns immediately, clears the pending action,
  and shows "Choose Keep mine or Load latest before leaving." There is no conflict bar (`conflicts` is empty),
  no dialog, and no Try again / Leave without saving option. With the API unreachable, every exit stays blocked
  and the message points at controls that do not exist. Autosave keeps retrying, so the work is not lost, but
  the user cannot leave without closing/reloading.
- **What should happen:** With no merge conflicts, leaving should save the merged result through the normal
  leave flow. A failed save should open the same unsaved-changes dialog as any other failed leave.
- **Confirmed:** `.scratch/review/leave-after-merge.probe.test.tsx` triggers a conflict-free merge, presses
  Back, then lets the autosave fail offline and presses Back again. It observes `onBack` never called,
  `leavePrompt` null, `conflicts` empty, and the misleading notice both times. Probe passes.
- **Smallest fix:** Clear `pendingLocal` in the no-conflict branch of `applyConflict`, or gate the early return
  on `conflicts.length > 0` only, letting the conflict-free path call `runSave()`.

### R4. Minor — Opening an existing linked profile canvas saves twice

- **Location:** `web/src/canvas/editor/links/useCanvasLinks.ts:124-127` (pre-save) and `:137`
  (`await leave(...)`, whose production implementation saves again).
- **Scenario:** With unsaved work on a Systems canvas, click "Create or open API canvas" on a card whose linked
  API canvas already exists.
- **What happens:** `createOrOpenProfileCanvas` saves once before listing canvases, then calls `leave`, which
  sees the render-time `hasUnsavedWork` still true (the closure predates the first save completing) and sends a
  second identical PUT before navigating. The cost is one extra request per linked open; if the second request
  fails transiently, the user is shown an unsaved-changes dialog even though the first save already succeeded.
- **What should happen:** One save for the open path. Either move the pre-save below the linked-canvas branch
  and let `leave` do the save, or call `leave` directly and keep a single save only for the create-new path.
- **Confirmed:** `.scratch/review/linked-profile-save.probe.test.tsx` composes the production
  `useCanvasDocument` and `useCanvasLinks`, opens an existing linked canvas, and observes two `saveCanvas`
  calls for one navigation. Probe passes.
- **Fix:** Reorder the linked-canvas branch above the pre-save, or remove the pre-save for the linked path.

### R5. Minor — The toolbar says "Unsaved changes" while the follow-up save is actually in flight

- **Location:** `web/src/canvas/editor/document/useCanvasDocument.ts:241-247` (stale-response branch sets
  `status` back to `dirty`; the loop does not set `status` back to `saving` for the next request).
- **Scenario:** A save is in flight and the user edits. The first response arrives with the old revision; the
  hook sends the follow-up request.
- **What happens:** `saving` is still true, but `status` is `dirty`, so the toolbar status (and its
  `aria-label`) reports "Unsaved changes" during the second request. If the response is slow, the UI looks
  stalled while a save is active.
- **What should happen:** Status should be `saving` for every request in the revision loop.
- **Confirmed:** `.scratch/review/follow-up-save-status.probe.test.tsx` holds the second request open and
  observes `saving === true` with `status === 'dirty'`. Probe passes.
- **Fix:** Set `setStatus('saving')` and clear the error at the top of each loop iteration, or derive the label
  from `saving` in the toolbar.

### R6. Minor — Rename, download, and Save now silently do nothing during an unresolved conflict

- **Location:** `web/src/canvas/editor/document/useCanvasDocument.ts:293-298` (`save()` returns `null` when
  conflicts exist), `:386-390` (rename), `:408-412` (download), and the Save now command at
  `web/src/canvas/editor/commands.ts:237-244`.
- **Scenario:** A real conflict is open. The user clicks Rename, Download, or presses Cmd/Ctrl+S.
- **What happens:** Each action calls `save()`, gets `null`, and returns. Rename/download do not show an error
  or notice; the download does not fall back to the stored copy. Save now does nothing. The user gets no
  feedback pointing at the conflict bar.
- **What should happen:** Point the user at Keep mine / Reload latest, or let download fetch the stored copy.
  Do not silently swallow the action.
- **Confirmed:** `.scratch/review/conflict-rename-download.probe.test.tsx` creates a conflict and calls both
  `renameCanvas` and `download`; the client methods are never called and `error` stays empty. Probe passes.
- **Fix:** In these handlers, branch on `conflicts.length > 0` and set a notice/open the conflict resolution;
  optionally allow download of the stored copy.

### R7. Minor — S3 remove can hide the canvas and fail half-way, leaving only a tombstone and a 404 on retry

- **Location:** `api/src/store/s3CanvasStore.ts:293-302` (claim write) and `:303-311` (CopyObject then
  DeleteObject).
- **Scenario:** `remove` claims the version with `deletedAt`, then the archive `CopyObject` fails (network or
  permissions).
- **What happens:** `remove` throws, but the live key already contains the hidden tombstone. `get` and `list`
  hide it, so the canvas has disappeared from the app; the `.deleted` archive was never written, and the
  claimed object stays in the live prefix. Retrying returns `CanvasNotFoundError` because the claim is already
  deleted. The API surfaces a 500 for an operation that has already removed the canvas from the user's view.
- **What should happen:** Either roll the claim back conditionally before rethrowing, or treat the archive copy
  as best-effort and continue the delete so retry semantics are consistent.
- **Confirmed:** `.scratch/review/s3-remove-halfway.probe.test.ts` uses a fake S3 client whose CopyObject
  throws; it observes `get` null, `list` empty, one hidden tombstone left at the live key, and a second
  `remove` rejected with `CanvasNotFoundError`. Probe passes.
- **Fix:** On copy failure, conditionally put the original document back (If-Match on the claimed object's
  ETag) and rethrow; or copy first and only then claim/delete. Do not leave a hidden live object that cannot be
  retried.

### R8. Minor — Save now while the unsaved-changes dialog is open drops the pending leave

- **Location:** `web/src/canvas/editor/document/useCanvasDocument.ts:237-239` (success clears
  `leaveActionRef.current` and `leavePrompt`).
- **Scenario:** A leave attempt fails offline and opens the Unsaved changes dialog. The user presses Cmd/Ctrl+S
  (the command is a global shortcut and is not suppressed while the dialog is open:
  `web/src/canvas/editor/useEditorShortcuts.ts:30`). The save succeeds.
- **What happens:** The dialog closes, the canvas is saved, but the pending leave action is discarded; the user
  remains on the canvas and must press Back again. The dialog disappearing looks as if the leave completed.
- **What should happen:** After a successful manual save with a pending leave, either continue the leave or
  leave the dialog open so the user can choose.
- **Confirmed:** `.scratch/review/save-now-drops-leave.probe.test.tsx` opens the prompt via a failed `back()`,
  then calls `save()` successfully and observes `leavePrompt === null` with `onBack` never called. Probe
  passes.
- **Fix:** In the success branch, if `leaveActionRef.current` is set, call it instead of clearing it; or make
  Save now a no-op while the dialog is open.

### R9. Nit — Identical ignored warnings conflict when their `createdAt` timestamps differ

- **Location:** `packages/canvas-contract/src/merge.ts:236-244` (compares whole suppression values with
  `deepEqual`).
- **Scenario:** Two editors ignore the same warning (same fingerprint, code, target, reason) at different
  times. The `validationSuppressions` objects differ only in `createdAt`.
- **What happens:** Both sides are considered changed, the values are not deep-equal, and the merge raises a
  setting conflict for `validationSuppressions`. The remote object wins. This is a spurious conflict on a
  semantically identical suppression.
- **What should happen:** Same-fingerprint additions should merge as one, using the remote item without a
  conflict when the meaningful fields agree. A conflict is still appropriate when the reason (or target/code)
  differs, as the existing test pins.
- **Confirmed:** `.scratch/review/merge-suppression-timestamp.probe.test.ts` merges the same fingerprint with
  timestamps one second apart and observes one `setting` conflict. Probe passes.
- **Fix:** Compare suppression fields that matter (`code`, `targetId`, `reason`) or just the fingerprint for
  additions; keep `createdAt` out of conflict detection.

## 3. The five areas

### 3.1 Races, locking, and cost

- **Found:** R2 (Keep mine snapshot), R3 (auto-merge leave trap), R4 (double save), R5 (status during the
  follow-up), R7 (S3 half-way remove), R8 (manual save drops leave).
- **Save while saving / explicit save:** `runSave` returns the in-flight promise; the autosave timer is cleared
  by the `saving` dependency. No parallel PUT was found. The join ignores a different override, but only
  Keep-mine supplies one, and a second Keep-mine has the same payload, so no defect was confirmed.
- **Edit during a save:** The revision counter plus immediate follow-up sends the newer canvas and the new
  ETag; the tests cover nodes and flags. A negative probe with a synchronous `flushSync` commit
  (`.scratch/review/stale-localref.probe.test.tsx`) still sent `reviewMode: publish`, so the passive-effect
  `localRef` window was not reproduced.
- **409 during an in-flight loop:** The next request uses the newly adopted ETag; a second 409 applies the
  latest merge. No defect found beyond R2/R3.
- **Keep mine during a save:** Not reachable in normal UI flow because a conflict blocks autosave and the only
  override caller is Keep mine itself. No defect confirmed.
- **Leave during a save:** `requestLeave` joins the in-flight promise. No parallel request. R8 covers the
  dialog/manual-save interaction.
- **Autosave timer vs explicit save:** The timer is keyed on `dirty`, `saving`, conflicts, and the leave
  prompt; no duplicate request was observed.
- **S3 conditional writes:** Create (`If-None-Match: *`), save, rename, and the remove claim (`If-Match`) send
  conditions; the contract test races memory/file/fake S3. R7 is the half-way remove gap. Live MinIO support
  for conditional PutObject was not exercised (no Docker/network).
- **Retries:** Offline retries back off to 30 s and stop scheduling while a dialog or conflict is open; no
  endless request loop was found. R3 is a leave block, not a retry loop.

### 3.2 Boundaries, types, and clocks

- **ETag handling:** The API etag is the document UUID; S3 stores that plus the object ETag returned by
  GetObject. Saves/renames compare the app etag, then write with `If-Match: <object ETag>`, and a precondition
  failure re-reads and returns a conflict. No app-etag/object-etag confusion found.
- **deletedAt read paths:** S3 `get` and `list` filter the tombstone, `save`/`rename`/`remove` reject it, and
  `download`/`import` reach it only through `get`/`create`. File uses a `.deleted` directory and memory deletes.
  No read path returns a deleted canvas. (R7 is the tombstone left after a failed archive copy.)
- **App-key merge:** Known and unknown `app` keys merge per key; same-value changes do not conflict; different
  changes create `kind: 'setting'`. Suppression add/remove survives per fingerprint. R9 is the timestamp-only
  conflict.
- **Migration gating:** `migrateCanvasForImport` upgrades old Systems and Database canvases and leaves current
  Systems v5 and Database v2 (no target) alone, as tested. The Database target gate is exactly
  `profileVersion === 1`; a missing/0 version on a legacy Database file would stay unmigrated, but the
  contract requires a positive version and the audit fixture is v1, so no defect was confirmed.
- **CORS:** With `CANVAS_CORS_ORIGIN` unset the middleware is not installed and no
  `Access-Control-Allow-Origin` is sent; with it set, only that origin is allowed and `ETag`/`If-Match` are
  exposed. Same-origin web, dev proxy, nginx, and Playwright setups do not need CORS. No defect found.
- **Unverified boundary:** A live S3/MinIO stack could reject `If-None-Match`/`If-Match` PutObject if the
  deployment is older than conditional-write support. The fake covers the code path only; this remains an
  unconfirmed deployment risk because Docker/network were prohibited.

### 3.3 UI stuck states and lifecycle

- **Found:** R1 (brand), R3 (offline auto-merge trap), R5 (lying status), R6 (silent conflict actions),
  R8 (Save now drops the leave).
- **Unsaved changes dialog:** One `leavePrompt` state, so it cannot open twice from the leave flow. Escape,
  backdrop, X, and Stay all call `onStay`; Stay is focused on mount. The dialog unmounts with the editor.
  No timer or listener leak was found. The dialog is `aria-modal` but does not trap Tab; not raised as a
  defect.
- **Browser Back/Forward:** The guard is installed only by the open editor and removed on unmount. Repeated
  Back while the dialog is open re-runs the leave attempt, but the second `proceed` targets the same history
  entry, so the retry still leaves to the user's second Back target. With nothing unsaved the guard returns
  false and normal history traversal runs. No defect found here. The guard adds history entries after a
  guarded Back; this is untidy but did not produce an incorrect destination in the traces.
- **List page with no editor:** `navigationGuard` is null, so Back/Forward behave normally. No defect found.
- **Stale closures:** The guard state and local canvas snapshot use refs updated by effects; the negative
  `flushSync` probe did not reproduce a stale flag send. `requestLeave` is passed through a ref so popstate
  sees current state. No additional defect confirmed.
- **Save promise after unmount:** A late resolution calls state setters on an unmounted component and can call
  the captured leave action. React ignores the state updates; no user-visible defect was found.

### 3.4 Spec honesty

| Commit | Claim | Review |
| --- | --- | --- |
| `9e0374a` Keep edits and conflicts until saved | Follow-up save, join, Keep-mine failure guard, honest offline label | Mostly true. R2 contradicts "keep edits until saved"; R5 is a status lie. |
| `1300f40` Guard every way out | Back, linked, trail save/stay; failed leave dialog; conflict blocks leave; browser hide | True for the named paths. R1 is an unguarded brand exit; R3 is a failed leave that produces no dialog. |
| `b727ca1` Reject stale S3 saves | Conditional save/rename/create, delete claim, cross-adapter race test | True in code and tests. R7 is the half-way remove behaviour. |
| `072aea9` Merge settings per key | Per-key merge, setting conflicts, suppression set merge | True. R9 is a spurious conflict on a timestamp-only difference. |
| `6be827b` Live database target | Hook and editor receive the live target | True in code. The new test calls `useProfileValidation` directly and would not fail if the `useCanvasValidation` pass-through were removed; the wiring has no direct regression test. |
| `ff10cff` Import migrations | Old Database files migrate; current files do not | True for the audit fixture and the new tests. The chain is duplicated from the document migrations (see 3.5). |
| `c88ac0a` No CORS default, advisory Review | No wildcard default; test pins accepted profile issues | CORS true. A8 is only partly evidenced: the advisory decision is a code comment plus a test; the API response and user docs do not state it, and `/download` remains ungated by design. |
| `2f40568` Browser Back guard | Unsaved Back saves first; failure opens the dialog | True by code and E2E change. There is no unit test for `navigation.ts`; the only evidence is the E2E test, which was not run here. |
| `9a832d3` CI once | CI no longer repeats `make e2e-prod` | No break: `verify` still depends on `e2e-prod` in the Makefile. |
| `408a183` Infra spec | Docs only | No product, test, config, or build impact found. |
| `d2da40f`, `8b79c23` | Concurrent UX audit docs | Docs only; left untouched. |

Test quality notes:

- The A6 test exercises `useProfileValidation` directly, so deleting the `databaseTarget` pass-through in
  `useCanvasValidation` would leave it green.
- The S3 contract test only asserts `IfMatch` is defined, not that it equals the read object ETag; the
  end-to-end fake behaviour catches a wrong value, but the assertion itself is weak.
- The navigation guard has no unit test; the E2E browser-Back step would fail if the guard were removed, but it
  was not run in this review.
- The new tests for A1/A2/A3 are genuinely red-first against the old hook: the stale-save, flag-during-save,
  Back-failure, conflict-Back, and Keep-mine-failure tests all require the new behaviour.

### 3.5 DRY and restraint

- **R4** is duplicated save logic in the linked-canvas flow; the pre-save and `leave` should be one path.
- `packages/canvas-contract/src/migrations.ts:413-428` (`migrateCanvasForImport`) duplicates the order and gating
  of `canvasDocumentMigrations` instead of sharing the steps. It already differs from the document chain for a
  Database v2 canvas with no target (the document chain would add `postgres`; import deliberately does not).
  That divergence is tested, but the duplicated chain is a drift risk. Nit.
- `web/src/canvas/editor/EditorDialogs.tsx:17-22` (`SETTING_CONFLICT_LABELS`) duplicates the app key names
  defined by the contract helpers; a rename would silently fall back to the raw key. Nit.
- `useCanvasDocument` returns both `dirty` and the derived `hasUnsavedWork`; `dirty` is still used internally
  and by tests, so it is not dead, but the two public flags invite accidental use of the weaker one. Nit.
- No needless abstraction or out-of-scope product change was found. The S3/memory create id-collision
  hardening is adjacent to A4 and justified by the contract test.

## 4. Audit finding status

| Finding | Status | Evidence |
| --- | --- | --- |
| A1 In-app navigation discards unsaved/conflicted work | **Partly fixed** | Back, trail, linked, and browser Back are guarded and tested; the brand still discards (R1), and a conflict-free auto-merge blocks leave with no dialog (R3). |
| A2 Stale save completion clears newer edits/flags | **Fixed** | Revision loop and flag tests; negative `flushSync` probe. R5 is cosmetic status only. |
| A3 Failed Keep mine clears the conflict guard | **Partly fixed** | Failure keeps the conflict bar and local version (test); but Keep mine saves the pre-conflict snapshot, so later edits are lost while dirty is cleared (R2). |
| A4 S3 saves/rename/remove have no conditional write | **Fixed** | Conditions on create/save/rename/remove claim; contract races pass for memory, file, fake S3. R7 is the half-way archive copy gap. |
| A5 App flags merge last-writer-wins | **Fixed** | Per-key merge plus setting conflicts and suppression set merge; R9 is a minor timestamp-only conflict. |
| A6 Review uses the saved database target | **Fixed in code** | `databaseTarget` flows to `useProfileValidation` and its memo; test covers the hook. The test does not cover the `useCanvasValidation` pass-through. |
| A7 Import bypasses canvas migrations | **Fixed** | `normalizeImportedCanvas` runs the profile/version-gated chain; old v1 Database gains `postgres`, current v2 stays unset. |
| A8 Review rules advisory only | **Partly fixed** | PUT accepts a known profile issue and a test pins it; a code comment documents the decision. No API-visible or user-facing statement, and `/download` remains ungated by design. |
| A12 CORS defaults to wildcard | **Partly fixed (CORS part)** | No middleware and no ACAO by default; configured origin, ETag exposure, and If-Match preflight are tested. Auth and tenant isolation from A12 are untouched and still open. |

## 5. Checks actually run

| Check | Result |
| --- | --- |
| `npm test` | Pass: web 186, api 40, contract 327; mcp no test files |
| `npx vitest run --root web src/canvas/editor/document/useCanvasDocument.test.tsx` | Pass: 12 tests |
| `npx vitest run --root api src/store/canvasStore.contract.test.ts` | Pass: 15 tests |
| `npm run typecheck` | Pass, all workspaces |
| `npm run lint` | Pass, all workspaces |
| `npx vitest run .scratch/review` | Pass: 10 files, 10 tests (9 defect probes plus 1 negative localRef probe) |
| Playwright / `make verify` | Not run (headless rule, ports in use) |
| Docker / live MinIO | Not run (hard rule) |

Probe files and outcomes (all in `.scratch/review/`, all passing because they assert the observed defect):

| Probe | Confirms |
| --- | --- |
| `brand-leave.probe.test.tsx` | R1: brand leaves with zero save attempts |
| `keep-mine-after-edit.probe.test.tsx` | R2: Keep mine saves the pre-conflict node and clears dirty after a later edit |
| `leave-after-merge.probe.test.tsx` | R3: conflict-free merge blocks Back with no dialog, including after an offline retry |
| `linked-profile-save.probe.test.tsx` | R4: two PUTs for one linked-canvas open |
| `follow-up-save-status.probe.test.tsx` | R5: `saving` true while status is `dirty` |
| `conflict-rename-download.probe.test.tsx` | R6: rename/download silently no-op with no error during conflict |
| `s3-remove-halfway.probe.test.ts` | R7: hidden tombstone, failed copy, 404 on retry |
| `save-now-drops-leave.probe.test.tsx` | R8: successful Save now clears the prompt without leaving |
| `merge-suppression-timestamp.probe.test.ts` | R9: same fingerprint, different `createdAt`, setting conflict |
| `stale-localref.probe.test.tsx` | Negative control: a synchronously committed flag change is still sent |
