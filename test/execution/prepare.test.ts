import type { MatrixConfig } from '../../src/types.js'
import { mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises'
import consola from 'consola'
import path from 'pathe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runCli as executeCli } from '../../src/cli/index.js'
import { loadMatrixConfig } from '../../src/config/index.js'
import { assertMatrixConfig } from '../../src/config/schema.js'
import { runExecutionPlan as executePlan } from '../../src/execution/exec.js'
import { createExecutionPlan } from '../../src/execution/plan.js'
import { expectProcessStopped } from '../helpers/process-fixture.js'
import { temporaryDirectory } from '../helpers/temporary-directory.js'
import { createTestExecution } from '../helpers/test-execution.js'
import { cleanupTimeout, fixtureReadyTimeout, processTestTimeout } from '../helpers/timeouts.js'

const originalCwd = process.cwd()
const testExecution = createTestExecution()
const runCli = (...args: Parameters<typeof executeCli>) => testExecution.run(() => executeCli(...args))

const runExecutionPlan = (...args: Parameters<typeof executePlan>) => testExecution.run(() => executePlan(...args))

let cwd: string
let messages: string[]

beforeEach(async (ctx) => {
  testExecution.begin(ctx.signal)
  messages = []
  vi.spyOn(consola, 'info').mockImplementation((message) => {
    messages.push(String(message))
  })
  cwd = await temporaryDirectory('matrix-prepare-', () => testExecution.cleanup())
  await writeFile(path.join(cwd, 'record.mjs'), [
    'import { appendFileSync, writeFileSync } from "node:fs";',
    'const event = process.argv[2];',
    'const record = event => appendFileSync("events.jsonl", JSON.stringify({',
    '  event, cwd: process.cwd(), layer: process.env.PREP_LAYER,',
    '  product: process.env.MATRIX_PRODUCT_KEY, variant: process.env.MATRIX_VARIANT,',
    '  project: process.env.MATRIX_PROJECT, environment: process.env.MATRIX_ENV_NAME,',
    '  dotenv: process.env.PREP_DOTENV,',
    '}) + String.fromCharCode(10));',
    'if (event === "wait") {',
    '  process.on("SIGTERM", () => setTimeout(() => { record("cleanup"); process.exit(0); }, 50));',
    '  setInterval(() => {}, 1000);',
    '  writeFileSync("ready", String(process.pid));',
    '} else {',
    '  record(event);',
    '  if (event === "fail") process.exit(7);',
    '}',
  ].join(String.fromCharCode(10)))
})

afterEach(async () => {
  try {
    await testExecution.cleanup()
  }
  finally {
    vi.restoreAllMocks()
    process.chdir(originalCwd)
  }
}, cleanupTimeout)

async function execution(config: MatrixConfig, productNames = ['app']) {
  await writeFile(path.join(cwd, 'matrix.config.json'), JSON.stringify(config))
  const loaded = await loadMatrixConfig({ cwd, envName: 'qa' })
  return createExecutionPlan({ ...loaded, productNames, target: 'test' })
}

async function events(): Promise<Array<Record<string, unknown>>> {
  return (await readFile(path.join(cwd, 'events.jsonl'), 'utf8')).trim().split(String.fromCharCode(10)).map(line => JSON.parse(line))
}

function preparedProject(prepare: string | string[]): MatrixConfig {
  return {
    projects: {
      shared: {
        prepare,
        targets: { test: 'node record.mjs target' },
      },
    },
    products: {
      app: {
        variants: { first: 'shared' },
      },
    },
  }
}

describe('project preparation', { timeout: processTestTimeout }, () => {
  it('aborts and drains in-flight type preparation when a service fails before launching its dependent', async () => {
    await writeFile(path.join(cwd, 'service.mjs'), [
      'import { existsSync } from "node:fs";',
      'setInterval(() => { if (existsSync("fail-now")) process.exit(7) }, 10);',
    ].join('\n'))
    const plan = await execution({
      projects: {
        service: {
          targets: {
            test: { command: 'node service.mjs', continuous: true },
          },
        },
        dependent: {
          targets: {
            test: {
              command: 'node record.mjs dependent',
              dependsOn: [
                { variant: 'service', condition: 'ready' },
              ],
            },
          },
        },
      },
      products: {
        app: {
          variants: { dependent: 'dependent', service: 'service' },
        },
      },
    }, ['app'])
    let observedSignal: AbortSignal | undefined
    let release!: () => void
    const cleanupGate = new Promise<void>((resolve) => {
      release = resolve
    })
    let settled = false
    let cleanupFinished = false
    const running = testExecution.run(() => executePlan(plan, {
      preparation: {
        cwd,
        prepare: async (task, _run, signal, session) => {
          if (task?.project !== 'dependent')
            return
          await session.use(task.id, [], async () => {
            observedSignal = signal
            await writeFile(path.join(cwd, 'fail-now'), '')
            // Model asynchronous worker cleanup which must finish before execution rejects.
            await cleanupGate
            cleanupFinished = true
            signal.throwIfAborted()
          }, signal)
        },
      },
    }), () => {
      release()
      process.emit('SIGTERM')
    })
    const outcome = running.then(value => ({ value }), error => ({ error })).finally(() => {
      settled = true
    })
    await vi.waitFor(() => expect(observedSignal?.aborted).toBe(true), { timeout: fixtureReadyTimeout })
    expect(settled).toBe(false)
    expect(cleanupFinished).toBe(false)
    release()
    const result = await outcome
    expect(result).toHaveProperty('error')
    expect('error' in result && result.error.message).toContain('app:service:test exited with code 7')
    expect(cleanupFinished).toBe(true)
    await expect(readFile(path.join(cwd, 'events.jsonl'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(messages.filter(message => message.startsWith('Execution '))).toHaveLength(1)
  })

  it('prepares dependencies and each shared-project context, after skipped targets', async () => {
    await writeFile(path.join(cwd, '.env.qa'), 'PREP_DOTENV=dotenv-value')
    const plan = await execution({
      env: { PREP_LAYER: 'global' },
      projects: {
        shared: {
          prepare: ['node record.mjs prepare:first', 'node record.mjs prepare:last'],
          targets: { test: 'node record.mjs target' },
        },
        dependency: {
          prepare: 'node record.mjs dependency-prepare',
          targets: { test: 'node record.mjs dependency' },
        },
        unused: {
          prepare: 'node record.mjs unused',
          targets: { test: 'node record.mjs unused-target' },
        },
      },
      products: {
        app: {
          env: { PREP_LAYER: 'product' },
          variants: {
            skipped: {
              project: 'shared',
              targets: {
                test: { command: 'node record.mjs skipped', prepare: false },
              },
            },
            first: {
              project: 'shared',
              targets: {
                test: {
                  command: 'node record.mjs first',
                  dependsOn: ['dependency'],
                },
              },
            },
            second: {
              project: 'shared',
              targets: { test: 'node record.mjs second' },
            },
            dependency: 'dependency',
          },
        },
        other: {
          variants: {
            shared: {
              project: 'shared',
              targets: { test: 'node record.mjs other' },
            },
          },
        },
      },
    }, ['app', 'other'])
    expect(plan.preparations?.map(step => [step.project, step.beforeTask])).toEqual([
      ['dependency', 'app:dependency:test'],
      ['shared', 'app:first:test'],
      ['shared', 'app:second:test'],
      ['shared', 'other:shared:test'],
    ])
    // Keep the child's last recorded step when a native shell returns only an exit code.
    const runAndReadEvents = async () => {
      try {
        await runExecutionPlan(plan)
      }
      catch (cause) {
        const steps = await events().then(records => records.map(record => record.event).join(', '), () => 'unavailable')
        throw new Error(`Recorded fixture steps before plan failure: ${steps}`, { cause })
      }
      return events()
    }
    const recorded = await runAndReadEvents()
    const expected = [
      'skipped',
      'dependency-prepare',
      'dependency',
      'prepare:first',
      'prepare:last',
      'first',
      'prepare:first',
      'prepare:last',
      'second',
      'prepare:first',
      'prepare:last',
      'other',
    ]
    expect(recorded.map(event => event.event)).toEqual(expected)
    expect({ ...recorded[3], cwd: await realpath(recorded[3]!.cwd as string) }).toEqual({
      event: 'prepare:first',
      cwd: await realpath(cwd),
      layer: 'product',
      product: 'app',
      variant: 'first',
      project: 'shared',
      environment: 'qa',
      dotenv: 'dotenv-value',
    })
    expect(recorded[5]).toMatchObject({ layer: 'product', product: 'app', variant: 'first' })
    expect((await runAndReadEvents()).map(event => event.event)).toEqual([
      ...expected,
      ...expected,
    ])
  })

  it('does not prepare a project when every selected target opts out', async () => {
    const config = preparedProject('node record.mjs prepare')
    config.projects.shared!.targets.test = { command: 'node record.mjs target', prepare: false }
    const plan = await execution(config)
    expect(plan.preparations).toBeUndefined()
    await runExecutionPlan(plan)
    expect((await events()).map(event => event.event)).toEqual(['target'])
  })

  it('cleans before preparation and preserves reusable inputs across variant artifact delivery', async () => {
    await mkdir(path.join(cwd, 'dist'))
    await writeFile(path.join(cwd, 'dist/stale.txt'), 'stale')
    await writeFile(path.join(cwd, 'package.json'), JSON.stringify({ name: 'fixture', version: '1.0.0' }))
    await writeFile(path.join(cwd, 'prepare.mjs'), [
      'import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";',
      'if (existsSync("dist/stale.txt")) throw new Error("Output was not cleaned before preparation");',
      'mkdirSync(".prepared", { recursive: true });',
      'writeFileSync(".prepared/input.txt", "shared-input");',
      'writeFileSync("dist/prepared.txt", "first-target-input");',
      'appendFileSync("prepare-count", "once;");',
    ].join(String.fromCharCode(10)))
    await writeFile(path.join(cwd, 'generate.mjs'), [
      'import { existsSync, readFileSync, writeFileSync } from "node:fs";',
      'if (existsSync("dist/stale.txt")) throw new Error("Stale output survived");',
      'if (process.env.MATRIX_VARIANT === "first" && !existsSync("dist/prepared.txt")) throw new Error("Fresh preparation output was removed");',
      'writeFileSync("dist/generated.txt", readFileSync(".prepared/input.txt", "utf8") + ":" + process.env.MATRIX_VARIANT);',
    ].join(String.fromCharCode(10)))
    await writeFile(path.join(cwd, 'build.mjs'), 'import { readFileSync, writeFileSync } from "node:fs"; writeFileSync("dist/result.txt", readFileSync("dist/generated.txt"));')
    const plan = await execution({
      projects: {
        shared: {
          prepare: 'node prepare.mjs',
          targets: {
            test: {
              command: ['node generate.mjs', 'node build.mjs'],
              artifacts: { mode: 'move' },
            },
          },
        },
      },
      products: {
        app: {
          variants: { first: 'shared', second: 'shared' },
        },
      },
    })
    await runExecutionPlan(plan)
    expect(await readFile(path.join(cwd, 'prepare-count'), 'utf8')).toBe('once;once;')
    const destination = path.join(plan.artifactsRoot, 'app', 'qa')
    const artifacts = await readdir(destination)
    const results = await Promise.all(artifacts.map(artifact => readFile(path.join(destination, artifact, 'result.txt'), 'utf8')))
    expect(results.sort()).toEqual(['shared-input:first', 'shared-input:second'])
  })

  it('stops the command sequence and targets on preparation failure', async () => {
    const plan = await execution(preparedProject(['node record.mjs fail', 'node record.mjs never']))
    await expect(runExecutionPlan(plan)).rejects.toThrow('prepare:app:first:test exited with code 7')
    expect((await events()).map(event => event.event)).toEqual(['fail'])
    const summaries = messages.filter(message => message.startsWith('Execution '))
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toContain('Execution failed')
    expect(summaries[0]).toContain('prepare:app:first:test: failed')
    expect(summaries[0]).toContain('app:first:test: not run')
    expect(summaries[0]).toContain('preparation, project shared, affected task app:first:test, step 1/2')
  })

  it.each(['test', 'prepare'])('cancels a later preparation command during %s without continuing execution', async (command) => {
    await execution(preparedProject(['node record.mjs first', 'node record.mjs wait', 'node record.mjs never']))
    process.chdir(cwd)
    const running = runCli([command, 'app', '-e', 'qa'])
    let pid = 0
    await vi.waitFor(async () => {
      pid = Number(await readFile(path.join(cwd, 'ready'), 'utf8'))
      expect(pid).toBeGreaterThan(0)
    }, { timeout: fixtureReadyTimeout })
    process.emit('SIGTERM')
    await running
    expect(process.exitCode).toBe(143)
    await expectProcessStopped(pid)
    // Windows termination does not deliver POSIX cleanup callbacks.
    expect((await events()).map(event => event.event)).toEqual(process.platform === 'win32'
      ? ['first']
      : ['first', 'cleanup'])
    await expect(readFile(path.join(cwd, '.matrix/types/matrix-runtime.d.ts'))).rejects.toMatchObject({ code: 'ENOENT' })
    const summaries = messages.filter(message => message.startsWith('Execution '))
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toContain('Execution cancelled (SIGTERM)')
    expect(summaries[0]).toContain(`prepare:app:first:${command === 'prepare'
      ? 'dev'
      : 'test'}: cancelled`)
    expect(summaries[0]).not.toContain('Failure:')
  })

  it('rejects empty commands and full target objects as project preparation', () => {
    for (const prepare of [
      '',
      ' ',
      [],
      ['node setup.mjs', ' '],
      { command: 'node setup.mjs', continuous: true },
    ]) {
      expect(() => assertMatrixConfig({
        projects: {
          app: {
            prepare,
            targets: { test: 'node test.mjs' },
          },
        },
        products: {
          app: {
            variants: { app: 'app' },
          },
        },
      })).toThrow()
    }
  })
})
