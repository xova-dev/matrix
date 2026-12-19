import fs, { access, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import consola from 'consola'
import path from 'pathe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runCli as executeCli } from '../../src/cli/index.js'
import { MATRIX_ENV_SCHEMA_KEY, MATRIX_TYPE_CONTRACT_KEY } from '../../src/config/env-schema.js'
import { loadMatrixConfig } from '../../src/config/index.js'
import { createExecutionPlan } from '../../src/execution/plan.js'
import { findTypeHost } from '../../src/typegen/prepare.js'
import { processExists } from '../helpers/process-fixture.js'
import { createTestExecution } from '../helpers/test-execution.js'
import { releaseResources } from '../helpers/test-resources.js'
import { cleanupTimeout, fixtureReadyTimeout, workflowTestTimeout } from '../helpers/timeouts.js'

const testExecution = createTestExecution()
const runCli = (...args: Parameters<typeof executeCli>) => testExecution.run(() => executeCli(...args))

const previousCwd = process.cwd()
const directories: string[] = []
const plugin = fileURLToPath(new URL('../../src/unplugin/vite.ts', import.meta.url))
let messages: string[]

beforeEach((ctx) => {
  testExecution.begin(ctx.signal)
  messages = []
  vi.spyOn(consola, 'info').mockImplementation((message) => {
    messages.push(String(message))
  })
})

afterEach(async () => {
  const owned = directories.splice(0)
  try {
    await testExecution.cleanup()
  }
  finally {
    vi.restoreAllMocks()
    syncBuiltinESMExports()
    vi.unstubAllEnvs()
    process.chdir(previousCwd)
  }
  await releaseResources(owned.map(directory => () => rm(directory, { recursive: true, force: true })))
}, cleanupTimeout)

async function temporaryWorkspace(): Promise<string> {
  const cwd = path.normalize(await realpath(await mkdtemp(path.join(os.tmpdir(), 'matrix host types-'))))
  directories.push(cwd)
  return cwd
}

async function workspace(config: string, project: { root?: string, configFile?: string, configHost?: 'vite' | 'electron-vite' | 'nuxt' } = {}): Promise<string> {
  const cwd = await temporaryWorkspace()
  await symlink(fileURLToPath(new URL('../../node_modules', import.meta.url)), path.join(cwd, 'node_modules'), 'junction')
  await writeFile(path.join(cwd, 'package.json'), '{"type":"module"}')
  await writeFile(path.join(cwd, 'matrix.config.mjs'), [
    'export default {',
    '  envSchema: {',
    '    APP_ENABLED: { type: "boolean", default: false },',
    '    APP_REQUIRED: { type: "number" },',
    '    APP_OPTIONAL: { type: "string", optional: true },',
    '    PRIVATE_REQUIRED: { type: "string" },',
    '  },',
    `  projects: { web: ${JSON.stringify({
      ...project,
      targets: { dev: 'node should-not-run.mjs', build: 'node should-not-run.mjs' },
    })} },`,
    '  products: {',
    '    alpha: { env: { APP_ALPHA: "alpha-private-value" }, variants: { web: "web" } },',
    '    beta: { env: { APP_BETA: "beta-private-value" }, variants: { web: "web" } },',
    '  },',
    '}',
  ].join('\n'))
  const projectRoot = path.resolve(cwd, project.root ?? '.')
  await mkdir(projectRoot, { recursive: true })
  await writeFile(path.join(projectRoot, 'vite.config.mjs'), `import matrix from ${JSON.stringify(plugin)};\n${config}`)
  process.chdir(cwd)
  return cwd
}

async function genericWorkspace(): Promise<string> {
  const cwd = await workspace('export default { plugins: [] };')
  await writeFile(path.join(cwd, 'matrix.config.mjs'), `export default {
    projects: {
      frontend: { root: 'apps/web', targets: { test: 'node should-not-run.mjs' } },
      secondary: { root: 'apps/next', targets: { test: 'node should-not-run.mjs' } },
    },
    products: { app: { variants: { web: 'frontend', next: 'secondary' } } },
  }`)
  for (const root of ['web', 'next'])
    await mkdir(path.join(cwd, 'apps', root), { recursive: true })
  return cwd
}

// Each product now resolves both host lifecycles in isolated processes.
// Multi-product collection includes multiple real native host startups.
describe('host-aware type preparation', { timeout: workflowTestTimeout }, () => {
  it('generates types through CLI-injected context when the project has no envSchema', async () => {
    const project = await temporaryWorkspace()
    process.chdir(project)
    vi.stubEnv('VITEST', undefined)
    vi.stubEnv(MATRIX_ENV_SCHEMA_KEY, undefined)
    vi.stubEnv(MATRIX_TYPE_CONTRACT_KEY, undefined)
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('MAIN_VITE_'))
        vi.stubEnv(key, undefined)
    }
    await symlink(fileURLToPath(new URL('../../node_modules', import.meta.url)), path.join(project, 'node_modules'), 'junction')
    await writeFile(path.join(project, 'entry.js'), 'export const value = 1')
    await writeFile(path.join(project, 'package.json'), '{"type":"module"}')
    await writeFile(path.join(project, 'matrix.config.mjs'), `export default {
      env: { MAIN_VITE_WINDOW_TITLE: 'Matrix CLI' },
      projects: { web: { targets: { build: 'node build.mjs' } } },
      products: { app: { variants: { web: 'web' } } },
    }`)
    await writeFile(path.join(project, 'vite.config.mjs'), `
      import matrix from ${JSON.stringify(plugin)};
      export default {
        envPrefix: ['MAIN_VITE_', '__MATRIX_'],
        plugins: [matrix()],
        logLevel: 'silent',
        build: { write: false, lib: { entry: './entry.js', formats: ['es'] } },
      };
    `)
    await writeFile(path.join(project, 'build.mjs'), `
      import { build } from 'vite';
      if (process.env.${MATRIX_ENV_SCHEMA_KEY} !== '{}') throw new Error('Missing CLI context');
      if (process.env.VITEST !== undefined) throw new Error('Vitest would suppress generation');
      await build();
    `)
    await runCli(['build', 'app'])
    const declarations = await readFile(path.join(project, '.matrix/types/matrix-runtime.d.ts'), 'utf8')
    expect(declarations).toContain('readonly MAIN_VITE_WINDOW_TITLE: string')
    expect(declarations).not.toContain(MATRIX_ENV_SCHEMA_KEY)
  })

  it.each([
    ['readdir', 'SIGINT', 130],
    ['writeFile', 'SIGTERM', 143],
  ] as const)('cancels during generic %s without overwriting declarations or starting later projects', async (boundary, signal, exitCode) => {
    const listeners = {
      SIGINT: process.listenerCount('SIGINT'),
      SIGTERM: process.listenerCount('SIGTERM'),
    }
    const cwd = await genericWorkspace()
    const root = path.join(cwd, 'apps/web')
    const output = path.join(root, '.matrix/types/matrix-runtime.d.ts')
    await mkdir(path.dirname(output), { recursive: true })
    await writeFile(output, '// existing declaration')
    let interrupted = false
    const original = fs[boundary]
    vi.spyOn(fs, boundary).mockImplementation(async (...args: unknown[]) => {
      const result = await Reflect.apply(original, fs, args)
      const location = path.normalize(String(args[0]))
      const matches = boundary === 'readdir'
        ? location === root
        : location.startsWith(`${output}.`)
      if (!interrupted && matches) {
        interrupted = true
        process.emit(signal)
      }
      return result
    })
    syncBuiltinESMExports()
    await runCli(['prepare', 'app'])
    expect(interrupted).toBe(true)
    expect(process.exitCode).toBe(exitCode)
    const summaries = messages.filter(message => message.startsWith('Execution '))
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toContain(`Execution cancelled (${signal})`)
    expect(summaries[0]).not.toContain('Failure:')
    expect(await readFile(output, 'utf8')).toBe('// existing declaration')
    expect(await fs.readdir(path.dirname(output))).toEqual(['matrix-runtime.d.ts'])
    await expect(access(path.join(cwd, 'apps/next/.matrix'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(process.listenerCount('SIGINT')).toBe(listeners.SIGINT)
    expect(process.listenerCount('SIGTERM')).toBe(listeners.SIGTERM)
  })

  it('identifies the project and affected task for declaration write failures while retaining earlier outputs', async () => {
    const cwd = await genericWorkspace()
    await writeFile(path.join(cwd, 'apps/next/.matrix'), 'output-blocker')
    await expect(runCli(['prepare', 'app'])).rejects.toThrow('preparation, project secondary, affected task app:next:dev, app:next:build')
    const summaries = messages.filter(message => message.startsWith('Execution '))
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toContain('Execution failed')
    expect(summaries[0]).toContain('project secondary, affected task app:next:dev, app:next:build')
    expect(summaries[0]).toMatch(/ENOTDIR|EEXIST|ENOENT/)
    const earlier = path.join(cwd, 'apps/web/.matrix/types/matrix-runtime.d.ts')
    expect(summaries[0]).toContain(`Artifact: ${earlier}`)
    expect(await readFile(earlier, 'utf8')).toContain('Generated by')
  })

  it.each(['prepare', 'build'])('summarizes %s SIGINT cancellation only after the type worker has exited', async (command) => {
    const cwd = await workspace([
      'import { writeFileSync } from "node:fs";',
      'export default async () => {',
      '  setInterval(() => {}, 1000);',
      '  writeFileSync("ready.pid", String(process.pid));',
      '  await new Promise(() => {});',
      '};',
    ].join(String.fromCharCode(10)))
    const running = runCli([command, 'alpha'])
    void running.catch(() => undefined)
    let pid = 0
    await vi.waitFor(async () => {
      pid = Number(await readFile(path.join(cwd, 'ready.pid'), 'utf8'))
      expect(pid).toBeGreaterThan(0)
    }, { timeout: fixtureReadyTimeout })
    process.emit('SIGINT')
    await running
    expect(process.exitCode).toBe(130)
    expect(processExists(pid)).toBe(false)
    const summaries = messages.filter(message => message.startsWith('Execution '))
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toContain('Execution cancelled (SIGINT)')
    expect(summaries[0]).not.toContain('Failure:')
    await expect(access(path.join(cwd, '.matrix/types/matrix-runtime.d.ts'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('preserves generic declarations when a project adds Vite without the Matrix plugin', async () => {
    const cwd = await workspace('export default { plugins: [] };')
    await writeFile(path.join(cwd, 'matrix.config.mjs'), `export default ${JSON.stringify({
      envSchema: {
        VITE_ENABLED: { type: 'boolean', default: false },
        VITE_OPTIONAL: { type: 'string', optional: true },
        PRIVATE_REQUIRED: { type: 'string' },
      },
      projects: {
        web: {
          targets: { dev: 'node should-not-run.mjs', build: 'node should-not-run.mjs' },
        },
      },
      products: {
        alpha: {
          env: { VITE_ALPHA: 'alpha-private-value' },
          variants: { web: 'web' },
        },
        beta: {
          env: { VITE_BETA: 'beta-private-value' },
          variants: { web: 'web' },
        },
      },
    })}`)
    const configFile = path.join(cwd, 'vite.config.mjs')
    await rename(configFile, path.join(cwd, 'saved-config.mjs'))
    await runCli(['prepare'])
    const output = path.join(cwd, '.matrix/types/matrix-runtime.d.ts')
    const generic = await readFile(output, 'utf8')
    for (const field of [
      'alpha?: string',
      'beta?: string',
      'enabled: boolean',
      'optional?: string',
    ])
      expect(generic).toContain(`readonly ${field}`)
    expect(generic).toContain('readonly VITE_ENABLED: string')
    expect(generic).not.toMatch(/private-value|PRIVATE_REQUIRED/)
    await rm(output)
    await rename(path.join(cwd, 'saved-config.mjs'), configFile)
    await runCli(['prepare'])
    expect(await readFile(output, 'utf8')).toBe(generic)
  })

  it.each([
    [
      { MATRIX_PRODUCT_VERSION: '4.0.0' },
      '3.0.0',
      '2.0.0',
      '4.0.0',
    ],
    [{}, undefined, undefined, '1.0.0'],
  ])('prepares with execution-plan identity and version precedence (%j, %s, %s)', async (env, variantVersion, productVersion, version) => {
    const cwd = await workspace([
      'import { readFileSync } from "node:fs";',
      'const expected = JSON.parse(readFileSync("expected.json", "utf8"));',
      'for (const [key, value] of Object.entries(expected)) {',
      '  if (process.env[key] !== String(value)) throw new Error("Incorrect context: " + key);',
      '}',
      'if (!["dev", "build"].includes(process.env.MATRIX_TARGET)) throw new Error("Incorrect target context");',
      'const nodeEnv = process.env.MATRIX_TARGET === "dev" ? "development" : "production";',
      'if (process.env.NODE_ENV !== nodeEnv || process.env.MATRIX_NODE_ENV !== nodeEnv) throw new Error("Incorrect Node context");',
      'export default { plugins: [matrix()] };',
    ].join('\n'))
    const config = {
      env: { ...env, MATRIX_PRODUCT_NAME: 'Override' },
      suffixes: {
        staging: { name: ' Global', slug: '-global', appId: '.global' },
      },
      projects: {
        web: {
          targets: { dev: 'node should-not-run.mjs', build: 'node should-not-run.mjs' },
        },
      },
      products: {
        app: {
          id: 'example',
          name: 'Product',
          slug: 'product',
          appId: 'dev.product',
          version: productVersion,
          suffixes: {
            staging: { slug: '-product' },
          },
          variants: {
            web: {
              project: 'web',
              name: 'Variant',
              appId: 'dev.variant',
              version: variantVersion,
              suffixes: {
                staging: { appId: '.variant' },
              },
            },
          },
        },
      },
    }
    await writeFile(path.join(cwd, 'package.json'), JSON.stringify({ type: 'module', version: '1.0.0' }))
    await writeFile(path.join(cwd, 'matrix.config.mjs'), `export default ${JSON.stringify(config)}`)
    const loaded = await loadMatrixConfig({ envName: 'staging' })
    const task = createExecutionPlan({
      ...loaded,
      productNames: ['app'],
      target: 'dev',
    }).tasks[0]!
    expect(task.env).toMatchObject({
      MATRIX_PRODUCT_ID: 'example',
      MATRIX_PRODUCT_NAME: 'Override Global',
      MATRIX_PRODUCT_SLUG: 'product-product',
      MATRIX_PRODUCT_APP_ID: 'dev.variant.variant',
      MATRIX_PRODUCT_VERSION: version,
    })
    const expected = Object.fromEntries(Object.entries(task.env).filter(([key]) => key.startsWith('MATRIX_') || key === 'NODE_ENV'))
    await writeFile(path.join(cwd, 'expected.json'), JSON.stringify(Object.fromEntries(Object.entries(expected).filter(([key]) => !['MATRIX_TARGET', 'MATRIX_NODE_ENV', 'NODE_ENV'].includes(key)))))
    await runCli(['prepare', '--env', 'staging'])
    expect(await readFile(path.join(cwd, '.matrix/types/matrix-runtime.d.ts'), 'utf8')).toContain('declare module \'virtual:matrix/runtime\'')
  })

  it('resolves real Vite config without serving or building and unions product keys without requiring values', async () => {
    const cwd = await workspace([
      'import { scope } from "./settings.mjs";',
      'export default async ({ command, mode }) => {',
      '  if (!["serve", "build"].includes(command) || mode !== "staging") throw new Error("Wrong preparation context");',
      '  if (process.env.MATRIX_TARGET !== (command === "serve" ? "dev" : "build") || process.env.MATRIX_VARIANT !== "web") throw new Error("Missing Matrix context");',
      '  if (process.env.MATRIX_PREPARE_LEAK) throw new Error("Config process was reused");',
      '  process.env.MATRIX_PREPARE_LEAK = "local";',
      '  setInterval(() => {}, 1000);',
      '  return {',
      '    root: "app",',
      '    envDir: "environment",',
      '    plugins: [',
      '      { name: "host-prefix", config() { return { envPrefix: ["APP_"] }; }, buildStart() { throw new Error("Must not build"); }, configureServer() { throw new Error("Must not serve"); } },',
      '      matrix({ scope, types: { output: ".matrix/types/custom.d.ts" } }),',
      '    ],',
      '  };',
      '};',
    ].join('\n'))
    await writeFile(path.join(cwd, 'settings.mjs'), 'export const scope = "web";')
    await mkdir(path.join(cwd, 'app/environment'), { recursive: true })
    await writeFile(path.join(cwd, 'app/environment/.env.staging'), 'APP_LOCAL=local-private-value\nOTHER_HIDDEN=hidden-value\n')

    await runCli(['prepare', '--env', 'staging'])

    const declaration = await readFile(path.join(cwd, 'app/.matrix/types/custom.d.ts'), 'utf8')
    expect(declaration).toContain('declare module \'virtual:matrix/runtime/web\'')
    for (const field of [
      'alpha?: string',
      'beta?: string',
      'local: string',
      'enabled: boolean',
      'required: number',
      'optional?: string',
    ])
      expect(declaration).toContain(`readonly ${field}`)
    expect(declaration).not.toMatch(/private-value|hidden-value|OTHER_HIDDEN|PRIVATE_REQUIRED|MATRIX_PREPARE_LEAK/)
    expect(process.env.MATRIX_PREPARE_LEAK).toBeUndefined()
    await expect(access(path.join(cwd, '.matrix/types/matrix-runtime.d.ts'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(access(path.join(cwd, 'dist'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it.each([
    [
      'duplicate scope',
      'export default { plugins: [matrix({ scope: "shared" }), matrix({ scope: "shared" })] };',
      'Duplicate Matrix scope',
      ['types/matrix-runtime-shared.d.ts'],
    ],
    [
      'shared output',
      'export default { plugins: [matrix({ scope: "main", types: { output: ".matrix/same.d.ts" } }), matrix({ scope: "preload", types: { output: ".matrix/same.d.ts" } })] };',
      'Conflicting Matrix type contracts',
      ['same.d.ts'],
    ],
    [
      'product-dependent prefixes',
      'export default { envPrefix: process.env.MATRIX_PRODUCT_KEY === "alpha" ? "APP_" : "OTHER_", plugins: [matrix()] };',
      'Conflicting Matrix type contracts',
      ['types/matrix-runtime.d.ts'],
    ],
    [
      'product-dependent scopes',
      'export default { plugins: [matrix({ scope: process.env.MATRIX_PRODUCT_KEY })] };',
      'Matrix scopes change',
      ['types/matrix-runtime-alpha.d.ts', 'types/matrix-runtime-beta.d.ts'],
    ],
    [
      'late config failure',
      'export default () => { if (process.env.MATRIX_PRODUCT_KEY === "beta") throw new Error("beta config failed"); return { plugins: [matrix()] }; };',
      'beta config failed',
      ['types/matrix-runtime.d.ts'],
    ],
  ] as const)('rejects %s before changing existing declarations', async (_name, config, message, outputs) => {
    const cwd = await workspace(config)
    const existing = path.join(cwd, '.matrix', outputs[0])
    await mkdir(path.dirname(existing), { recursive: true })
    await writeFile(existing, '// existing declaration\n')
    await expect(runCli(['prepare'])).rejects.toThrow(message)
    const summaries = messages.filter(message => message.startsWith('Execution '))
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toContain('Execution failed')
    expect(summaries[0]).toContain('prepare:types [preparation')
    if (_name === 'late config failure') {
      expect(summaries[0]).toContain('project web')
      expect(summaries[0]).toContain('affected task beta:web:dev')
    }
    expect(await readFile(existing, 'utf8')).toBe('// existing declaration\n')
    for (const output of outputs.slice(1))
      await expect(access(path.join(cwd, '.matrix', output))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('merges host roots that refer to the same directory through a filesystem alias', async () => {
    const cwd = await workspace('export default { root: process.env.MATRIX_PRODUCT_KEY === "alpha" ? "app" : "linked-app", envPrefix: "APP_", plugins: [matrix()] };')
    await mkdir(path.join(cwd, 'app'))
    await symlink(path.join(cwd, 'app'), path.join(cwd, 'linked-app'), 'junction')

    await runCli(['prepare'])

    const declaration = await readFile(path.join(cwd, 'app/.matrix/types/matrix-runtime.d.ts'), 'utf8')
    expect(declaration).toContain('readonly alpha?: string')
    expect(declaration).toContain('readonly beta?: string')
  })

  it('keeps host collection separate from a different product task with the same display ID', async () => {
    const cwd = await workspace('export default { envPrefix: "APP_", plugins: [matrix({ types: true })] };', { root: 'q' })
    await mkdir(path.join(cwd, 'p'))
    await writeFile('record.mjs', `
      import { appendFileSync } from 'node:fs';
      const { MATRIX_PRODUCT_KEY, MATRIX_VARIANT, MATRIX_TARGET, MATRIX_PROJECT, APP_OWNER } = process.env;
      appendFileSync('events', [MATRIX_PRODUCT_KEY, MATRIX_VARIANT, MATRIX_TARGET, MATRIX_PROJECT, APP_OWNER].join('|') + '\\n');
    `)
    await writeFile('matrix.config.mjs', `export default {
      projects: {
        p: { root: 'p', typegen: false, targets: { build: 'node ../record.mjs' } },
        q: { root: 'q', prepare: 'node ../record.mjs', targets: { dev: { continuous: false, command: 'node ../record.mjs' } } },
        shell: { typegen: false, targets: { dist: 'node record.mjs' } },
      },
      products: {
        'a:b': {
          env: { APP_OWNER: 'first' },
          variants: { c: 'p', desktop: { project: 'shell', targets: { dist: { dependsOn: [{ variant: 'c', target: 'build' }] } } } },
        },
        a: {
          env: { APP_OWNER: 'second' },
          variants: { 'b:c': 'q', desktop: { project: 'shell', targets: { dist: { dependsOn: [{ variant: 'b:c', target: 'dev' }] } } } },
        },
      },
    }`)
    await runCli([
      'dist',
      '-p',
      'a:b',
      '-p',
      'a',
      '-v',
      'desktop',
    ])
    expect(await readFile('p/events', 'utf8')).toBe('a:b|c|build|p|first\n')
    const collected = (await readFile('q/events', 'utf8')).trim().split('\n')
    expect(new Set(collected)).toEqual(new Set(['a|b:c|dev|q|second', 'a|b:c|build|q|second']))
    expect(await readFile('events', 'utf8')).toBe('a:b|desktop|dist|shell|first\na|desktop|dist|shell|second\n')
  })

  it('collects every logical project sharing a physical root during selected prepare and build', async () => {
    const cwd = await workspace('export default { envPrefix: "APP_", plugins: [matrix({ types: true })] };')
    await symlink(cwd, path.join(cwd, 'linked-project'), 'junction')
    await writeFile(path.join(cwd, 'matrix.config.mjs'), `export default {
      projects: {
        web: { targets: { build: 'node entry.mjs' } },
        alias: { root: 'linked-project', targets: { build: 'node entry.mjs' } },
      },
      products: {
        alpha: { env: { APP_ALPHA: 'alpha' }, variants: { web: 'web' } },
        beta: { env: { APP_BETA: 'beta' }, variants: { web: 'alias' } },
      },
    }`)
    await writeFile(path.join(cwd, 'entry.mjs'), '')
    await runCli(['prepare', 'alpha'])
    const filename = path.join(cwd, '.matrix/types/matrix-runtime.d.ts')
    const shared = await readFile(filename, 'utf8')
    expect(shared).toContain('readonly alpha?: string')
    expect(shared).toContain('readonly beta?: string')
    await runCli(['build', 'alpha'])
    expect(await readFile(filename, 'utf8')).toBe(shared)
  })

  it('honors types:false instead of falling back to generic declarations', async () => {
    const cwd = await workspace('export default { plugins: [matrix({ types: false })] };')
    await runCli(['prepare'])
    await expect(access(path.join(cwd, '.matrix'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('discovers only root files in Nuxt, electron-vite, Vite priority order', async () => {
    const cwd = await workspace('throw new Error("Must not evaluate configs during discovery");')
    const nested = path.join(cwd, 'nested')
    await mkdir(path.join(nested, 'config'), { recursive: true })
    await writeFile(path.join(nested, 'config/electron.vite.config.mjs'), 'throw new Error("Nested configs are not discovered");')
    // Neither the parent Vite config nor a child-directory config belongs to this root.
    expect(await findTypeHost(nested)).toBeUndefined()
    // A directory named like a config is not a config file.
    await mkdir(path.join(cwd, 'electron.vite.config.ts'))
    expect(await findTypeHost(cwd)).toEqual({
      name: 'vite',
      configFile: path.join(cwd, 'vite.config.mjs'),
    })
    await writeFile(path.join(cwd, 'vite.config.ts'), 'throw new Error("Must not load an ambiguous config");')
    await expect(findTypeHost(cwd)).rejects.toThrow('Ambiguous vite configuration')
    await writeFile(path.join(cwd, 'electron.vite.config.mjs'), 'export default {};')
    expect(await findTypeHost(cwd)).toEqual({
      name: 'electron-vite',
      configFile: path.join(cwd, 'electron.vite.config.mjs'),
    })
    await writeFile(path.join(cwd, 'nuxt.config.ts'), 'export default {};')
    expect(await findTypeHost(cwd)).toEqual({
      name: 'nuxt',
      configFile: path.join(cwd, 'nuxt.config.ts'),
    })
  })

  it('uses project.configFile relative to project root instead of automatic candidates', async () => {
    const cwd = await workspace('export default { plugins: [matrix({ scope: "selected", envPrefix: "APP_" })] };', {
      root: 'project',
      configFile: 'config/vite.config.mjs',
    })
    const projectRoot = path.join(cwd, 'project')
    await mkdir(path.join(projectRoot, 'config'))
    await rename(path.join(projectRoot, 'vite.config.mjs'), path.join(projectRoot, 'config/vite.config.mjs'))
    for (const file of ['vite.config.mjs', 'electron.vite.config.mjs'])
      await writeFile(path.join(projectRoot, file), 'throw new Error("Explicit config must take precedence");')
    await runCli(['prepare'])
    const declaration = await readFile(path.join(projectRoot, '.matrix/types/matrix-runtime-selected.d.ts'), 'utf8')
    expect(declaration).toContain('readonly alpha?: string')
    expect(declaration).toContain('readonly beta?: string')
    await expect(access(path.join(cwd, '.matrix'))).rejects.toMatchObject({ code: 'ENOENT' })
    await writeFile(path.join(projectRoot, 'config/vite.config.mjs'), 'throw new Error("Selected config failed");')
    await expect(runCli(['prepare'])).rejects.toThrow('Selected config failed')
    expect(await readFile(path.join(projectRoot, '.matrix/types/matrix-runtime-selected.d.ts'), 'utf8')).toBe(declaration)
  })

  it.each(['vite.config', 'custom.config.mjs'])('loads explicit Vite filename %s without guessing its host', async (configFile) => {
    const cwd = await workspace('export default { plugins: [matrix({ envPrefix: "APP_" })] };', {
      configFile,
      ...(configFile === 'custom.config.mjs' && { configHost: 'vite' as const }),
    })
    await rename(path.join(cwd, 'vite.config.mjs'), path.join(cwd, configFile))
    expect(await findTypeHost(cwd)).toBeUndefined()
    await runCli(['prepare'])
    const declaration = await readFile(path.join(cwd, '.matrix/types/matrix-runtime.d.ts'), 'utf8')
    expect(declaration).toContain('readonly required: number')
    expect(declaration).toContain('readonly alpha?: string')
  })

  it.each([
    ['nuxt', 'nuxt.config'],
    ['electron-vite', 'electron.vite.config'],
    ['vite', 'vite.config'],
  ] as const)('discovers all six %s JS/TS extensions while keeping extensionless configs explicit-only', async (name, basename) => {
    const cwd = await temporaryWorkspace()
    const configFile = path.join(cwd, basename)
    await writeFile(configFile, 'export default {}')
    expect(await findTypeHost(cwd)).toBeUndefined()
    expect(await findTypeHost(cwd, basename)).toEqual({ name, configFile, explicit: true })
    await expect(findTypeHost(cwd, basename, undefined, name === 'vite'
      ? 'nuxt'
      : 'vite')).rejects.toThrow(`does not match ${name}`)
    for (const extension of ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts']) {
      const filename = `${basename}.${extension}`
      const selected = path.join(cwd, filename)
      await writeFile(selected, 'export default {}')
      expect(await findTypeHost(cwd)).toEqual({ name, configFile: selected })
      expect(await findTypeHost(cwd, filename)).toEqual({ name, configFile: selected, explicit: true })
      await rm(selected)
    }
    for (const extension of ['ts', 'js'])
      await writeFile(path.join(cwd, `${basename}.${extension}`), 'export default {}')
    await expect(findTypeHost(cwd)).rejects.toThrow(`Ambiguous ${name} configuration`)
    expect(await findTypeHost(cwd, basename)).toEqual({ name, configFile, explicit: true })
  })

  it.each([
    'custom.mjs',
    'vite.config.txt',
    'my-vite.config.ts',
    'nuxt.config.js.backup',
    'electron.config',
  ])('requires an explicit host for unrecognized filename %s', async (filename) => {
    const cwd = await temporaryWorkspace()
    const configFile = path.join(cwd, filename)
    await writeFile(configFile, 'export default {}')
    expect(await findTypeHost(cwd)).toBeUndefined()
    await expect(findTypeHost(cwd, filename)).rejects.toThrow('Unsupported host config filename')
    expect(await findTypeHost(cwd, filename, undefined, 'vite')).toEqual({ name: 'vite', configFile, explicit: true })
  })

  it.each([
    ['config/vite.config.mjs', 'ENOENT'],
    ['custom.ts', 'Unsupported host config filename'],
    ['vite.config.ts', 'Host config is not a file'],
  ])('does not fall back from invalid explicit config %s', async (configFile, message) => {
    const cwd = await workspace('export default { plugins: [matrix()] };', { configFile })
    await writeFile(path.join(cwd, 'custom.ts'), 'export default {};')
    await mkdir(path.join(cwd, 'vite.config.ts'))
    await expect(runCli(['prepare'])).rejects.toThrow(message)
    await expect(access(path.join(cwd, '.matrix'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
