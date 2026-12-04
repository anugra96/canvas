# Infrastructure export: AWS with Terraform

Status: Draft (2026-11-30), not built. Decided by the owner on 2026-11-30: AWS first, Terraform first.
CloudFormation comes later from the same plan. Applies to Systems canvases. Same pattern as
`database-targets.md`: one neutral model, one platform adapter, Review says what blocks export.

## Decision

A Systems canvas stays a neutral architecture model. A **Platform** (AWS today) can be chosen at any
time. The platform adds:

- a **Runs on** choice per System card, with a default per kind, so most cards need no input;
- `aws_` Review issues: what is missing or cannot be deployed;
- **Export Terraform**: one `main.tf` that passes `terraform fmt` and `terraform validate`.

```text
Systems model ──► Deployment plan (pure) ──► Terraform writer ──► main.tf
                        │                   └─ CloudFormation writer (later)
                        └──► aws_ Review issues
```

The plan is the only place that decides what becomes a resource. The writers and Review read it, so
the export and Review cannot disagree (lesson from the SQLite target, `fee3fa1`).

## Platform

Stored as `app.platform` on the canvas root: absent (not chosen) or `aws`. Set in the canvas settings
dialog. No migration: absent means today's behaviour. Export Terraform is off until a platform is set,
with the reason shown.

## What becomes a resource (Phase 1)

| Card kind | Runs on (default first) | Terraform |
| --- | --- | --- |
| service, api | ECS Fargate; Lambda | ECS service + task definition + log group + ECR repository + task role + security group; or Lambda function + role |
| worker | ECS Fargate; Lambda | as above; Lambda gets an SQS event source mapping |
| database | RDS PostgreSQL | DB instance with `manage_master_user_password`, subnet group, security group |
| queue | SQS | queue + dead-letter queue (redrive) |
| storage (new kind) | S3 | bucket + public access block + encryption + versioning |
| job | not in Phase 1 | Review warning; Phase 2 adds schedules |
| external, cli | not deployed | external: a variable for its URL |

Shared: provider with a `region` variable, one ECS cluster when the plan has a container, tags
(`Canvas`, `System`, `Team` from the group owner). The network is an input: `vpc_id` and
`private_subnet_ids` variables; the export does not create a VPC. Container images are variables
(`<name>_image`). No secrets in the file.

## Wiring from lines

Only a `uses` line from caller to callee wires resources. Names are normalised to Terraform
identifiers; a collision is a Review error.

| Line | Effect |
| --- | --- |
| A uses database D | ingress 5432 from A to D; env `D_HOST`, `D_SECRET_ARN`; A may read D's managed secret; a Lambda caller joins the VPC with its own security group and VPC access |
| A uses queue Q (A is not a worker) | A may send to Q; env `Q_QUEUE_URL` |
| worker W uses queue Q | W may receive and delete from Q; Lambda: event source mapping |
| A uses storage S | A may get and put objects in S; env `S_BUCKET` |
| A uses service or api B on ECS | ingress from A to B on B's port; env `B_URL` (Phase 2: service discovery); a Lambda caller joins the VPC with its own security group and VPC access |
| A uses service or api B on Lambda | env `B_FUNCTION_NAME`; A may invoke `aws_lambda_function.B`; no ingress rule |
| A uses external E | env `E_URL` from variable `e_url` |
| other relations | no infrastructure |

## Review (`aws_` codes, only when the platform is aws)

| Code | Severity | When |
| --- | --- | --- |
| `aws_not_exported` | warning | a card the plan cannot deploy yet (job, SQLite-target database) |
| `aws_queue_no_consumer` | warning | a queue no worker uses |
| `aws_public_entry_missing` | warning | an api card: Phase 1 creates no public load balancer |
| `aws_name_collision` | error | two cards normalise to the same Terraform name |
| `aws_database_engine` | warning | a database linked to a Database canvas whose target is not PostgreSQL |
| `aws_service_discovery_missing` | warning | a service or api on ECS is called by another system; Phase 1 sets its URL to the ECS service name, which does not resolve until service discovery is added |

## Proof

- Table-driven unit tests for the plan: each kind and runtime, each wiring row, each issue.
- A payments-platform fixture canvas exports a `main.tf` that passes `terraform fmt -check` and
  `terraform validate` (after `terraform init -backend=false`). Never `plan` or `apply`; no AWS
  credentials.

## Phases

| Phase | Work |
| --- | --- |
| 1 | Platform, Runs on, storage kind, plan, Terraform writer for the table above, `aws_` Review |
| 2 | Public entry (load balancer or API Gateway) for api cards, scheduled jobs, service discovery, DynamoDB from a Database canvas |
| 3 | CloudFormation writer from the same plan |
| 4 | One "Implementation pack" export: Terraform, OpenAPI, DDL, database document, README |

## Open questions

1. Network as input (proposed) or created by the export.
2. Where CI gets Terraform and the AWS provider for `terraform validate` (proposed: `make verify`
   runs it when `terraform` is installed; CI adds a setup step with a provider cache).
