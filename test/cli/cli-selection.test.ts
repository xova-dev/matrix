import type { ProductConfig } from '../../src/types.js'
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import process from 'node:process'
import { CANCEL_SYMBOL, multiselect, note, outro, select, settings } from '@clack/prompts'
import consola from 'consola'
import path from 'pathe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseArgs } from '../../src/cli/args.js'
import { runCli as executeCli } from '../../src/cli/index.js'
import { resolveSelection, selectionCommand } from '../../src/cli/selection.js'
import { createTestExecution } from '../helpers/test-execution.js'
import { cleanupTimeout, processTestTimeout } from '../helpers/timeouts.js'

const executions = createTestExecution()
const runCli = (args: string[]) => executions.run(() => executeCli(args))

vi.mock('@clack/prompts', async importOriginal => ({
  ...await importOriginal<typeof import('@clack/prompts')>(),
  select: vi.fn(),
  multiselect: vi.fn(),
  note: vi.fn(),
  outro: vi.fn(),
}))

const config = {
  env: { VITE_PASSCODE: 'fixture-private-value' },
  $env: {
    qa: {
      env: { VITE_ENDPOINT: 'qa-fixture' },
    },
  },
  projects: {
    web: {
      targets: { dev: 'web-dev', build: 'web-build' },
    },
    desktop: {
      targets: { dev: 'desktop-dev', build: 'desktop-build', credentials: 'generate-credentials' },
    },
  },
  products: {
    app: {
      name: 'Example app',
      variants: {
        web: 'web',
        desktop: {
          project: 'desktop',
          targets: {
            build: {
              dependsOn: ['web'],
            },
          },
        },
      },
    },
    other: {
      name: 'Other app',
      variants: { web: 'web' },
    },
  },
}

let cwd: string
let previousCwd: string
let stdinTTY: PropertyDescriptor | undefined
let stdoutTTY: PropertyDescriptor | undefined
let terminalOutput: string[]

function terminal(enabled: boolean): void {
  Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: enabled })
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: enabled })
}

async function executableTargets(targets: string[]): Promise<string> {
  await writeFile(path.join(cwd, 'record.mjs'), String.raw`
    import { appendFileSync } from 'node:fs';
    appendFileSync('executed.log', process.env.MATRIX_TARGET + '\n');
  `)
  await writeFile(path.join(cwd, 'matrix.config.json'), JSON.stringify({
    projects: {
      web: {
        targets: Object.fromEntries(targets.map(target => [target, 'node record.mjs'])),
      },
    },
    products: {
      app: {
        variants: { web: 'web' },
      },
    },
  }))
  return path.join(cwd, 'executed.log')
}

beforeEach(async (context) => {
  executions.begin(context.signal)
  vi.resetAllMocks()
  vi.stubEnv('CI', '')
  vi.stubEnv('TERM', 'xterm-256color')
  vi.stubEnv('ACCESSIBLE', 'false')
  terminalOutput = []
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    terminalOutput.push(String(chunk))
    return true
  })
  stdinTTY = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY')
  stdoutTTY = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY')
  terminal(true)
  previousCwd = process.cwd()
  cwd = await mkdtemp(path.join(os.tmpdir(), 'matrix-selection-'))
  await writeFile(path.join(cwd, 'matrix.config.json'), JSON.stringify(config))
  process.chdir(cwd)
})

afterEach(async () => {
  try {
    await executions.cleanup()
  }
  finally {
    process.chdir(previousCwd)
    if (stdinTTY)
      Object.defineProperty(process.stdin, 'isTTY', stdinTTY)
    else
      Reflect.deleteProperty(process.stdin, 'isTTY')
    if (stdoutTTY)
      Object.defineProperty(process.stdout, 'isTTY', stdoutTTY)
    else
      Reflect.deleteProperty(process.stdout, 'isTTY')
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  }
  await rm(cwd, { recursive: true, force: true })
}, cleanupTimeout)

describe('cli selection and execution plans', { timeout: processTestTimeout }, () => {
  it('runs a complete command without prompts and resolves the same plan outside a TTY', async () => {
    const args = {
      command: 'build',
      products: ['app'],
      variants: ['desktop'],
    }
    const direct = await resolveSelection(args)
    expect(select).not.toHaveBeenCalled()
    expect(terminalOutput).toEqual([])
    expect(direct).toMatchObject({
      env: 'production',
      plan: {
        tasks: [
          { id: 'app:web:build' },
          { id: 'app:desktop:build' },
        ],
      },
    })
    terminal(false)
    expect(await resolveSelection(args)).toEqual(direct)
  })

  it('completes a missing product without asking for an already selected action or environment', async () => {
    vi.mocked(select).mockResolvedValueOnce('app').mockResolvedValueOnce('run')
    const result = await resolveSelection({ command: 'build', variants: [] })
    expect(result).toMatchObject({
      products: ['app'],
      target: 'build',
      env: 'production',
    })
    expect(select).toHaveBeenCalledTimes(2)
  })

  it('discovers single-variant actions and makes their scope explicit', async () => {
    vi.mocked(select).mockResolvedValueOnce('app').mockResolvedValueOnce('credentials').mockResolvedValueOnce('run')
    const result = await resolveSelection({ variants: [] })
    expect(vi.mocked(select).mock.calls.flatMap(([options]) => options.options)).toContainEqual(expect.objectContaining({ value: 'credentials' }))
    expect(result).toMatchObject({
      variants: ['desktop'],
      plan: {
        tasks: [
          { id: 'app:desktop:credentials' },
        ],
      },
    })
    expect(result!.plan.tasks).toHaveLength(1)
    expect(selectionCommand(result!)).toBe('matrix credentials app -v desktop -e development')
    await expect(resolveSelection({
      command: 'credentials',
      products: ['app'],
      variants: [],
    })).rejects.toThrow('--variant desktop')
  })

  it('labels the five standard actions without configuration and preserves their command names', async () => {
    await writeFile(path.join(cwd, 'matrix.config.json'), JSON.stringify({
      projects: {
        web: {
          targets: {
            test: 'test',
            build: 'build',
            preview: 'preview',
            dev: 'dev',
            dist: 'dist',
          },
        },
      },
      products: {
        app: {
          variants: { web: 'web' },
        },
      },
    }))
    vi.mocked(select).mockResolvedValueOnce('build').mockResolvedValueOnce('run')
    await resolveSelection({ variants: [] })
    expect(vi.mocked(select).mock.calls[0]![0].options).toEqual([
      { value: 'dev', label: 'dev', hint: '开发 · all variants' },
      { value: 'build', label: 'build', hint: '构建 · all variants' },
      { value: 'dist', label: 'dist', hint: '打包 · all variants' },
      { value: 'preview', label: 'preview', hint: '预览 · all variants' },
      { value: 'test', label: 'test', hint: '测试 · all variants' },
    ])
  })

  it('resolves product, shared project and fallback labels across the full advertised scope', async () => {
    const targets = {
      dev: 'dev',
      build: 'build',
      test: 'test',
      lint: 'lint',
      check: 'check',
      upload: 'upload',
    }
    await writeFile(path.join(cwd, 'matrix.config.json'), JSON.stringify({
      targetLabels: {
        build: '编译',
        lint: '检查代码',
        upload: '上传',
        ignored: '不是命令',
      },
      projects: {
        web: {
          targets,
          targetLabels: {
            dev: '本地开发',
            build: '构建网页',
            test: '网页测试',
            check: '网页检查',
            upload: '上传产物',
          },
        },
        desktop: {
          targets,
          targetLabels: {
            'dev': '本地开发',
            'build': '构建桌面应用',
            'upload': '上传产物',
            'credentials:youdao': '配置凭证',
          },
        },
      },
      products: {
        app: {
          targetLabels: { dev: '联调' },
          variants: {
            web: 'web',
            desktop: {
              project: 'desktop',
              targets: { 'credentials:youdao': 'credentials' },
            },
          },
        },
      },
    }))
    async function menuHints(variants: string[]): Promise<Map<unknown, string | undefined>> {
      vi.mocked(select).mockClear().mockResolvedValueOnce('build').mockResolvedValueOnce('run')
      await resolveSelection({ variants })
      return new Map(vi.mocked(select).mock.calls[0]![0].options.map(({ value, hint }) => [value, hint]))
    }
    const hints = await menuHints([])
    expect(hints.get('dev')).toBe('联调 · all variants')
    expect(hints.get('upload')).toBe('上传产物 · all variants')
    expect(hints.get('build')).toBe('编译 · all variants')
    expect(hints.get('test')).toBe('测试 · all variants')
    expect(hints.get('check')).toBe('all variants')
    expect(hints.get('lint')).toBe('检查代码 · all variants')
    expect(hints.get('credentials:youdao')).toBe('配置凭证 · only desktop')
    expect(hints.has('ignored')).toBe(false)
    expect((await menuHints(['desktop'])).get('build')).toBe('编译 · all variants')
  })

  it('adjusts scope and environment, includes dependencies, and matches the equivalent direct command', async () => {
    vi.mocked(select).mockResolvedValueOnce('build').mockResolvedValueOnce('variants').mockResolvedValueOnce('env').mockResolvedValueOnce('qa').mockResolvedValueOnce('details').mockResolvedValueOnce('back').mockResolvedValueOnce('run')
    vi.mocked(multiselect).mockResolvedValueOnce(['desktop'])
    const result = await resolveSelection({
      products: ['app'],
      variants: [],
    })
    expect(result).toEqual(await resolveSelection(parseArgs(selectionCommand(result!).split(' ').slice(1))))
    expect(result).toEqual(await resolveSelection(parseArgs(selectionCommand(result!, true).split(' ').slice(1))))
    expect(result!.plan.tasks[1]!.env).toMatchObject({ VITE_ENDPOINT: 'qa-fixture', NODE_ENV: 'production' })
    expect(note).toHaveBeenCalledTimes(1)
    expect(vi.mocked(note).mock.calls[0]![0]).toContain('app:web:build')
    const output = terminalOutput.join('')
    expect(output.split('\u001B[?1049h')).toHaveLength(2)
    expect(output.lastIndexOf('\u001B[?1049l')).toBeGreaterThan(output.lastIndexOf('\u001B[?1049h'))
    expect(output).not.toContain('\u001B[3J')
  })

  it('resets adjusted scope and environment when returning to action selection', async () => {
    vi.mocked(select).mockResolvedValueOnce('build').mockResolvedValueOnce('variants').mockResolvedValueOnce('env').mockResolvedValueOnce('qa').mockResolvedValueOnce('back').mockResolvedValueOnce('dev').mockResolvedValueOnce('run')
    vi.mocked(multiselect).mockResolvedValueOnce(['desktop'])
    const result = await resolveSelection({
      products: ['app'],
      variants: [],
    })
    expect(result).toMatchObject({ target: 'dev', variants: [], env: 'development' })
    expect(result!.plan.tasks.map(task => task.id)).toEqual(['app:web:dev', 'app:desktop:dev'])
  })

  it('auto-selects a sole product but still offers the action summary in the wizard', async () => {
    await writeFile(path.join(cwd, 'matrix.config.json'), JSON.stringify({
      ...config,
      products: { app: config.products.app },
    }))
    vi.mocked(select).mockResolvedValueOnce('dev').mockResolvedValueOnce('run')
    expect(await resolveSelection({ variants: [] })).toMatchObject({
      products: ['app'],
      target: 'dev',
    })
    expect(select).toHaveBeenCalledTimes(2)
    vi.mocked(select).mockClear()
    expect(await resolveSelection({ command: 'dev', variants: [] })).toMatchObject({
      products: ['app'],
    })
    expect(select).not.toHaveBeenCalled()
  })

  it('never prompts in a pipe or CI and rejects ambiguous or invalid selections', async () => {
    terminal(false)
    await expect(resolveSelection({ command: 'dev', variants: [] })).rejects.toThrow('Product is required')
    await expect(resolveSelection({
      products: ['app'],
      variants: [],
    })).rejects.toThrow('Target is required')
    terminal(true)
    for (const value of ['true', '1', 'vendor', ' TRUE ']) {
      vi.stubEnv('CI', value)
      await expect(resolveSelection({ command: 'dev', variants: [] })).rejects.toThrow('Product is required')
    }
    await expect(resolveSelection({
      command: 'dev',
      products: ['missing'],
      variants: [],
    })).rejects.toThrow('Unknown product')
    await expect(resolveSelection({
      command: 'dev',
      products: ['app'],
      variants: ['missing'],
    })).rejects.toThrow('Unknown variant')
    expect(select).not.toHaveBeenCalled()
    expect(terminalOutput).toEqual([])
  })

  it('allows prompts and the temporary screen when CI is explicitly false', async () => {
    for (const value of [undefined, '', 'false', '0', ' FaLsE ']) {
      vi.stubEnv('CI', value)
      terminalOutput = []
      vi.mocked(select).mockResolvedValueOnce('app').mockResolvedValueOnce('run')
      expect(await resolveSelection({ command: 'dev', variants: [] })).toMatchObject({
        products: ['app'],
      })
      expect(terminalOutput.join('')).toContain('\u001B[?1049h')
      expect(terminalOutput.join('')).toContain('\u001B[?1049l')
    }
  })

  it('replays targets named after builtin commands through the actual CLI dispatcher', async () => {
    const targets = ['help', 'plan', 'doctor', 'prepare']
    const marker = await executableTargets(targets)
    for (const target of targets) {
      const selection = await resolveSelection({
        products: ['app'],
        target,
        variants: [],
      })
      const command = selectionCommand(selection!)
      expect(command).toBe(`matrix -p app -t ${target} -e development`)
      await runCli(command.split(' ').slice(1))
    }
    expect(await readFile(marker, 'utf8')).toBe(`${targets.join('\n')}\n`)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await runCli(['plan', 'app', '-t', 'prepare'])
    expect(JSON.parse(String(log.mock.calls[0]![0])).tasks[0].target).toBe('prepare')
    expect(await readFile(marker, 'utf8')).toBe(`${targets.join('\n')}\n`)
    expect(select).not.toHaveBeenCalled()
  })

  it('shows preparation in plan JSON without executing it in plan or doctor', async () => {
    const info = vi.spyOn(consola, 'info').mockImplementation(() => {})
    terminal(false)
    const marker = await executableTargets(['build'])
    await writeFile(path.join(cwd, 'matrix.config.json'), JSON.stringify({
      projects: {
        web: {
          prepare: 'node record.mjs',
          targets: { build: 'node record.mjs' },
        },
      },
      products: {
        app: {
          variants: { web: 'web' },
        },
      },
    }))
    vi.stubEnv('PLAN_PREPARE_UNRELATED', 'shell-only')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await runCli(['plan', 'app', '-t', 'build'])
    expect(log).toHaveBeenCalledTimes(1)
    expect(info).not.toHaveBeenCalled()
    const plan = JSON.parse(String(log.mock.calls[0]![0]))
    expect(plan.preparations).toHaveLength(1)
    expect(plan).not.toHaveProperty('contexts')
    expect(plan.preparations[0]).toMatchObject({
      project: 'web',
      command: 'node record.mjs',
      beforeTask: 'app:web:build',
      env: { MATRIX_TARGET: 'build', MATRIX_PRODUCT_KEY: 'app', MATRIX_VARIANT: 'web' },
    })
    expect(plan.preparations[0].env).not.toHaveProperty('PLAN_PREPARE_UNRELATED')
    await runCli(['doctor'])
    await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('cancels without executing a task', async () => {
    const marker = await executableTargets(['build', 'test'])
    vi.mocked(outro).mockImplementation(() => {
      terminalOutput.push('Cancelled')
    })
    vi.mocked(select).mockResolvedValueOnce(CANCEL_SYMBOL)
    await runCli([])
    expect(process.exitCode).toBe(130)
    expect(select).toHaveBeenCalledTimes(1)
    const output = terminalOutput.join('')
    expect(output).toContain('\u001B[?1049l')
    expect(output.indexOf('Cancelled')).toBeGreaterThan(output.indexOf('\u001B[?1049l'))
    await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('restores the original screen and signal handlers when a prompt fails', async () => {
    const listeners = process.listenerCount('SIGTERM')
    vi.mocked(select).mockRejectedValueOnce(new Error('terminal disconnected'))
    await expect(resolveSelection({ variants: [] })).rejects.toThrow('terminal disconnected')
    expect(terminalOutput.join('')).toContain('\u001B[?1049l')
    expect(process.listenerCount('SIGTERM')).toBe(listeners)
    expect(outro).not.toHaveBeenCalled()
  })

  it('cancels an active prompt on SIGTERM and restores the terminal', async () => {
    const listeners = process.listenerCount('SIGTERM')
    vi.mocked(select).mockImplementationOnce(async (options) => {
      process.emit('SIGTERM')
      expect(options.signal!.aborted).toBe(true)
      return CANCEL_SYMBOL
    })
    expect(await resolveSelection({ variants: [] })).toBeNull()
    expect(process.exitCode).toBe(143)
    expect(terminalOutput.join('')).toContain('\u001B[?1049l')
    expect(process.listenerCount('SIGTERM')).toBe(listeners)
  })

  it.each([
    ['reload', 'SIGINT', 130],
    ['discovery', 'SIGTERM', 143],
  ] as const)('cancels a stalled configuration %s and restores the terminal', async (phase, signal, exitCode) => {
    const listeners = process.listenerCount(signal)
    const blocked = path.join(cwd, 'block')
    const ready = path.join(cwd, 'loading')
    await rm(path.join(cwd, 'matrix.config.json'))
    await writeFile(path.join(cwd, 'matrix.config.mjs'), `
      import { existsSync, writeFileSync } from 'node:fs';
      export default async () => {
        if (existsSync(${JSON.stringify(blocked)})) {
          writeFileSync(${JSON.stringify(ready)}, 'ready');
          setInterval(() => {}, 1000);
          await new Promise(() => {});
        }
        return ${JSON.stringify(config)};
      };
    `)
    if (phase === 'discovery')
      vi.mocked(select).mockResolvedValueOnce('dev')
    vi.mocked(select).mockImplementationOnce(async () => {
      await writeFile(blocked, '')
      return phase === 'reload'
        ? 'build'
        : 'env'
    })
    const running = runCli(['-p', 'app'])
    try {
      // Wait for the real Worker to enter configuration code, not a fixed delay.
      await vi.waitFor(async () => expect(await readFile(ready, 'utf8')).toBe('ready'))
      process.emit(signal)
      await running
      expect(process.exitCode).toBe(exitCode)
      expect(terminalOutput.join('')).toContain('\u001B[?1049l')
      expect(process.listenerCount(signal)).toBe(listeners)
      expect(outro).toHaveBeenCalledWith('Cancelled')
    }
    finally {
      process.emit(signal)
      await running
    }
  })

  it.each([
    ['ACCESSIBLE', '1'],
    ['TERM', 'dumb'],
  ])('keeps static output when %s=%s', async (key, value) => {
    vi.stubEnv(key, value)
    vi.mocked(select).mockResolvedValueOnce('app').mockResolvedValueOnce('run')
    expect(await resolveSelection({ command: 'dev', variants: [] })).toMatchObject({
      products: ['app'],
    })
    expect(terminalOutput).toEqual([])
    expect(note).not.toHaveBeenCalled()
  })

  it('respects Clack accessibility settings even when the environment disables accessibility', async () => {
    const original = settings.accessible
    settings.accessible = true
    try {
      vi.mocked(select).mockResolvedValueOnce('app').mockResolvedValueOnce('run')
      await resolveSelection({ command: 'dev', variants: [] })
      expect(terminalOutput).toEqual([])
    }
    finally {
      settings.accessible = original
    }
  })

  it('prints final declared environment values without unrelated inherited variables', async () => {
    terminal(false)
    vi.stubEnv('PLAN_SHELL_ONLY', 'unrelated-shell-value')
    vi.stubEnv('PLAN_DOTENV_OVERRIDE', 'shell-wins')
    vi.stubEnv('VITE_PASSCODE', 'shell-passcode')
    await writeFile(path.join(cwd, '.env'), 'PLAN_DOTENV_ONLY=base\nPLAN_DOTENV_OVERRIDE=file-value\n')
    await writeFile(path.join(cwd, '.env.local'), 'PLAN_DOTENV_ONLY=local\n')
    await writeFile(path.join(cwd, '.env.production'), 'PLAN_DOTENV_ONLY=production\n')
    await writeFile(path.join(cwd, '.env.production.local'), 'PLAN_DOTENV_ONLY=production-local\n')
    await writeFile(path.join(cwd, '.env.development'), 'PLAN_INACTIVE_ONLY=development\n')
    await writeFile(path.join(cwd, 'matrix.config.json'), JSON.stringify({
      ...config,
      products: {
        app: {
          ...config.products.app,
          $env: {
            production: {
              env: { PRODUCT_TOKEN: 'product-token-value' },
            },
          },
        },
        other: {
          ...config.products.other,
          env: { OTHER_PRODUCT_ONLY: 'other-product-value' },
        },
      },
    }))
    const selection = await resolveSelection({
      command: 'build',
      products: ['app'],
      variants: [],
    })
    expect(selection!.plan.tasks[0]!.env.PLAN_SHELL_ONLY).toBe('unrelated-shell-value')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await runCli(['plan', 'app', '--target', 'build'])
    const output = String(log.mock.calls[0]![0])
    const plan = JSON.parse(output)
    for (const task of plan.tasks) {
      expect(task.env).toMatchObject({
        VITE_PASSCODE: 'shell-passcode',
        PRODUCT_TOKEN: 'product-token-value',
        PLAN_DOTENV_ONLY: 'production-local',
        PLAN_DOTENV_OVERRIDE: 'shell-wins',
        MATRIX_PRODUCT_KEY: 'app',
        MATRIX_ENV_NAME: 'production',
        NODE_ENV: 'production',
      })
      expect(task.env).not.toHaveProperty('PLAN_SHELL_ONLY')
      expect(task.env).not.toHaveProperty('PLAN_INACTIVE_ONLY')
      expect(task.env).not.toHaveProperty('OTHER_PRODUCT_ONLY')
      expect(task).not.toHaveProperty('envKeys')
    }
    expect(select).not.toHaveBeenCalled()
  })

  it('confirms the actual product order and replays a whole comma key without prompting', async () => {
    const product = {
      variants: { web: 'web' },
    }
    await writeFile('matrix.config.json', JSON.stringify({
      projects: {
        web: {
          targets: { build: 'build', dist: 'package' },
        },
      },
      products: { 'a': product, 'b': product, 'a,b': product },
    }))
    vi.mocked(multiselect).mockResolvedValueOnce(['b', 'a,b'])
    vi.mocked(select).mockResolvedValueOnce('back').mockResolvedValueOnce('run')
    const selection = await resolveSelection(parseArgs(['dist']))
    const command = selectionCommand(selection!)
    expect(command).toBe('matrix dist -p b -p a,b -e production')
    expect(vi.mocked(note).mock.calls.at(-1)![0]).toMatch(/1\. b · dist.*\n2\. a,b · dist/s)
    expect(vi.mocked(note).mock.calls.at(-1)![0]).toContain(command)
    expect(await resolveSelection(parseArgs(command.split(' ').slice(1)))).toEqual(selection)
    expect(multiselect).toHaveBeenCalledTimes(1)
    expect(select).toHaveBeenCalledTimes(2)
    const single = await resolveSelection(parseArgs(['plan', '-p', 'a,b', '-t', 'build']))
    expect(single!.plan.tasks.map(task => task.id)).toEqual(['a,b:web:build'])
  })

  it('prints one ordered plan with product-local task and preparation visibility', async () => {
    vi.stubEnv('ALPHA_ONLY', 'shell-override')
    const variants = { app: 'shared' }
    await writeFile('matrix.config.json', JSON.stringify({
      projects: {
        shared: {
          prepare: 'prepare',
          targets: { dev: 'serve', build: 'build' },
        },
      },
      products: {
        alpha: {
          variants,
          env: { ALPHA_ONLY: 'alpha' },
          envSchema: {
            ALPHA_LIMIT: { type: 'number', default: 3 },
          },
        },
        beta: { variants },
      },
    }))
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await runCli([
      'plan',
      '--product=beta',
      '-p',
      'alpha',
      '-t',
      'dev',
    ])
    expect(log).toHaveBeenCalledTimes(1)
    expect(multiselect).not.toHaveBeenCalled()
    expect(select).not.toHaveBeenCalled()
    const plan = JSON.parse(String(log.mock.calls[0]![0]))
    expect(plan).not.toHaveProperty('contexts')
    expect(plan).not.toHaveProperty('envSchema')
    expect(plan).not.toHaveProperty('productSchemas')
    for (const steps of [plan.tasks, plan.preparations]) {
      expect(steps).toMatchObject([
        {
          env: { MATRIX_PRODUCT_KEY: 'beta' },
        },
        {
          env: { MATRIX_PRODUCT_KEY: 'alpha', ALPHA_ONLY: 'shell-override', ALPHA_LIMIT: '3' },
        },
      ])
      expect(steps[0].env).not.toHaveProperty('ALPHA_ONLY')
      expect(steps[0].env).not.toHaveProperty('ALPHA_LIMIT')
    }
    vi.mocked(multiselect).mockResolvedValueOnce(['beta', 'alpha'])
    vi.mocked(select).mockResolvedValueOnce('dev').mockResolvedValueOnce('run')
    await runCli(['plan'])
    expect(log.mock.calls[1]![0]).toBe(log.mock.calls[0]![0])
    expect(vi.mocked(note).mock.calls[0]![0]).toContain('matrix plan -p beta -p alpha -t dev -e development')
  })

  async function variantWorkspace(webTarget: 'build' | 'dist'): Promise<void> {
    await writeFile('matrix.config.json', JSON.stringify({
      projects: {
        shared: {
          targets: { dist: 'package' },
        },
        web: {
          targets: { [webTarget]: 'web' },
        },
      },
      products: {
        alpha: {
          variants: { desktop: 'shared', web: 'web' },
        },
        beta: {
          variants: { desktop: 'shared', addon: 'shared' },
        },
      },
    }))
  }

  it('keeps all variants when a direct plan infers the only common target', async () => {
    await variantWorkspace('build')
    const args = ['plan', '-p', 'alpha', '-p', 'beta']
    for (const tty of [false, true]) {
      terminal(tty)
      await expect(runCli(args)).rejects.toThrow('Target dist is not available for alpha/web')
      await expect(runCli([...args, '-t', 'dist'])).rejects.toThrow('Target dist is not available for alpha/web')
    }
    expect(select).not.toHaveBeenCalled()
    const explicit = await resolveSelection(parseArgs([...args, '-v', 'desktop']))
    expect(explicit!.plan.tasks.map(task => task.id)).toEqual(['alpha:desktop:dist', 'beta:desktop:dist'])
    vi.mocked(multiselect).mockResolvedValueOnce(['alpha', 'beta'])
    vi.mocked(select).mockResolvedValueOnce('run')
    expect(await resolveSelection(parseArgs(['plan']))).toEqual(explicit)
    expect(vi.mocked(note).mock.calls[0]![0]).toContain('matrix plan -p alpha -p beta -t dist -v desktop')
  })

  it('lets the wizard narrow all variants to the only shared variant and replay it', async () => {
    await variantWorkspace('dist')
    vi.mocked(multiselect).mockResolvedValueOnce(['alpha', 'beta']).mockResolvedValueOnce(['desktop'])
    vi.mocked(select).mockResolvedValueOnce('variants').mockResolvedValueOnce('run')
    const selection = await resolveSelection(parseArgs(['dist']))
    expect(vi.mocked(note).mock.calls[0]![0]).toMatch(/alpha · dist · desktop, web.*beta · dist · desktop, addon/s)
    expect(vi.mocked(select).mock.calls[0]![0].options).toContainEqual(expect.objectContaining({ value: 'variants', disabled: false }))
    expect(selection!.plan.tasks.map(task => task.id)).toEqual(['alpha:desktop:dist', 'beta:desktop:dist'])
    const command = selectionCommand(selection!)
    expect(command).toBe('matrix dist -p alpha -p beta -v desktop -e production')
    terminal(false)
    expect(await resolveSelection(parseArgs(command.split(' ').slice(1)))).toEqual(selection)
  })

  it.each([true, false])('rejects invalid working directories before the first effect (artifacts: %s)', async (artifacts) => {
    terminal(false)
    const marker = await executableTargets(['dist'])
    const command = 'node record.mjs'
    const dist = artifacts
      ? {
          command,
          outputDir: 'release',
          artifacts: { mode: 'move' },
        }
      : command
    await writeFile('release', 'untouched')
    await writeFile('matrix.config.json', JSON.stringify({
      projects: {
        first: {
          prepare: command,
          targets: { dist },
        },
        second: {
          root: 'second',
          targets: { dist },
        },
      },
      products: {
        alpha: {
          version: '1.0.0',
          variants: { desktop: 'first' },
        },
        beta: {
          version: '1.0.0',
          variants: { desktop: 'second' },
        },
      },
    }))
    const products = ['-p', 'alpha', '-p', 'beta']
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await runCli(['plan', ...products, '-t', 'dist'])
    expect(JSON.parse(String(log.mock.calls[0]![0])).tasks.map((task: { id: string }) => task.id)).toEqual(['alpha:desktop:dist', 'beta:desktop:dist'])
    await expect(runCli(['dist', ...products])).rejects.toThrow(/beta:desktop:dist.*missing.*second/)
    await writeFile('second', 'not a directory')
    await expect(runCli(['dist', ...products])).rejects.toThrow(/beta:desktop:dist.*not a directory.*second/)
    expect(await readFile('release', 'utf8')).toBe('untouched')
    await expect(lstat(marker)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(lstat('artifacts')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects an invalid batch before any preparation, cleanup or command', async () => {
    terminal(false)
    const marker = await executableTargets(['dist'])
    await writeFile('release', 'previous output')
    const command = 'node record.mjs'
    const variants = { app: 'shared' }
    const service = {
      project: 'shared',
      targets: {
        dist: {
          dependsOn: [
            { variant: 'app', target: 'dev' },
          ],
        },
      },
    }
    await writeFile('matrix.config.json', JSON.stringify({
      projects: {
        shared: {
          prepare: command,
          targets: {
            dev: command,
            build: command,
            dist: {
              command,
              outputDir: 'release',
              artifacts: { mode: 'move' },
            },
          },
        },
        other: {
          targets: { build: command },
        },
      },
      products: {
        'beta': { variants, version: '1.0.0' },
        'alpha': {
          variants: { app: service },
          version: '1.0.0',
        },
        'empty': { variants: {} },
        'unsupported': {
          variants: { app: 'other' },
        },
        'a:b': {
          variants: { c: 'shared' },
          version: '1.0.0',
        },
        'a': {
          variants: { 'b:c': 'shared' },
          version: '1.0.0',
        },
      },
    }))
    for (const [key, reason] of [
      ['missing', /Unknown product/],
      ['empty', /No variants/],
      ['unsupported', /not available/],
      ['alpha', /alpha:app:dev/],
    ] as const) {
      await expect(runCli(['dist', '-p', 'beta', '-p', key])).rejects.toThrow(reason)
    }
    await expect(runCli(['dist', '-p', 'a:b', '-p', 'a'])).rejects.toThrow('Ambiguous task ID')
    await expect(runCli(['build', '-p', 'beta', '-p', 'alpha'])).rejects.toThrow('plan or dist')
    await expect(runCli([
      '-p',
      'beta',
      '-p',
      'alpha',
      '-t',
      'build',
    ])).rejects.toThrow('plan or dist')
    await expect(runCli(['-p', 'beta', '-p', 'alpha'])).rejects.toThrow('Target is required')
    expect(await readFile('release', 'utf8')).toBe('previous output')
    await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  async function packagePair(source: string, firstMode: 'archive' | 'move', output: string, cleanSecond: boolean): Promise<void> {
    terminal(false)
    await writeFile('pack.mjs', `
      import { mkdirSync, writeFileSync } from 'node:fs';
      const key = process.env.MATRIX_PRODUCT_KEY;
      const dir = process.env.FIXTURE_OUTPUT;
      mkdirSync(dir, { recursive: true });
      writeFileSync(dir + '/' + key + '.txt', key);
    `)
    await writeFile('prepare.mjs', 'import { writeFileSync } from "node:fs"; writeFileSync("started", "yes")')
    const shared = {
      prepare: 'node prepare.mjs',
      targets: { dist: 'node pack.mjs' },
    }
    const product = (outputDir: string, mode: 'archive' | 'move', clean: boolean, dir: string): ProductConfig => ({
      version: '1.0.0',
      env: { FIXTURE_OUTPUT: dir },
      variants: {
        desktop: {
          project: 'shared',
          targets: {
            dist: {
              outputDir,
              artifacts: { mode, clean },
            },
          },
        },
      },
    })
    await writeFile('matrix.config.json', JSON.stringify({
      projects: { shared },
      products: {
        alpha: product(source, firstMode, true, `${source}/sub`),
        beta: product(output, 'move', cleanSecond, output),
      },
    }))
    await runCli([
      'dist',
      '-p',
      'alpha',
      '-p',
      'beta',
    ])
  }

  async function expectNoPackaging(): Promise<void> {
    await expect(lstat('started')).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(lstat('artifacts')).rejects.toMatchObject({ code: 'ENOENT' })
  }

  async function delivery(product: string): Promise<string> {
    const destination = `artifacts/${product}/production`
    const entries = await readdir(destination)
    expect(entries).toHaveLength(1)
    return path.join(destination, entries[0]!)
  }

  async function expectBetaOnly(): Promise<void> {
    const directory = await delivery('beta')
    expect(await readdir(directory)).toEqual(['beta.txt'])
    expect(await readFile(path.join(directory, 'beta.txt'), 'utf8')).toBe('beta')
  }

  it('checks nested reuse against the directory that replaces a cleaned link, before touching it', async () => {
    await mkdir('old')
    await symlink(path.join(cwd, 'old'), 'release', 'junction')
    await symlink(path.join(cwd, 'release'), 'alias', 'junction')
    for (const output of ['release/sub', 'alias/sub']) {
      await expect(packagePair('release', 'archive', output, false)).rejects.toThrow('beta:desktop:dist would reuse output from alpha:desktop:dist')
      expect((await lstat('release')).isSymbolicLink()).toBe(true)
      await expectNoPackaging()
    }
    await packagePair('release', 'archive', 'release/sub', true)
    await expectBetaOnly()
    expect(await readdir('old')).toEqual([])
  })

  it.skipIf(process.platform === 'win32')('follows a link before applying .. in another link target', async () => {
    await mkdir('other/nested', { recursive: true })
    await mkdir('other/release')
    await writeFile('other/release/keep', 'original')
    await symlink('other/nested', 'jump')
    await symlink('jump/../release', 'alias')
    await expect(packagePair('other/release', 'archive', 'alias/sub', false)).rejects.toThrow('beta:desktop:dist would reuse output from alpha:desktop:dist')
    await expectNoPackaging()
    expect(await readFile('other/release/keep', 'utf8')).toBe('original')

    await packagePair('other/release', 'archive', 'alias/sub', true)
    const archive = await readFile(await delivery('alpha'))
    expect(archive.includes('sub/alpha.txt')).toBe(true)
    expect(archive.includes('beta.txt')).toBe(false)
    await expectBetaOnly()
  })

  it('rejects a link whose target would have to be recreated by an earlier command', async () => {
    await mkdir('release/sub', { recursive: true })
    await writeFile('release/sub/keep', 'original')
    await symlink(path.join(cwd, 'release/sub'), 'alias', 'junction')
    await expect(packagePair('release', 'archive', 'alias/output', true)).rejects.toThrow(/Cannot verify symlink .*alias .*after cleaning .*release/)
    await expectNoPackaging()
    expect(await readFile('release/sub/keep', 'utf8')).toBe('original')
  })

  it('rejects a link left dangling by a move but allows rebuilding the real directory', async () => {
    await mkdir('release')
    await writeFile('release/keep', 'original')
    await symlink(path.join(cwd, 'release'), 'alias', 'junction')
    await expect(packagePair('release', 'move', 'alias/sub', false)).rejects.toThrow(/dangling symlink .*alias after moving .*release/)
    await expectNoPackaging()
    expect(await readFile('release/keep', 'utf8')).toBe('original')

    await packagePair('release', 'move', 'release', false)
    const alpha = await delivery('alpha')
    expect(await readdir(alpha)).toEqual(['sub'])
    expect(await readdir(path.join(alpha, 'sub'))).toEqual(['alpha.txt'])
    expect(await readFile(path.join(alpha, 'sub/alpha.txt'), 'utf8')).toBe('alpha')
    await expectBetaOnly()
  })

  it('packages in argument order, keeps the first artifact and never starts a third product after failure', async () => {
    terminal(false)
    const product = {
      version: '1.0.0',
      variants: { desktop: 'shared' },
    }
    await writeFile('matrix.config.json', JSON.stringify({
      projects: {
        shared: {
          targets: {
            dist: {
              command: 'node package.mjs',
              outputDir: 'release',
              artifacts: { mode: 'move' },
            },
          },
        },
      },
      products: { alpha: product, beta: product, gamma: product },
    }))
    await writeFile('package.mjs', `
      import { appendFileSync, writeFileSync } from 'node:fs';
      const key = process.env.MATRIX_PRODUCT_KEY;
      appendFileSync('started', key + ';');
      if (key === 'alpha') process.exit(7);
      writeFileSync('release/owner', key);
    `)
    const messages: string[] = []
    vi.spyOn(consola, 'info').mockImplementation((message) => {
      messages.push(String(message))
    })
    await expect(runCli([
      '-p',
      'beta',
      '--product=alpha',
      '-p',
      'gamma',
      '-t',
      'dist',
    ])).rejects.toThrow('code 7')
    expect(await readFile('started', 'utf8')).toBe('beta;alpha;')
    const summary = messages.at(-1)!
    expect(summary).toMatch(/Product beta: completed.*Product alpha: failed.*Product gamma: not run/s)
    const artifact = summary.match(/Artifact: (.+)/)![1]!
    expect(artifact).toContain('/beta/production/')
    expect(await readFile(path.join(artifact, 'owner'), 'utf8')).toBe('beta')
  })

  it('restores the normal terminal before printing an interactively selected plan', async () => {
    vi.mocked(multiselect).mockResolvedValueOnce(['app'])
    vi.mocked(select).mockResolvedValueOnce('build').mockResolvedValueOnce('run')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {
      expect(terminalOutput.join('')).toContain('\u001B[?1049l')
    })
    await runCli(['plan'])
    expect(log).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(log.mock.calls[0]![0])).tasks.map((task: { id: string }) => task.id))
      .toEqual(['app:web:build', 'app:desktop:build'])
    expect(note).not.toHaveBeenCalled()
  })
})
