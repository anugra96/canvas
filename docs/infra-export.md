# Infrastructure export: AWS with Terraform

Status: Phase 1 built (`a54817d` to `fd4e6a2`). Phase 2 specified on 2026-12-03 after the owner chose
"Phase 2 export": naming, service discovery, public entry, and scheduled jobs (DynamoDB waits for the
DynamoDB Database target). Decided by the owner on 2026-11-30: AWS first, Terraform first.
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
| job | ECS Fargate; Lambda | Phase 2: task definition (no ECS service) or Lambda function, plus an EventBridge Scheduler schedule (see "Scheduled jobs") |
| external, cli | not deployed | external: a variable for its URL; Phase 2: its default is the card's URL when that is an http(s) URL |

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
| A uses service or api B on ECS | ingress from A to B on B's port; env `B_URL` = `http://<b-dns-name>.<namespace>:<port>` through service discovery (Phase 2); a Lambda caller joins the VPC with its own security group and VPC access |
| A uses service or api B on Lambda | env `B_FUNCTION_NAME`; A may invoke `aws_lambda_function.B`; no ingress rule |
| A uses external E | env `E_URL` from variable `e_url` |
| other relations | no infrastructure |

## Review (`aws_` codes, only when the platform is aws)

| Code | Severity | When |
| --- | --- | --- |
| `aws_not_exported` | warning | a card the plan cannot deploy yet (SQLite-target database) |
| `aws_queue_no_consumer` | warning | a queue no worker uses |
| `aws_name_collision` | error | two cards normalise to the same Terraform name |
| `aws_name_too_long` | error | Phase 2: a card name normalises to more than 30 characters; the card is left out, as with a collision |
| `aws_database_engine` | warning | a database linked to a Database canvas whose target is not PostgreSQL |
| `aws_schedule_invalid` | error | Phase 2: a job's schedule is blank or is not `rate(...)`, `cron(...)`, or `at(...)`; the job is still exported and its schedule variable has no default |

Retired in Phase 2 (the plan no longer reports them; stored "ignored" entries for them stay in the file
and never match): `aws_public_entry_missing`, `aws_service_discovery_missing`.

## Phase 2

### Inputs header

`main.tf` starts with a comment that lists every variable without a default under "Set these before
terraform apply:" (for example `vpc_id`, `private_subnet_ids`, `public_subnet_ids`, images,
certificates, external URLs, and job schedules that are blank or invalid). The Export dialog's Terraform row says the
same in one line: you provide the VPC, subnets, container images, and HTTPS certificates.

### Naming

Problem: every name is `canvas-...`, so two exported canvases in one AWS account collide on
account-wide names (IAM roles, the ECS cluster), and long card names can pass the AWS name limits.

- Variable `name_prefix` (string). Its default comes from the canvas title: lower case, every run of
  other characters becomes `-`, starts with a letter, at most 20 characters, no trailing `-`; when
  nothing is left, `canvas`. A `validation` block requires `^[a-z][a-z0-9-]{0,19}$`.
- Every name that is unique per account or region uses `${var.name_prefix}-<dashed card name>`: IAM
  roles and inline policies, ECS services, log groups, security groups, Lambda functions, RDS
  identifiers, subnet groups and final snapshots, SQS queues, and API Gateway APIs. The ECS cluster is
  `var.name_prefix`. ECR repositories are `${var.name_prefix}/<dashed card name>`. S3 keeps
  `bucket_prefix`. Load balancers and target groups get no `name` (their limit is 32 characters; AWS
  generates one) and get a `Name` tag.
- A card name that normalises to more than 30 characters is the Review error `aws_name_too_long`.
  With a 20-character prefix, every generated name stays inside its AWS limit (for example, an IAM role
  is at most 64 characters).
- Terraform resource addresses (`aws_ecs_service.payments_service`) do not change.

### Service discovery

When at least one line calls a service or api that runs on ECS:

- one `aws_service_discovery_private_dns_namespace.main` named `${var.name_prefix}.internal` on
  `var.vpc_id` (the `vpc_id` description says the VPC needs DNS support and DNS hostnames);
- per called ECS service or api: `aws_service_discovery_service.<name>` named `<dashed card name>`,
  with `dns_config` (namespace, `MULTIVALUE`, one A record, TTL 10), and a `service_registries` block in
  its `aws_ecs_service`;
- callers get `B_URL = "http://${aws_service_discovery_service.b.name}.${aws_service_discovery_private_dns_namespace.main.name}:8080"`.

Lambda callers already join the VPC for these lines, so they resolve the private DNS name.

### Public entry

An api card is public; a service card stays internal.

| api runs on | Terraform |
| --- | --- |
| ECS Fargate | Application Load Balancer in `var.public_subnet_ids` (declared only when needed), `drop_invalid_header_fields = true`, its own security group (ingress 443 and 80 from `0.0.0.0/0`); HTTPS listener on 443 with `ELBSecurityPolicy-TLS13-1-2-2021-06` and `var.<name>_certificate_arn` (required input); HTTP listener on 80 that redirects to HTTPS (301); IP target group on the container port with health check path `var.<name>_health_check_path` (default `/health`, matcher `200-399`); ingress from the load balancer's security group to the api's security group on its port; in the ECS service: a `load_balancer` block, `health_check_grace_period_seconds = 60`, and `depends_on` the HTTPS listener; output `<name>_url` = `https://<load balancer DNS name>` |
| Lambda | API Gateway HTTP API with an `AWS_PROXY` integration (payload format 2.0), a `$default` route, and a `$default` stage with auto deploy, throttling (burst 100, rate 50), and access logs to its own log group (14 days); `aws_lambda_permission` for `apigateway.amazonaws.com` limited to the API's execution ARN; output `<name>_url` = the stage invoke URL |

Not in Phase 2: authorisers, WAF, custom domains, and load balancer access logs. The API checks its own
authentication.

### Scheduled jobs

- System field `schedule` ("Schedule", text, hint `rate(1 day)` or `cron(0 3 * * ? *)`), shown for
  kind job when the platform is AWS. `runsOn` is also shown for kind job.
- Job on ECS: ECR repository, log group, task role, security group, and a task definition without
  port mappings; no ECS service. Job on Lambda: function and role, as for other Lambdas.
- Per job, one `aws_scheduler_schedule`: `schedule_expression = var.<name>_schedule` (its default is
  the card's schedule when it is valid), `flexible_time_window { mode = "OFF" }`, and a target. ECS
  target: the cluster ARN, with `ecs_parameters` (task definition ARN, launch type `FARGATE`, private
  subnets, the job's security group, no public IP). Lambda target: the function ARN.
- Per job, one scheduler role (trusted by `scheduler.amazonaws.com`). ECS: it may `ecs:RunTask` on the
  job's task definition and `iam:PassRole` on the job's task role and the task execution role. Lambda:
  it may `lambda:InvokeFunction` on the function.
- Lines from a job wire like any other caller (a job that uses a queue sends to it).

## Proof

- Table-driven unit tests for the plan: each kind and runtime, each wiring row, each issue.
- `make terraform-validate` (`scripts/terraform-validate.ts`) runs `terraform fmt -check` and
  `terraform validate` (after `terraform init -backend=false`) on the payments fixture `main.tf` and
  on exports of fixed canvases: every wiring row from an ECS and a Lambda caller, ECS and Lambda
  APIs, ECS and Lambda jobs with valid and blank schedules, a jobs-only canvas, and an empty canvas.
  Never `plan` or `apply`; no AWS credentials (the script drops every `AWS_` variable).

## Phases

| Phase | Work |
| --- | --- |
| 1 | Platform, Runs on, storage kind, plan, Terraform writer for the table above, `aws_` Review |
| 2 | Naming, service discovery, public entry (load balancer or API Gateway) for api cards, scheduled jobs; DynamoDB from a Database canvas after the DynamoDB target |
| 3 | CloudFormation writer from the same plan |
| 4 | One "Implementation pack" export: Terraform, OpenAPI, DDL, database document, README |

## Open questions

1. Network as input (proposed) or created by the export.
2. Answered 2026-12-04: where CI gets Terraform and the AWS provider for `terraform validate`.
   `make verify` runs `make terraform-validate` when `terraform` is on PATH and prints one skip line
   when it is not. `scripts/terraform-validate.lock.hcl` pins `hashicorp/aws` (6.75.0, checksums for
   `darwin_arm64` and `linux_amd64`); init uses `-lockfile=readonly` and the git-ignored cache
   `.terraform-validate/plugin-cache`, so only the first run downloads the provider (about 150 MB).
   Without a lock file every init downloaded the provider again. CI: a `hashicorp/setup-terraform`
   step plus an `actions/cache` of that folder, keyed on the lock file, is proposed and waits for the
   owner, because a cache miss downloads the provider.
