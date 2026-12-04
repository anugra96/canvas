# Recipe: design a system architecture by hand

Profile: Systems. Five card types, one note type, four line types. Lines carry
the meaning, so their direction matters.

```text
Create canvas (Systems) → cards (Actor, System, Repository, Artifact, Schema)
  → lines (Connect + Line relation) → notes → Owners (group + Group owner)
  → Replan layout → Apply preview → Review → Export → Download Canvas file
  (optional: Settings → Platform AWS → Runs on → Download Terraform (AWS))
```

## 1. Cards

1. `Add` → `menuitem "<Type>"`. The new card is selected: double-click
   `.react-flow__node.selected` at once, before anything changes the selection.
2. The editor is `dialog "Edit <Type>"` (Schema: `dialog "Edit schema contract"`).
3. Fill the fields, then `Done`. The card is now `group "<Type> <Name>"`.

| Card | Use for | Fields (label) |
| --- | --- | --- |
| System | Anything that runs | `Name`, `Kind` (`service`, `api`, `database`, `queue`, `worker`, `job`, `cli`, `external`, `storage`), `Runs on` (AWS only; `service`, `api`, `worker`, `job`), `Schedule` (AWS job only; `rate(...)`, `cron(...)`, or `at(...)`), `Owner`, `URL`, purpose (Markdown) |
| Actor | A person, role, or team | `Name`, `Kind` (`person`, `role`, `team`), purpose (Markdown) |
| Repository | Where code lives | `Name`, `URL`, `Owner`, purpose (Markdown) |
| Artifact | A built output (image, model, dataset) | `Name`, `Kind`, `Version`, `URI`, `Owner`, `Purpose`, Schema radio (`None`, `Define here`, `Use shared`) |
| Schema | A data contract | `Name`, `Version`, `Owner`, `Kind`, `Status`; fields in the `Fields` tab |
| Note | Context, decision, risk, question | `Name`, `Kind` (`note`, `decision`, `risk`, `question`), body (Markdown) |

Rules:

- **Selects:** use `getByRole('combobox', { name: 'Kind', exact: true })`.
  `getByLabel('Kind')` does not match because the label text includes the options.
- **Markdown text** (System, Actor, Repository and Note purpose or body): fill
  `getByRole('textbox', { name: 'Markdown preview', exact: true })`. Artifact uses
  a plain `Purpose` field.
- **Pick the kind, not a new type.** A database, queue, scheduled job, or
  third-party service is a System with that kind. Do not model it as a note.
- **One fact, one card.** Put decisions and risks in a Note with that kind,
  then link the note to the card it is about.

## 2. Owners

Once the Systems are placed, group the ones one team owns and give the group an
owner. A group with an owner is a team boundary; a group without one stays visual.

1. Select the cards that belong together, then `button "Group"` in the
   selection toolbar.
2. Click the group's empty edge so the toolbar says `1 selected` (the group
   only, not its cards).
3. Choose `combobox "Group owner"` and pick an Actor card. The group outline
   turns solid and the label shows the owner, e.g. `Payments · Finance team`.
   `No owner` makes it a plain group again.
4. Repeat for each team.

Review reports ownership issues under `Ownership`: `System outside any owned group`,
`Group owner missing`, `Database used by more than one team`, and
`Call skips the other team's API`. The first two are Publish warnings. They run
only once a group has an owner. `More canvas actions` → `Settings` (or the
`Platform` badge) opens `dialog "Systems settings"`; `checkbox "Ownership checks"`
there turns owners and these checks off for the canvas (the owners stay saved).

## 3. Lines

Draw lines with the toolbar, not by dragging:

1. Press `Escape`. Click the source card `group "<Type> <Name>"`.
2. Click `button "Connect"` (it changes to "Click a card"). Click the target card.
3. The new line is selected. Choose `getByLabel('Line relation')`.
4. `Escape` cancels Connect mode.

| Relation | From → To | Means |
| --- | --- | --- |
| `uses` | Actor, System, Repository → System, Repository, Artifact, Schema; Schema → Schema | Calls, reads, writes, runs, or depends on |
| `produces` | System, Repository → Artifact | Builds or writes this output |
| `defines` | System, Repository → Schema | Owns this contract |
| `relates_to` | Note → any card (or any card → Note) | Context for that card |

Direction rule: **the line points from the actor of the sentence.** "Tasks API
uses Tasks DB" is a line from Tasks API to Tasks DB. A line that breaks the
table appears as an issue in `Review`.

After drawing a `uses` line to a System with kind `api`, keep the line selected
and choose `combobox "Endpoint"`. It lists the linked API canvas's endpoints as
`METHOD /path`; the choice becomes the line label and the Sequence message.
`No endpoint` clears it.

A System with kind `database` opens its Database canvas with
`button "Create or open Database canvas"` in its editor. The first click creates
and links a Database canvas titled after the card; click again to open it. An
API System uses `button "Create or open API canvas"` the same way.

## 4. Levels (Context, Containers, Components, Contracts)

`Views` shows the canvas at four levels. A card folds into the card that
**leads to it**:

| Card | Folds into |
| --- | --- |
| System kind `job` | the System, Repository, or Actor that `uses` it |
| System kind `database` or `queue` | the one System that `uses` it |
| Repository | the System that `uses` it |
| Artifact | the System or Repository that `produces` it |
| Schema | the System or Repository that `defines` it |

`Review` shows "Unassigned at level" when a card has no such parent, or when a
database has two or more users. It is a warning, not an error.

## 5. AWS platform and Terraform

1. Open `More canvas actions` → `Settings`, or click `button "Platform: No platform"`.
   In `dialog "Systems settings"`, choose `combobox "Platform"` → `AWS` and
   `button "Save"`. The badge beside Systems now reads `AWS`.
2. Open a System with kind `service`, `api`, `worker`, or `job`. The editor
   gains `combobox "Runs on"`: `ECS Fargate` (`ecs_fargate`, the default) or
   `Lambda` (`lambda`). Other kinds and canvases without AWS hide it. A `job`
   also gains `textbox "Schedule"`; enter `rate(1 day)`, `cron(0 3 * * ? *)`,
   or `at(...)` (`Fix` on its Review error opens that field).
3. `Review` adds an `AWS` category from the same deployment plan as the export:
   `Not exported to AWS`, `Queue has no consumer`, `AWS name collision`, `AWS
   name too long`, `Database engine not PostgreSQL`, and `Invalid job schedule`.
   The checklist gains `No AWS errors`.
4. `Export` → `button "Download Terraform (AWS)"` writes `<title>.tf` (the
   `main.tf` content). The header lists the inputs to set first: the VPC,
   subnets, container images, and HTTPS certificates. API cards get a public
   entry: a load balancer for ECS or API Gateway for Lambda. A job gets a
   scheduler schedule and role. Without a platform the row shows
   `button "Choose AWS in Settings"`.

## 6. Finish

1. `More canvas actions` → `Replan layout`, after the lines exist (the layout
   follows them; before that it stacks the cards in one column). The preview
   opens as `region "Layout preview"`; click `button "Apply"` to move the cards.
   Escape or `button "Cancel"` discards the preview and leaves positions alone.
2. `Review` (toolbar) lists issues. Close it with `button "Close review"` before
   you use the toolbar again: the panel covers it.
3. `Export` → `button "Download Canvas file"`. Check the cards
   (`app.entityType`, `app.fields`) and lines (`app.relationType`) in the file.

## Failure signs

| Sign | Meaning |
| --- | --- |
| Line label "Define relation" | The line has no relation yet. Select it and set `Line relation` |
| `Line relation` not found | No single line is selected. Connect again, or click the line |
| Toolbar click times out | The Review panel or an editor covers it. Close it first |
