import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import path from 'pathe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runCli as executeCli } from '../../src/cli/index.js'
import { createTestExecution } from '../helpers/test-execution.js'
import { releaseResources } from '../helpers/test-resources.js'
import { cleanupTimeout, workflowTestTimeout } from '../helpers/timeouts.js'

const testExecution = createTestExecution()
const runCli = (...args: Parameters<typeof executeCli>) => testExecution.run(() => executeCli(...args))

const execute = promisify(execFile)
const originalCwd = process.cwd()
const directories: string[] = []
const plugin = fileURLToPath(new URL('../../src/unplugin/vite.ts', import.meta.url))
const cli = new URL('../../src/cli/index.ts', import.meta.url).href

beforeEach((ctx) => {
  testExecution.begin(ctx.signal)
  vi.stubEnv('VITEST', undefined)
  // Inherited public keys can override fixture values or add fields to another product.
  for (const key of Object.keys(process.env)) {
    if (/^(?:APP_|ADMIN_|VITE_|MAIN_VITE_|PRELOAD_VITE_|RENDERER_VITE_)/.test(key))
      vi.stubEnv(key, undefined)
  }
})

afterEach(async () => {
  const owned = directories.splice(0)
  try {
    await testExecution.cleanup()
  }
  finally {
    vi.unstubAllEnvs()
    process.chdir(originalCwd)
  }
  await releaseResources(owned.map(directory => () => rm(directory, { recursive: true, force: true })))
}, cleanupTimeout)

async function configure(cwd: string, products = ['alpha', 'beta'], fields = true, admin = false): Promise<void> {
  await writeFile(path.join(cwd, 'matrix.config.mjs'), `export default ${JSON.stringify({
    env: { APP_SHARED: 'shared-value', ADMIN_SHARED: 'admin-value' },
    envSchema: {
      APP_OPTIONAL: { type: 'string', optional: true },
    },
    projects: {
      web: {
        ...(admin
          ? { root: 'web' }
          : {}),
        targets: { build: 'node build.mjs', dev: 'node dev.mjs' },
      },
      ...(admin
        ? {
            admin: {
              root: 'admin',
              targets: { build: 'node build.mjs' },
            },
          }
        : {}),
    },
    products: Object.fromEntries(products.map(name => [
      name,
      {
        env: fields
          ? { [`APP_${name.toUpperCase()}`]: `${name}-private-value` }
          : {},
        variants: {
          web: 'web',
          ...(admin
            ? { admin: 'admin' }
            : {}),
        },
      },
    ])),
  })}`)
}

async function workspace(conditional = false, admin = false): Promise<string> {
  const cwd = path.normalize(await realpath(await mkdtemp(path.join(os.tmpdir(), 'matrix-shared-contract-'))))
  directories.push(cwd)
  await symlink(fileURLToPath(new URL('../../node_modules', import.meta.url)), path.join(cwd, 'node_modules'), 'junction')
  await writeFile(path.join(cwd, 'package.json'), '{"type":"module"}')
  await configure(cwd, ['alpha', 'beta'], true, admin)
  const scopes = [
    [
      'web',
      'APP_',
      admin
        ? path.join(cwd, 'web')
        : cwd,
    ],
    ...(admin
      ? [
          [
            'admin',
            'ADMIN_',
            path.join(cwd, 'admin'),
          ],
        ]
      : []),
  ]
  for (const [scope, prefix, directory] of scopes as [string, string, string][]) {
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, 'build.mjs'), `
      import { build } from "vite";
      process.env.${prefix}HOST_ONLY = 'host-only-value';
      await build();
    `)
    await writeFile(path.join(directory, 'entry.mjs'), `
      import { matrix } from 'virtual:matrix/runtime/${scope}';
      export const snapshot = { config: matrix.config, product: matrix.product.key };
      console.log(JSON.stringify(snapshot));
    `)
    await writeFile(path.join(directory, 'vite.config.mjs'), `
      import matrix from ${JSON.stringify(plugin)};
      export default ({ command }) => ({
        ${conditional && scope === 'web'
          ? 'envDir: command === "serve" ? "development-env" : "production-env",'
          : ''}
        plugins: [matrix({ scope: '${scope}', envPrefix: '${prefix}' })],
        build: {
          outDir: 'dist-' + process.env.MATRIX_PRODUCT_KEY,
          lib: { entry: 'entry.mjs', formats: ['es'], fileName: () => 'entry.mjs' },
          minify: false,
        },
      });
    `)
  }
  await writeFile(path.join(cwd, 'dev.mjs'), `
    import { rename, writeFile } from 'node:fs/promises';
    import { writeFileSync } from 'node:fs';
    import { createServer } from 'vite';
    const server = await createServer({ server: { host: '127.0.0.1', port: 0 } });
    server.httpServer.once('close', () => writeFileSync('dev-cleanup', 'closed'));
    await server.listen();
    const { snapshot } = await server.ssrLoadModule('/entry.mjs');
    // Publish only the complete payload: file existence is the readiness signal.
    await writeFile('dev-ready.tmp', JSON.stringify({ url: server.resolvedUrls.local[0], snapshot }));
    await rename('dev-ready.tmp', 'dev-ready');
  `)
  if (conditional) {
    for (const [directory, key] of [
      ['development-env', 'APP_DEV_ONLY'],
      ['production-env', 'APP_BUILD_ONLY'],
    ]) {
      await mkdir(path.join(cwd, directory!))
      await writeFile(path.join(cwd, directory!, '.env'), `${key}=branch-private-value\n`)
    }
  }
  process.chdir(cwd)
  return cwd
}

async function productSchemaWorkspace(betaEnv: Record<string, string> = { APP_QUOTA: '7' }): Promise<string> {
  const cwd = await workspace()
  await rm(path.join(cwd, 'matrix.config.mjs'))
  const directory = path.join(cwd, 'matrix.config')
  await mkdir(directory)
  await writeFile(path.join(directory, 'index.ts'), `
    import alpha from './alpha.ts'
    import beta from './beta.ts'
    export default {
      envSchema: { APP_SHARED: { type: 'boolean', default: true } },
      projects: { web: { prepare: 'node prepare.mjs', targets: { build: 'node build.mjs', dist: 'node build.mjs' } } },
      products: { alpha, beta },
    }
  `)
  await writeFile(path.join(cwd, 'prepare.mjs'), `
    import assert from 'node:assert/strict'
    const alpha = process.env.MATRIX_PRODUCT_KEY === 'alpha'
    const schema = JSON.parse(process.env.__MATRIX_ENV_SCHEMA)
    assert.equal(schema.APP_SHARED.type, 'boolean')
    assert.equal('APP_ENABLED' in schema, alpha)
    assert.equal('APP_QUOTA' in schema, !alpha)
    assert.equal(process.env.APP_LIMIT, alpha ? '11' : '22')
  `)
  await writeFile(path.join(directory, 'alpha.ts'), `export default {
    envSchema: {
      APP_ENABLED: { type: 'boolean', default: false },
      APP_LIMIT: { type: 'number', default: 11 },
    },
    variants: { web: 'web' },
  }`)
  await writeFile(path.join(directory, 'beta.ts'), `export default {
    envSchema: {
      APP_LIMIT: { type: 'number', default: 22 },
      APP_QUOTA: { type: 'number' },
    },
    $env: { production: { env: ${JSON.stringify(betaEnv)} } },
    variants: { web: 'web' },
  }`)
  return cwd
}

async function declaration(cwd: string, scope = 'web'): Promise<string> {
  return readFile(path.join(cwd, scope === 'admin'
    ? 'admin'
    : '.', `.matrix/types/matrix-runtime-${scope}.d.ts`), 'utf8')
}

function expectSharedContract(types: string): void {
  for (const field of [
    'alpha?: string',
    'beta?: string',
    'optional?: string',
    'shared: string',
  ])
    expect(types).toContain(`readonly ${field}`)
  for (const key of ['APP_ALPHA', 'APP_BETA', 'APP_OPTIONAL'])
    expect(types).toContain(`readonly ${key}?: string`)
  expect(types).not.toMatch(/private-value|admin-value|ADMIN_SHARED/)
}

async function runtime(cwd: string, product: string, admin = false): Promise<unknown> {
  const snapshots = await Promise.all((admin
    ? ['web', 'admin']
    : ['.']).map(async (directory) => {
    const { stdout } = await execute(process.execPath, [
      path.join(cwd, directory, `dist-${product}/entry.mjs`),
    ], { cwd })
    return JSON.parse(stdout.trim())
  }))
  expect(snapshots[0].product).toBe(product)
  if (admin)
    expect(snapshots[1].product).toBe(product)
  return {
    product,
    web: snapshots[0].config,
    ...(admin
      ? { admin: snapshots[1].config }
      : {}),
  }
}

function isolatedCli(cwd: string, args: string[], instrumentation = '') {
  // Node strips TypeScript but does not map the source tree's .js imports to .ts.
  const sourceLoader = `
    import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, next) {
      try { return next(specifier, context); }
      catch (error) {
        if (error.code !== 'ERR_MODULE_NOT_FOUND' || !specifier.endsWith('.js')) throw error;
        return next(specifier.slice(0, -3) + '.ts', context);
      }
    } });
    ${instrumentation}
    const { runCli } = await import(${JSON.stringify(cli)});
    await runCli(${JSON.stringify(args)});
  `
  let child!: ReturnType<typeof execute>['child']
  const running = testExecution.run(() => {
    const pending = execute(process.execPath, [
      '--experimental-transform-types',
      '--input-type=module',
      '-e',
      sourceLoader,
    ], {
      cwd,
      env: { ...process.env },
      timeout: 120_000,
    })
    child = pending.child
    return pending
  }, () => { child.kill('SIGTERM') })
  return Object.defineProperty(running, 'child', {
    get: () => child,
  }) as typeof running & { child: typeof child }
}

describe('shared project declaration contract', { timeout: workflowTestTimeout }, () => {
  it('keeps split product schemas stable across switches and both dist orders without borrowing defaults', async () => {
    const cwd = await productSchemaWorkspace()
    await runCli(['prepare', 'alpha', '-e', 'production'])
    const prepared = await declaration(cwd)
    for (const field of [
      'shared: boolean',
      'enabled?: boolean',
      'limit: number',
      'quota?: number',
      'APP_SHARED: string',
      'APP_ENABLED?: string',
      'APP_LIMIT: string',
      'APP_QUOTA?: string',
    ])
      expect(prepared).toContain(`readonly ${field}`)

    const configs = {
      alpha: { shared: true, enabled: false, limit: 11 },
      beta: { shared: true, limit: 22, quota: 7 },
    }
    for (const products of [
      ['alpha'],
      ['beta'],
      ['alpha', 'beta'],
      ['beta', 'alpha'],
    ] as const) {
      const target = products.length === 1
        ? 'build'
        : 'dist'
      await runCli([
        target,
        ...products.flatMap(product => ['-p', product]),
      ])
      expect(await declaration(cwd)).toBe(prepared)
      for (const product of products) {
        expect(await runtime(cwd, product)).toEqual({ product, web: configs[product] })
        // A later invocation must produce its own bundle for every selected product.
        await rm(path.join(cwd, `dist-${product}`), { recursive: true })
      }
    }
  })

  it.each(['root', 'product'])('normalizes valid %s numbers in every shared host context', async (scope) => {
    const cwd = await workspace()
    await mkdir('extra')
    await writeFile('extra/.env', 'APP_EXTRA=present')
    await writeFile('vite.config.mjs', `
      import matrix from ${JSON.stringify(plugin)}
      export default {
        envDir: process.env.APP_LIMIT === '10' ? 'extra' : 'empty',
        plugins: [matrix({ scope: 'web', envPrefix: 'APP_' })],
      }
    `)
    const schema = {
      APP_LIMIT: { type: 'number' },
    }
    await writeFile('matrix.config.mjs', `export default ${JSON.stringify({
      envSchema: scope === 'root'
        ? schema
        : undefined,
      projects: {
        web: {
          targets: { build: 'unused' },
        },
      },
      products: {
        alpha: {
          envSchema: scope === 'product'
            ? schema
            : undefined,
          env: { APP_LIMIT: '1e1' },
          variants: { web: 'web' },
        },
        beta: {
          variants: { web: 'web' },
        },
      },
    })}`)
    await runCli(['prepare', 'alpha', '-e', 'production'])
    const prepared = await declaration(cwd)
    expect(prepared).toContain('readonly extra?: string')
    await runCli(['prepare', 'beta', '-e', 'production'])
    expect(await declaration(cwd)).toBe(prepared)
  })

  it('collects a host config generated by the active dist preparation', async () => {
    const cwd = await workspace()
    await rename('vite.config.mjs', 'template.mjs')
    await writeFile('prepare.mjs', `
      import { copyFileSync } from 'node:fs';
      if (process.env.MATRIX_TARGET === 'dist') copyFileSync('template.mjs', 'vite.config.mjs');
    `)
    await writeFile('matrix.config.mjs', `export default {
      projects: { web: { prepare: 'node prepare.mjs', targets: { dist: { command: 'node build.mjs', typegen: true } } } },
      products: {
        alpha: { variants: { web: 'web' } },
        beta: { env: { APP_BETA: 'beta-only' }, variants: { web: 'web' } },
      },
    }`)
    await runCli(['dist', 'alpha'])
    expect(await declaration(cwd)).toContain('readonly beta?: string')
    expect(await runtime(cwd, 'alpha')).toEqual({ product: 'alpha', web: {} })
  })

  it('stops explicit dist collection before the command if preparation leaves no host', async () => {
    await workspace()
    await rm('vite.config.mjs')
    await writeFile('trace.mjs', `import { appendFileSync } from 'node:fs'; appendFileSync('trace', process.argv[2] + ';')`)
    await writeFile('matrix.config.mjs', `export default {
      projects: { web: { prepare: 'node trace.mjs prepare', targets: { dist: { command: 'node trace.mjs command', typegen: true } } } },
      products: { alpha: { variants: { web: 'web' } } },
    }`)
    await expect(runCli(['dist', 'alpha'])).rejects.toThrow(/No host config.*web.*project\.configFile.*dist\.typegen: false/)
    expect(await readFile('trace', 'utf8')).toBe('prepare;')
  })

  it('lets a variant opt into shared dist without schemas or active preparation', async () => {
    const cwd = await workspace()
    await writeFile('matrix.config.mjs', `export default {
      projects: { web: {
        prepare: 'node prepare.mjs',
        targets: { dist: { command: 'node build.mjs', typegen: false } },
      } },
      products: {
        alpha: { variants: { web: { project: 'web', targets: { dist: { typegen: true, prepare: false } } } } },
        beta: { env: { APP_BETA: 'beta-only' }, variants: { web: 'web' } },
      },
    }`)
    await writeFile('prepare.mjs', `if (process.env.MATRIX_TARGET === 'dist') throw new Error('unexpected dist preparation')`)
    await runCli(['dist', 'alpha'])
    expect(await declaration(cwd)).toContain('readonly beta?: string')
    expect(await runtime(cwd, 'alpha')).toEqual({ product: 'alpha', web: {} })
  })

  it.each(['target', 'variant', 'native'])('skips host loading despite a shared product schema with %s opt-out', async (scenario) => {
    await workspace()
    await writeFile('vite.config.mjs', `throw new Error('packaging must not load the host')`)
    await writeFile('prepare.mjs', `import { appendFileSync } from 'node:fs'; appendFileSync('trace', process.env.MATRIX_PRODUCT_KEY + ':' + process.env.MATRIX_TARGET + ';')`)
    const web = scenario === 'variant'
      ? {
          project: 'web',
          targets: {
            dist: { typegen: false },
          },
        }
      : 'web'
    await writeFile('matrix.config.mjs', `export default ${JSON.stringify({
      projects: {
        web: {
          typegen: scenario === 'native'
            ? false
            : undefined,
          prepare: 'node prepare.mjs',
          targets: {
            dist: { command: 'node -v', typegen: scenario !== 'target' },
            preview: { command: 'node -v', typegen: true },
          },
        },
      },
      products: {
        alpha: {
          envSchema: {
            APP_LIMIT: { type: 'number', default: 1 },
          },
          variants: { web },
        },
        beta: {
          variants: { web },
        },
      },
    })}`)
    await runCli(['dist', '-p', 'beta', '-p', 'alpha'])
    await runCli(['preview', 'alpha'])
    expect(await readFile('trace', 'utf8')).toBe('beta:dist;alpha:dist;alpha:preview;')
  })

  it.each(['unrelated', 'empty'])('skips extra dist preparation for an %s product schema', async (scenario) => {
    await workspace()
    await mkdir('other')
    await mkdir('web')
    await writeFile('web/vite.config.mjs', 'throw new Error("dist must not load this host")')
    await writeFile('web/prepare.mjs', `import { appendFileSync } from 'node:fs'; appendFileSync('trace', process.env.MATRIX_TARGET + ';')`)
    await writeFile('matrix.config.mjs', `export default ${JSON.stringify({
      envSchema: {
        VITE_SHARED: { type: 'string', default: 'root' },
      },
      projects: {
        web: {
          root: 'web',
          prepare: 'node prepare.mjs',
          targets: { dist: 'node -v' },
        },
        other: {
          root: 'other',
          targets: { dist: 'unused' },
        },
      },
      products: {
        alpha: {
          envSchema: scenario === 'empty'
            ? {}
            : {
                APP_LIMIT: { type: 'number' },
              },
          variants: {
            web: scenario === 'empty'
              ? 'web'
              : 'other',
          },
        },
        beta: {
          variants: { web: 'web' },
        },
      },
    })}`)
    await runCli(['dist', 'beta'])
    expect(await readFile('web/trace', 'utf8')).toBe('dist;')
  })

  it.each(['web', 'alias'])('builds Beta without Alpha’s required field and keeps shared types on direct dist (%s)', async (owner) => {
    const cwd = await workspace()
    await symlink(cwd, 'linked-project', 'junction')
    await writeFile('matrix.config.mjs', `export default {
      projects: {
        web: { targets: { build: 'node build.mjs', dist: 'node build.mjs' } },
        alias: { root: 'linked-project', targets: { build: 'node build.mjs' } },
      },
      products: {
        alpha: { envSchema: { APP_LIMIT: { type: 'number' } }, variants: { web: '${owner}' } },
        beta: { variants: { web: 'web' } },
      },
    }`)
    await runCli(['build', 'beta'])
    expect(await runtime(cwd, 'beta')).toEqual({ product: 'beta', web: {} })
    const prepared = await declaration(cwd)
    expect(prepared).toContain('readonly limit?: number')
    await rm('dist-beta', { recursive: true })
    await runCli(['dist', 'beta'])
    expect(await runtime(cwd, 'beta')).toEqual({ product: 'beta', web: {} })
    expect(await declaration(cwd)).toBe(prepared)
  })

  it('verifies a nested consumer root before publishing shared dist declarations', async () => {
    const cwd = await workspace()
    await symlink(path.join(cwd, 'missing'), 'nested', 'junction')
    await writeFile('matrix.config.mjs', `export default {
      projects: {
        web: { targets: { dist: 'node build.mjs' } },
        nested: { root: 'nested', targets: { build: 'unused' } },
      },
      products: {
        alpha: { envSchema: { APP_LIMIT: { type: 'number' } }, variants: { app: 'nested' } },
        beta: { variants: { app: 'web' } },
      },
    }`)
    await expect(runCli(['dist', 'beta'])).rejects.toThrow('Cannot resolve Matrix output ownership through dangling symlink')
    await expect(declaration(cwd)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects a dangling declaration directory owned by the active dist host', async () => {
    const cwd = await productSchemaWorkspace()
    await mkdir('.matrix')
    await symlink(path.join(cwd, 'missing'), path.join(cwd, '.matrix/types'), 'junction')
    await expect(runCli(['dist', 'beta'])).rejects.toThrow('Cannot resolve Matrix output ownership through dangling symlink')
  })

  it('validates a bad product override only when that product is selected', async () => {
    const cwd = await productSchemaWorkspace({ APP_QUOTA: 'invalid-quota' })
    await runCli(['dist', 'alpha'])
    expect(await runtime(cwd, 'alpha')).toEqual({
      product: 'alpha',
      web: { shared: true, enabled: false, limit: 11 },
    })
    await expect(runCli(['dist', 'beta'])).rejects.toThrow('Invalid environment field APP_QUOTA: expected number')
  })

  it('requires a product field at the consuming Vite build, not during preparation', async () => {
    const cwd = await productSchemaWorkspace({})
    await runCli(['prepare', 'beta', '-e', 'production'])
    expect(await declaration(cwd)).toContain('readonly quota?: number')
    await expect(isolatedCli(cwd, ['dist', 'beta'])).rejects.toMatchObject({
      stderr: expect.stringContaining('Missing required environment field APP_QUOTA'),
    })
  })

  it('rejects a late Vite string under a sibling product’s boolean key without changing the declaration', async () => {
    const cwd = await productSchemaWorkspace()
    await runCli(['prepare', 'beta', '-e', 'production'])
    const prepared = await declaration(cwd)
    await writeFile(path.join(cwd, 'build.mjs'), `
      import { build } from 'vite';
      process.env.APP_ENABLED = 'true';
      await build({ envPrefix: 'APP_' });
    `)
    await expect(isolatedCli(cwd, ['dist', 'beta'])).rejects.toMatchObject({
      stderr: expect.stringContaining('APP_ENABLED'),
    })
    expect(await declaration(cwd)).toBe(prepared)
  })

  it('selects legacy aliases from the active product within the shared prepared fields', async () => {
    const cwd = await workspace()
    await writeFile(path.join(cwd, 'matrix.config.mjs'), `export default ${JSON.stringify({
      projects: {
        web: {
          targets: { build: 'node build.mjs' },
        },
      },
      products: {
        alpha: {
          env: { APP_API_BASE: 'alpha-value' },
          variants: { web: 'web' },
        },
        beta: {
          env: { APP_API__BASE: 'beta-value' },
          variants: { web: 'web' },
        },
      },
    })}`)
    await runCli(['prepare'])
    const prepared = await declaration(cwd)
    expect(prepared).toContain('readonly apiBase?: string')
    for (const product of ['alpha', 'beta']) {
      await runCli(['build', product])
      expect(await runtime(cwd, product)).toEqual({
        product,
        web: { apiBase: `${product}-value` },
      })
      expect(await declaration(cwd)).toBe(prepared)
    }
  })

  it('keeps the full prepared contract through single-product builds and switches without leaking runtime values', async () => {
    const cwd = await workspace(false, true)
    // Sibling roots keep this scope-isolation fixture independent of the
    // separate overlapping-root ownership regressions.
    const web = path.join(cwd, 'web')
    await runCli(['prepare'])
    const prepared = await declaration(web)
    const admin = await declaration(cwd, 'admin')
    expect(admin).toContain('readonly shared: string')
    expect(admin).not.toMatch(/APP_ALPHA|APP_BETA|readonly alpha|readonly beta/)

    for (const product of ['alpha', 'beta']) {
      await runCli(['build', product])
      const built = await declaration(web)
      expectSharedContract(built)
      expect(built).toBe(prepared)
      expect(await declaration(cwd, 'admin')).toBe(admin)
      expect(await runtime(cwd, product, true)).toEqual({
        product,
        web: { shared: 'shared-value', [product]: `${product}-private-value` },
        admin: { shared: 'admin-value' },
      })
    }
  })

  it('includes every associated product during selected preparation and removes stale fields after edits', async () => {
    const cwd = await workspace()
    await runCli(['prepare', 'alpha'])
    expectSharedContract(await declaration(cwd))

    await configure(cwd, ['alpha'])
    await runCli(['prepare', 'alpha'])
    const reduced = await declaration(cwd)
    expect(reduced).toContain('readonly alpha: string')
    expect(reduced).not.toMatch(/APP_BETA|readonly beta/)

    await configure(cwd, ['alpha'], false)
    await runCli(['prepare', 'alpha'])
    const cleared = await declaration(cwd)
    expect(cleared).toContain('readonly shared: string')
    expect(cleared).not.toMatch(/APP_ALPHA|APP_BETA|readonly alpha|readonly beta/)
  })

  it('includes real serve and build config branches in one stable contract', async () => {
    const cwd = await workspace(true)
    await runCli(['prepare', 'alpha'])
    const prepared = await declaration(cwd)
    expectSharedContract(prepared)
    expect(prepared).toContain('readonly devOnly?: string')
    expect(prepared).toContain('readonly buildOnly?: string')
    await runCli(['build', 'beta'])
    expect(await declaration(cwd)).toBe(prepared)
    expect(await runtime(cwd, 'beta')).toEqual({
      product: 'beta',
      web: { shared: 'shared-value', beta: 'beta-private-value', buildOnly: 'branch-private-value' },
    })
  })

  // Keep each stateful sequence together, with five real builds per workflow budget.
  it.each([
    {
      scenario: 'single-product lifecycle',
      steps: [
        ['prepare', 'alpha'],
        ['dev', 'alpha'],
        ['build', 'alpha'],
        ['dist', 'alpha'],
        ['prepare', 'alpha'],
        ['build', 'beta'],
        ['dist', 'beta'],
      ],
    },
    {
      scenario: 'cold dist and both packaging orders',
      steps: [
        ['dist', 'alpha'],
        ['prepare', 'alpha'],
        ['dist', 'alpha', 'beta'],
        ['dist', 'beta', 'alpha'],
      ],
    },
  ] as const)('keeps real electron-vite scope contracts across $scenario', async ({ steps }) => {
    const cwd = await workspace()
    await rm(path.join(cwd, 'node_modules'))
    await mkdir(path.join(cwd, 'node_modules'))
    // Source-config bundling externalizes Matrix's dependencies into the fixture.
    // Link each package's physical directory, including scoped dependencies:
    // linking a scope directory can leave its relative pnpm links unresolved on Windows.
    const modules = fileURLToPath(new URL('../../node_modules', import.meta.url))
    const { dependencies } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))
    for (const name of Object.keys(dependencies)) {
      const destination = path.join(cwd, 'node_modules', name)
      await mkdir(path.dirname(destination), { recursive: true })
      await symlink(await realpath(path.join(modules, name)), destination, 'junction')
    }
    // Keep the example's real electron-vite/Vite pair instead of the root host.
    for (const name of ['vite', 'electron-vite'])
      await symlink(await realpath(fileURLToPath(new URL(`../../examples/electron-web/node_modules/${name}`, import.meta.url))), path.join(cwd, 'node_modules', name), 'junction')
    await rm(path.join(cwd, 'vite.config.mjs'))
    await writeFile(path.join(cwd, 'matrix.config.mjs'), `export default ${JSON.stringify({
      envSchema: {
        VITE_SHARED: { type: 'string' },
        MAIN_VITE_COUNT: { type: 'number' },
      },
      env: { VITE_SHARED: 'shared-value', MAIN_VITE_MAIN_ONLY: 'main-private-value', PRELOAD_VITE_PRELOAD_ONLY: 'preload-private-value' },
      projects: {
        desktop: {
          prepare: 'node prepare.mjs',
          targets: {
            dev: { command: 'node build.mjs', continuous: false },
            build: 'node build.mjs',
            dist: { command: 'node build.mjs', typegen: true },
          },
        },
      },
      products: Object.fromEntries(['alpha', 'beta'].map(product => [
        product,
        {
          env: {
            [`VITE_${product.toUpperCase()}`]: `${product}-private-value`,
            MAIN_VITE_COUNT: product === 'alpha'
              ? 1
              : 2,
          },
          variants: { desktop: 'desktop' },
        },
      ])),
    })}`)
    await writeFile('prepare.mjs', `import { writeFileSync } from 'node:fs'; writeFileSync('active', process.env.MATRIX_PRODUCT_KEY + ':' + process.env.MATRIX_TARGET)`)
    await writeFile('build.mjs', `
      import assert from 'node:assert/strict';
      import { readFileSync } from 'node:fs';
      import { build } from 'electron-vite';
      assert.equal(readFileSync('active', 'utf8'), process.env.MATRIX_PRODUCT_KEY + ':' + process.env.MATRIX_TARGET);
      await build();
    `)
    for (const scope of ['main', 'preload', 'renderer']) {
      await writeFile(path.join(cwd, `${scope}-entry.ts`), `
        import { matrix } from 'virtual:matrix/runtime${scope === 'renderer'
          ? ''
          : `/${scope}`}';
        console.log(JSON.stringify({ product: matrix.product.key, target: matrix.target, config: matrix.config }));
      `)
    }
    await writeFile(path.join(cwd, 'index.html'), '<script type="module" src="/renderer-entry.ts"></script>')
    await writeFile(path.join(cwd, 'electron.vite.config.mjs'), `
      import matrix from ${JSON.stringify(plugin)};
      export default {
        main: {
          plugins: [matrix({ scope: 'main' })],
          build: { outDir: 'out-' + process.env.MATRIX_PRODUCT_KEY + '/main', lib: { entry: 'main-entry.ts', fileName: () => 'entry.cjs' } },
        },
        preload: {
          plugins: [matrix({ scope: 'preload' })],
          build: { outDir: 'out-' + process.env.MATRIX_PRODUCT_KEY + '/preload', lib: { entry: 'preload-entry.ts', fileName: () => 'entry.cjs' } },
        },
        renderer: {
          root: '.', plugins: [matrix()],
          build: { outDir: 'out-' + process.env.MATRIX_PRODUCT_KEY + '/renderer', rollupOptions: { input: 'index.html' }, minify: false },
        },
      };
    `)
    const files = ['matrix-runtime-main.d.ts', 'matrix-runtime-preload.d.ts', 'matrix-runtime.d.ts']
    let baseline: string[] | undefined
    for (const [target, ...products] of steps) {
      await runCli([
        target,
        ...products.flatMap(product => ['-p', product]),
        '-e',
        'production',
      ])
      const types = await Promise.all(files.map(file => readFile(path.join(cwd, '.matrix/types', file), 'utf8')))
      if (baseline) {
        expect(types).toEqual(baseline)
      }
      else {
        for (const contract of types) {
          expect(contract).toContain('readonly VITE_SHARED: string')
          expect(contract).toContain('readonly VITE_ALPHA?: string')
          expect(contract).toContain('readonly alpha?: string')
          expect(contract).toContain('readonly beta?: string')
          expect(contract).not.toContain('private-value')
        }
        expect(types[0]).toContain('readonly MAIN_VITE_COUNT?: string')
        expect(types[0]).toContain('readonly count: number')
        expect(types[0]).toContain('readonly mainOnly: string')
        expect(types[0]).not.toMatch(/preloadOnly|PRELOAD_VITE/)
        expect(types[1]).toContain('readonly preloadOnly: string')
        expect(types[1]).not.toMatch(/mainOnly|MAIN_VITE/)
        expect(types[2]).not.toMatch(/mainOnly|preloadOnly|MAIN_VITE|PRELOAD_VITE/)
        baseline = types
      }
      if (target !== 'prepare') {
        for (const product of products)
          await verifyBundle(product, target)
      }
    }

    async function verifyBundle(product: string, target: string) {
      for (const scope of ['main', 'preload']) {
        const directory = path.join(cwd, `out-${product}`, scope)
        const entry = (await readdir(directory)).find(file => /\.(?:cjs|m?js)$/.test(file))!
        const { stdout } = await execute(process.execPath, [
          path.join(directory, entry),
        ], { cwd })
        expect(JSON.parse(stdout.trim())).toEqual({
          product,
          target,
          config: {
            shared: 'shared-value',
            [product]: `${product}-private-value`,
            [`${scope}Only`]: `${scope}-private-value`,
            ...(scope === 'main'
              ? {
                  count: product === 'alpha'
                    ? 1
                    : 2,
                }
              : {}),
          },
        })
      }
      const assets = path.join(cwd, `out-${product}/renderer/assets`)
      const renderer = (await Promise.all((await readdir(assets)).filter(file => file.endsWith('.js')).map(file => readFile(path.join(assets, file), 'utf8')))).join('\n')
      expect(renderer).toContain(`${product}-private-value`)
      expect(renderer).not.toContain(`${product === 'alpha'
        ? 'beta'
        : 'alpha'}-private-value`)
      expect(renderer).not.toMatch(/main-private-value|preload-private-value/)
      await rm(path.join(cwd, `out-${product}`), { recursive: true })
    }
  })

  it.skipIf(process.platform === 'win32')('keeps the serve contract and runtime stable until SIGINT closes the real dev server', async () => {
    const cwd = await workspace(true)
    await runCli(['prepare', 'alpha'])
    const prepared = await declaration(cwd)
    const running = isolatedCli(cwd, ['dev', 'beta'])
    // Attach a rejection handler immediately: SIGINT intentionally exits with 130.
    const stopped = running.catch(error => error)
    try {
      const ready = JSON.parse(await waitForFile(path.join(cwd, 'dev-ready')))
      expect((await fetch(new URL('/entry.mjs', ready.url))).status).toBe(200)
      expect(ready.snapshot).toEqual({
        product: 'beta',
        config: { shared: 'shared-value', beta: 'beta-private-value', devOnly: 'branch-private-value' },
      })
      expectSharedContract(await declaration(cwd))
      expect(await declaration(cwd)).toBe(prepared)
      running.child.kill('SIGINT')
      const result = await stopped
      expect(result.code).toBe(130)
      expect(await readFile(path.join(cwd, 'dev-cleanup'), 'utf8')).toBe('closed')
      await expect(fetch(new URL('/entry.mjs', ready.url))).rejects.toThrow()
      expect(await declaration(cwd)).toBe(prepared)
    }
    finally {
      if (running.child.exitCode === null)
        running.child.kill('SIGINT')
      await stopped
    }
  })

  it('preserves the contract when independent CLI processes demonstrably contend on the same lock', async () => {
    const cwd = await workspace()
    const owner = isolatedCli(cwd, ['prepare', 'alpha'], lockBarrier('owner'))
    const ownerDone = owner
    void ownerDone.catch(() => {})
    let contender: ReturnType<typeof isolatedCli> | undefined
    try {
      await waitForFile(path.join(cwd, 'owner-acquired'))
      contender = isolatedCli(cwd, ['build', 'beta'], lockBarrier('contender'))
      void contender.catch(() => {})
      // Written only when the second process receives EEXIST from the actual
      // lock mkdir. The first process cannot collect or publish before release.
      await waitForFile(path.join(cwd, 'contender-waiting'))
      await expect(readFile(path.join(cwd, '.matrix/types/matrix-runtime-web.d.ts'))).rejects.toMatchObject({ code: 'ENOENT' })
      await writeFile(path.join(cwd, 'release-owner'), '')
      await Promise.all([ownerDone, contender])
      expectSharedContract(await declaration(cwd))
      expect(await runtime(cwd, 'beta')).toEqual({
        product: 'beta',
        web: { shared: 'shared-value', beta: 'beta-private-value' },
      })
    }
    finally {
      await writeFile(path.join(cwd, 'release-owner'), '')
      await Promise.allSettled([
        ownerDone,
        ...(contender
          ? [contender]
          : []),
      ])
    }
  })
})

async function waitForFile(file: string): Promise<string> {
  let content = ''
  await vi.waitFor(async () => {
    content = await readFile(file, 'utf8')
  }, { timeout: 60_000, interval: 20 })
  return content
}

function lockBarrier(role: 'owner' | 'contender'): string {
  return `
    const fs = (await import('node:fs/promises')).default;
    const { syncBuiltinESMExports } = await import('node:module');
    const mkdir = fs.mkdir;
    fs.mkdir = async function (directory, ...args) {
      if (!String(directory).match(/matrix-types-.*\\.lock$/)) return mkdir(directory, ...args);
      try {
        const result = await mkdir(directory, ...args);
        if (${JSON.stringify(role)} === 'owner') {
          await fs.writeFile('owner-acquired', '');
          while (true) {
            try { await fs.access('release-owner'); break; }
            catch { await new Promise(resolve => setTimeout(resolve, 10)); }
          }
        }
        return result;
      } catch (error) {
        if (error.code === 'EEXIST') await fs.writeFile(${JSON.stringify(`${role}-waiting`)}, '');
        throw error;
      }
    };
    syncBuiltinESMExports();
  `
}
