import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { parse } from 'yaml'

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const expression = value => `$` + `{{ ${value} }}`
const ci = parse(read('.github/workflows/ci.yml'))
const publish = parse(read('.github/workflows/publish.yml'))
const config = JSON.parse(read('.github/xova.json'))
const release = JSON.parse(read('.release-it.json'))
const revision = ci.jobs.ci.uses.split('@')[1]

it('calls the standard workflows and release preset at one immutable revision', () => {
  expect(revision).toMatch(/^[0-9a-f]{40}$/)
  expect(ci.jobs.ci.uses).toBe(`xova-dev/actions/.github/workflows/ci.yml@${revision}`)
  expect(publish.jobs.tag.uses).toBe(`xova-dev/actions/.github/workflows/tag.yml@${revision}`)
  expect(release).toEqual({
    extends: [`github:xova-dev/actions/config#${revision}`],
    git: { requireBranch: 'main' },
  })
  expect(ci.on.pull_request).toBeNull()
  expect(ci.on.push).toEqual({
    branches: ['main'],
  })
  expect(ci.on.workflow_dispatch.inputs.full).toMatchObject({ type: 'boolean', default: false })
  expect(ci.jobs.ci.with.full).toBe(expression('inputs.full || false'))
  expect(ci.permissions).toEqual({ contents: 'read' })
  expect(ci.jobs.ci.secrets).toBeUndefined()
  expect(publish.on).toEqual({
    push: {
      tags: ['v*'],
    },
  })
  expect(publish.permissions).toEqual({ 'contents': 'write', 'actions': 'read', 'id-token': 'write' })
  expect(publish.jobs.tag.secrets).toEqual({
    CLOUDFLARE_ACCOUNT_ID: expression('secrets.CLOUDFLARE_ACCOUNT_ID'),
    CLOUDFLARE_API_TOKEN: expression('secrets.CLOUDFLARE_API_TOKEN'),
  })
})

it('checks source, then tests installed consumers on the Linux host, Node floor and Windows', () => {
  expect(config.checks.full).toContain('pnpm release:check')
  expect(config.checks.docs).toContain('pnpm lint')
  for (const command of [config.checks.full, config.checks.docs])
    expect(command).toContain('test/scripts/release-workflows.test.js')
  expect(config.checks.matrix.include).toEqual([
    { 'os': 'ubuntu-latest', 'node-version': '24.x', 'profile': 'full' },
    { 'os': 'ubuntu-latest', 'node-version': '22.18.0', 'profile': 'platform' },
    { 'os': 'windows-latest', 'node-version': '24.x', 'profile': 'platform' },
  ])
  expect(config.checks.matrix.command).toMatch(/^pnpm test && .*pnpm test:pack --profile "\$XOVA_MATRIX_PROFILE"$/)
  for (const key of ['TMPDIR', 'TEMP', 'TMP'])
    expect(config.checks.matrix.command.split(' ')).toContain(`${key}="$RUNNER_TEMP"`)
})

it('publishes the verified tarball and serves stable documentation from the configured Worker', () => {
  expect(config.npm).toMatchObject({
    'verify-command': 'pnpm build',
    'tarball-verify-command': 'pnpm test:pack --profile package',
    'environment': 'npm-publish',
  })
  expect(config.artifact).toMatchObject({
    'provider': 'cloudflare-workers',
    'kind': 'bundle',
    'worker-name': 'xova-matrix-docs',
    'wrangler-config': 'server/wrangler.json',
    'environment': 'docs-production',
    'output-directory': 'docs/.output',
    'deployment-policy': 'latest-stable',
    'check-command': 'pnpm docs:typecheck',
    'build-command': 'pnpm docs:build:worker',
  })
  expect(config.artifact['deployment-branch']).toBeUndefined()
  const worker = JSON.parse(read('docs/wrangler.jsonc'))
  expect(worker.name).toBe(config.artifact['worker-name'])
  expect(worker.routes).toEqual([
    { pattern: 'matrix.xovajs.com', custom_domain: true },
  ])
  expect(worker.d1_databases).toEqual([
    { binding: 'DB', database_name: worker.name },
  ])
})

it.skipIf(!process.env.XOVA_ACTIONS_ROOT)('validates caller contracts and event plans against the clean pinned toolkit', async () => {
  const root = resolve(process.env.XOVA_ACTIONS_ROOT)
  const git = args => execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  expect(git(['rev-parse', 'HEAD']).trim()).toBe(revision)
  git(['diff', '--quiet', '--no-ext-diff'])
  git([
    'diff',
    '--cached',
    '--quiet',
    '--no-ext-diff',
  ])
  for (const call of [ci.jobs.ci, publish.jobs.tag]) {
    const path = call.uses.split('@')[0].replace('xova-dev/actions/', '')
    const contract = parse(readFileSync(resolve(root, path), 'utf8')).on.workflow_call
    for (const field of ['inputs', 'secrets']) {
      const supplied = (field === 'inputs'
        ? call.with
        : call.secrets) || {}
      for (const name of Object.keys(supplied)) expect(contract[field]).toHaveProperty(name)
      for (const [name, definition] of Object.entries(contract[field])) {
        if (definition.required)
          expect(supplied).toHaveProperty(name)
      }
    }
  }
  const { parseProjectConfig, workflowPlan } = await import(pathToFileURL(resolve(root, 'dist/project-config.mjs')).href)
  for (const [entry, ref] of [
    ['ci', 'refs/heads/main'],
    ['tag', 'refs/tags/v1.0.0'],
  ]) {
    const parsed = parseProjectConfig(config, entry)
    expect(workflowPlan(config, parsed, entry, ref, 'push')).toMatchObject({
      code: true,
      build: true,
      publish: entry === 'tag',
      deploy: entry === 'tag',
    })
  }
})
