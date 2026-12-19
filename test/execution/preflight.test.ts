import type { CommandTarget, ExecutionPlan } from '../../src/types.js'
import { mkdir, readdir, rmdir, symlink } from 'node:fs/promises'
import process from 'node:process'
import path from 'pathe'
import { describe, expect, it } from 'vitest'
import { normalizeMatrixConfig } from '../../src/config/index.js'
import { createExecutionPlan } from '../../src/execution/plan.js'
import { validateBatchExecution } from '../../src/execution/preflight.js'
import { temporaryDirectory } from '../helpers/temporary-directory.js'

async function batch(cwd: string, targets: Record<string, Partial<CommandTarget>>): Promise<ExecutionPlan> {
  const productNames = Object.keys(targets)
  for (const product of productNames)
    await mkdir(path.join(cwd, path.basename(product)), { recursive: true })
  const normalized = normalizeMatrixConfig({
    projects: Object.fromEntries(productNames.map(product => [
      product,
      {
        root: path.basename(product),
        targets: {
          dev: 'serve',
          build: 'build',
          dist: { command: 'package', outputDir: '../release', ...targets[product] },
        },
      },
    ])),
    products: Object.fromEntries(productNames.map(product => [
      product,
      {
        version: '1.0.0',
        variants: { desktop: product },
      },
    ])),
  })
  return createExecutionPlan({
    ...normalized,
    productNames,
    cwd,
    target: 'dist',
    envName: 'staging',
    externalEnv: {},
  })
}

describe('multi-product dist preflight', () => {
  it('checks dependency directories even without artifact delivery', async () => {
    const cwd = await temporaryDirectory('matrix-batch-')
    const plan = await batch(cwd, {
      alpha: {},
      beta: {
        dependsOn: [
          { variant: 'desktop', target: 'build' },
        ],
      },
    })
    await rmdir(path.join(cwd, 'beta'))
    await expect(validateBatchExecution(plan)).rejects.toThrow(/beta:desktop:build.*missing.*beta/)
  })

  it('identifies a continuous dependency of a later product', async () => {
    const cwd = await temporaryDirectory('matrix-batch-')
    const plan = await batch(cwd, {
      beta: {},
      alpha: {
        dependsOn: [
          { variant: 'desktop', target: 'dev' },
        ],
      },
    })
    await expect(validateBatchExecution(plan)).rejects.toThrow('continuous task alpha:desktop:dev')
  })

  it('allows clean reuse after archive and uncleaned reuse after move without creating future directories', async () => {
    const cwd = await temporaryDirectory('matrix-batch-')
    const plan = await batch(cwd, {
      'beta,qa': {
        artifacts: { mode: 'archive' },
      },
      'alpha': { artifacts: {} },
      'gamma': {
        artifacts: { clean: false },
      },
    })
    await validateBatchExecution(plan)
    expect((await readdir(cwd)).sort()).toEqual(['alpha', 'beta,qa', 'gamma'])
  })

  it('rejects collecting retained output through an aliased parent', async () => {
    const cwd = await temporaryDirectory('matrix-batch-')
    await mkdir(path.join(cwd, 'staging'))
    await symlink(path.join(cwd, 'staging'), path.join(cwd, 'alias'), 'junction')
    const plan = await batch(cwd, {
      beta: {
        artifacts: { mode: 'archive' },
        outputDir: '../staging/release/assets',
      },
      alpha: {
        artifacts: { clean: false },
        outputDir: '../alias/release',
      },
    })
    await expect(validateBatchExecution(plan)).rejects.toThrow('alpha:desktop:dist would reuse output from beta:desktop:dist')
  })

  it.each(['../alias', '../alias/beta/staging', '../alias/beta/staging/nested'])('protects prior delivery from a later output at %s', async (outputDir) => {
    const cwd = await temporaryDirectory('matrix-batch-')
    await mkdir(path.join(cwd, 'artifacts'))
    await symlink(path.join(cwd, 'artifacts'), path.join(cwd, 'alias'), 'junction')
    const plan = await batch(cwd, {
      beta: { artifacts: {} },
      alpha: { outputDir },
    })
    await expect(validateBatchExecution(plan)).rejects.toThrow('alpha:desktop:dist overlaps the artifact destination for beta')
  })

  it('does not deliver a link that a later build would overwrite', async () => {
    const cwd = await temporaryDirectory('matrix-batch-')
    await mkdir(path.join(cwd, 'release'))
    await symlink(path.join(cwd, 'release'), path.join(cwd, 'alias'), 'junction')
    const plan = await batch(cwd, {
      beta: {
        artifacts: { clean: false },
        outputDir: '../alias',
      },
      alpha: { artifacts: {} },
    })
    await expect(validateBatchExecution(plan)).rejects.toThrow('beta:desktop:dist cannot move a symlink')
  })

  it.skipIf(process.platform === 'win32')('rejects a delivery link traversing a moved directory before ..', async () => {
    const cwd = await temporaryDirectory('matrix-batch-')
    await mkdir(path.join(cwd, 'release'))
    await mkdir(path.join(cwd, 'delivered'))
    await symlink('release/../delivered', path.join(cwd, 'artifacts'))
    const plan = await batch(cwd, {
      alpha: { artifacts: {} },
      beta: { outputDir: 'different' },
    })
    await expect(validateBatchExecution(plan)).rejects.toThrow(/dangling symlink .*artifacts after moving .*release/)
  })

  it('rejects a source containing its own future delivery directory', async () => {
    const cwd = await temporaryDirectory('matrix-batch-')
    const plan = await batch(cwd, {
      beta: {},
      alpha: { artifacts: {}, outputDir: '../artifacts/alpha' },
    })
    await expect(validateBatchExecution(plan)).rejects.toThrow('alpha:desktop:dist overlaps the artifact destination for alpha')
  })

  it('rejects two products delivering into the same physical directory', async () => {
    const cwd = await temporaryDirectory('matrix-batch-')
    const beta = path.join(cwd, 'artifacts/beta')
    await mkdir(beta, { recursive: true })
    await symlink(beta, path.join(cwd, 'artifacts/alpha'), 'junction')
    const plan = await batch(cwd, {
      beta: { artifacts: {} },
      alpha: { artifacts: {} },
    })
    await expect(validateBatchExecution(plan)).rejects.toThrow('Artifact destinations for beta and alpha overlap')
  })

  it('rejects path traversal in delivery keys', async () => {
    const cwd = await temporaryDirectory('matrix-batch-')
    const plan = await batch(cwd, {
      'beta': {},
      '../alpha': { artifacts: {} },
    })
    await expect(validateBatchExecution(plan)).rejects.toThrow('Unsafe artifact path component "../alpha"')
  })

  it('protects another project root even when cleanup reaches it through a symlink', async () => {
    const cwd = await temporaryDirectory('matrix-batch-')
    await mkdir(path.join(cwd, 'beta'))
    await symlink(path.join(cwd, 'beta'), path.join(cwd, 'alias'), 'junction')
    const plan = await batch(cwd, {
      beta: {},
      alpha: { artifacts: {}, outputDir: '../alias' },
    })
    await expect(validateBatchExecution(plan)).rejects.toThrow('unsafe output directory')
  })
})
