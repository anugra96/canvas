// Check the AWS Terraform export with the real AWS provider: terraform fmt -check and terraform validate
// on a fixed set of design canvases. Never runs plan or apply, and passes no AWS credentials.
// The provider version is pinned by scripts/terraform-validate.lock.hcl; providers are cached in
// .terraform-validate/plugin-cache (git-ignored), so only the first run downloads (about 150 MB).
// To move to a newer provider, run in an empty folder holding the writer's terraform block:
//   terraform providers lock -platform=darwin_arm64 -platform=linux_amd64
// and copy its .terraform.lock.hcl over scripts/terraform-validate.lock.hcl.
// Usage: npx tsx scripts/terraform-validate.ts (or make terraform-validate)
import { spawnSync } from 'node:child_process'
import console from 'node:console'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { exportTerraform } from '../packages/canvas-contract/src/infra/terraform'
import type { CanvasEdge, CanvasNode, JsonCanvas } from '../packages/canvas-contract/src/jsonCanvas'

const root = fileURLToPath(new URL('..', import.meta.url))
const workDir = join(root, '.terraform-validate')
const lockFile = join(root, 'scripts', 'terraform-validate.lock.hcl')
const paymentsFixture = join(root, 'packages/canvas-contract/src/infra/fixtures/expected/payments-platform-small.tf')

function system(id: string, kind: string, name: string, extra: Record<string, string> = {}): CanvasNode {
  return {
    id,
    type: 'text',
    x: 0,
    y: 0,
    width: 320,
    height: 200,
    text: id,
    app: { entityType: 'system', fields: { name, kind, ...extra } },
  } as CanvasNode
}

function canvas(nodes: CanvasNode[], uses: Array<[from: string, to: string]>): JsonCanvas {
  const edges = uses.map(([fromNode, toNode]) => (
    { id: `${fromNode}-${toNode}`, fromNode, toNode, app: { relationType: 'uses' } } as CanvasEdge
  ))
  return { nodes, edges }
}

// Every wiring row, from an ECS caller and from a Lambda caller.
const wiring = canvas(
  [
    system('ecs-caller', 'service', 'Orders Service'),
    system('lambda-caller', 'service', 'Pricing Service', { runsOn: 'lambda' }),
    system('ecs-worker', 'worker', 'Email Worker'),
    system('lambda-worker', 'worker', 'Audit Worker', { runsOn: 'lambda' }),
    system('ecs-target', 'service', 'Inventory Service'),
    system('lambda-target', 'service', 'Tax Service', { runsOn: 'lambda' }),
    system('database', 'database', 'Orders DB'),
    system('email-queue', 'queue', 'Email Jobs'),
    system('audit-queue', 'queue', 'Audit Events'),
    system('storage', 'storage', 'Order Exports'),
    system('stripe', 'external', 'Stripe', { url: 'https://api.stripe.com' }),
    system('carrier', 'external', 'Carrier API'),
  ],
  [
    ['ecs-caller', 'database'],
    ['ecs-caller', 'email-queue'],
    ['ecs-caller', 'storage'],
    ['ecs-caller', 'ecs-target'],
    ['ecs-caller', 'lambda-target'],
    ['ecs-caller', 'stripe'],
    ['lambda-caller', 'database'],
    ['lambda-caller', 'audit-queue'],
    ['lambda-caller', 'storage'],
    ['lambda-caller', 'ecs-target'],
    ['lambda-caller', 'lambda-target'],
    ['lambda-caller', 'carrier'],
    ['ecs-worker', 'email-queue'],
    ['lambda-worker', 'audit-queue'],
  ],
)

// Two ECS APIs (load balancers) and two Lambda APIs (API Gateways), calling and called.
const apis = canvas(
  [
    system('ecs-api', 'api', 'Checkout API'),
    system('ecs-api-2', 'api', 'Admin API'),
    system('lambda-api', 'api', 'Public API', { runsOn: 'lambda' }),
    system('lambda-api-2', 'api', 'Webhooks API', { runsOn: 'lambda' }),
    system('ecs-service', 'service', 'Billing Service'),
    system('lambda-service', 'service', 'Quote Service', { runsOn: 'lambda' }),
    system('ecs-client', 'service', 'Partner Sync'),
  ],
  [
    ['ecs-api', 'ecs-service'],
    ['ecs-api', 'lambda-service'],
    ['lambda-api', 'ecs-service'],
    ['lambda-api', 'lambda-service'],
    ['ecs-client', 'ecs-api-2'],
    ['ecs-client', 'lambda-api-2'],
  ],
)

// ECS and Lambda jobs, each with a valid schedule and with a blank one (which becomes an input).
const jobs = canvas(
  [
    system('ecs-cron', 'job', 'Ledger Rollup', { schedule: 'cron(0 3 * * ? *)' }),
    system('ecs-blank', 'job', 'Nightly Report'),
    system('lambda-rate', 'job', 'Cleanup Job', { runsOn: 'lambda', schedule: 'rate(1 day)' }),
    system('lambda-blank', 'job', 'Reindex Job', { runsOn: 'lambda', schedule: ' ' }),
    system('database', 'database', 'Ledger DB'),
    system('queue', 'queue', 'Report Jobs'),
    system('storage', 'storage', 'Report Archive'),
    system('service', 'service', 'Ledger Service'),
  ],
  [
    ['ecs-cron', 'database'],
    ['ecs-cron', 'queue'],
    ['ecs-cron', 'service'],
    ['ecs-blank', 'storage'],
    ['lambda-rate', 'database'],
    ['lambda-rate', 'storage'],
    ['lambda-rate', 'service'],
    ['lambda-blank', 'queue'],
  ],
)

const cases: Array<{ name: string; main: () => string }> = [
  { name: 'payments-fixture', main: () => readFileSync(paymentsFixture, 'utf8') },
  { name: 'wiring', main: () => exportTerraform(wiring, { title: 'Wiring check' }) },
  { name: 'apis', main: () => exportTerraform(apis, { title: 'API entry' }) },
  { name: 'jobs', main: () => exportTerraform(jobs, { title: 'Scheduled jobs' }) },
  {
    name: 'jobs-only',
    main: () => exportTerraform(
      canvas([system('job', 'job', 'Weekly Export', { schedule: 'rate(7 days)' })], []),
      { title: '2024 Jobs!' },
    ),
  },
  { name: 'empty', main: () => exportTerraform({ nodes: [], edges: [] }, { title: 'Empty canvas' }) },
]

// No AWS credentials reach Terraform; validate never needs them.
const env: NodeJS.ProcessEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('AWS_')),
)
env.CHECKPOINT_DISABLE = '1'
env.TF_IN_AUTOMATION = '1'
env.TF_INPUT = '0'
env.TF_PLUGIN_CACHE_DIR = join(workDir, 'plugin-cache')
mkdirSync(env.TF_PLUGIN_CACHE_DIR, { recursive: true })

function terraform(cwd: string, args: string[]): { ok: boolean; output: string } {
  const result = spawnSync('terraform', [...args, '-no-color'], { cwd, env, encoding: 'utf8' })
  if (result.error) {
    console.error(`terraform-validate: cannot run terraform: ${result.error.message}`)
    process.exit(2)
  }
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}`.trim() }
}

const steps: Array<[label: string, args: string[]]> = [
  ['fmt -check', ['fmt', '-check', '-diff']],
  ['init', ['init', '-backend=false', '-lockfile=readonly']],
  ['validate', ['validate']],
]

function check(name: string, main: string): boolean {
  const dir = join(workDir, 'cases', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'main.tf'), main)
  copyFileSync(lockFile, join(dir, '.terraform.lock.hcl'))
  for (const [label, args] of steps) {
    const result = terraform(dir, args)
    if (!result.ok) {
      console.error(`terraform-validate: FAIL ${name} (${label})\n${result.output}\n`)
      return false
    }
  }
  console.log(`terraform-validate: ok ${name}`)
  return true
}

let failed = 0
for (const { name, main } of cases) {
  if (!check(name, main())) failed += 1
}

if (failed > 0) {
  console.error(`terraform-validate: ${failed} of ${cases.length} canvases failed; outputs are in ${join(workDir, 'cases')}`)
  process.exit(1)
}
console.log(`terraform-validate: all ${cases.length} canvases pass terraform fmt -check and terraform validate`)
