import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { execa } from 'execa'
import path from 'pathe'
import { fixtureCode, writeFixture as write } from './pack-fixtures.mjs'
import { runConsumers } from './pack-matrix.mjs'

function fixture(root, tarball, { name, version, electron }, compatibility) {
  mkdirSync(root, { recursive: true })
  write(root, 'package.json', {
    name,
    private: true,
    type: 'module',
    dependencies: {
      '@xova/matrix': `file:${tarball}`,
      ...(!electron && version === compatibility.hosts.vite.at(-1)
        ? compatibility.typecheck.latestViteDependencies
        : compatibility.typecheck.dependencies),
      'vite': version,
      // Rolldown's optional WASM binding also requires explicit peers in strict installs.
      ...(version.startsWith('8.')
        ? compatibility.vite8Dependencies
        : {}),
      ...(electron
        ? { ...compatibility.electron.dependencies, 'electron': electron.electron, 'electron-vite': electron.electronVite }
        : {}),
    },
  })
  write(root, 'matrix.config.mjs', `export default ${JSON.stringify({
    envSchema: {
      VITE_ENABLED: { type: 'boolean', default: false },
      VITE_LIMIT: { type: 'number', default: 3 },
    },
    projects: {
      web: {
        targets: { build: 'node verify-build.mjs' },
      },
    },
    products: {
      app: {
        env: {
          VITE_LABEL: `public-${version}`,
          PRIVATE_TOKEN: 'PRIVATE_SENTINEL',
          MAIN_VITE_MAIN_ONLY: 'MAIN_SENTINEL',
          PRELOAD_VITE_PRELOAD_ONLY: 'PRELOAD_SENTINEL',
        },
        variants: { web: 'web' },
      },
    },
  })}`)
  write(root, 'vite.config.ts', [
    'import { defineConfig } from \'vite\'',
    'import matrix from \'@xova/matrix/vite\'',
    'export default defineConfig({ plugins: [matrix()] })',
  ].join('\n'))
  write(root, 'tsconfig.json', {
    compilerOptions: compatibility.typecheck.compilerOptions,
    include: ['*.ts', '.matrix/types/**/*.d.ts'],
  })
  write(root, 'shared.ts', `
    import type { MatrixConfig, ProductConfig } from '@xova/matrix'
    export const projects = {
      'web-alpha': { targets: { build: 'pnpm build:web' } },
      desktop: { targets: { build: 'pnpm build:desktop' } },
      42: { targets: { build: 'pnpm build:42' } },
    } satisfies MatrixConfig['projects']
    export type Product = ProductConfig<typeof projects>
  `)
  write(root, 'alpha.ts', `
    import type { Product } from './shared.js'
    export const alpha = {
      envSchema: {
        VITE_MODE: { type: 'enum', values: ['remote', 'bundled'], default: 'remote' },
        VITE_LIMIT: { type: 'number' },
      },
      env: { VITE_MODE: 'remote', VITE_LIMIT: '2', VITE_ENABLED: 'true' },
      $env: { qa: { env: { VITE_MODE: 'bundled', VITE_LIMIT: 3 } } },
      variants: {
        web: 'web-alpha',
        shell: { project: 'desktop' },
        short: '42',
        long: { project: '42' },
      },
    } satisfies Product
    const badShort = {
      variants: {
        // @ts-expect-error Short references must name a shared project.
        web: 'web-alhpa',
      },
    } satisfies Product
    const badLong = {
      variants: {
        shell: {
          // @ts-expect-error Object references use the same project keys.
          project: 'deskotp',
        },
      },
    } satisfies Product
    const badNumeric = {
      variants: {
        // @ts-expect-error Only the declared numeric key is available.
        short: '43',
        long: {
          // @ts-expect-error Project references must be strings.
          project: 42,
        },
      },
    } satisfies Product
    const badProduct = {
      variants: alpha.variants,
      // @ts-expect-error Unknown product field.
      versoin: '1.0.0',
    } satisfies Product
    const badVariant = {
      variants: {
        shell: {
          project: 'desktop',
          // @ts-expect-error Unknown variant field.
          targtes: {},
        },
      },
    } satisfies Product
  `)
  write(root, 'check-schema.ts', `
    import { matrixConfigSchema } from '@xova/matrix'
    import * as v from 'valibot'
    const products = v.pick(matrixConfigSchema, ['products'])
    const withoutProducts = v.omit(matrixConfigSchema, ['products'])
    const patch = v.partial(matrixConfigSchema)
    const selected: v.InferOutput<typeof products> = { products: {} }
    const remaining: v.InferOutput<typeof withoutProducts> = { projects: {} }
    const update: v.InferOutput<typeof patch> = {}
    // @ts-expect-error The selected shape must not retain unrelated fields.
    selected.projects
    // @ts-expect-error The omitted key must not remain in the output.
    remaining.products
  `)
  write(root, 'check-products.ts', `
    import { defineMatrixConfig, type ProductConfig, type VariantConfig } from '@xova/matrix'
    import { projects, type Product } from './shared.js'
    import { alpha } from './alpha.js'
    declare module '@xova/matrix' {
      interface ProductConfig { channel?: 'stable' | 'preview' }
    }
    const explicit: Product = { ...alpha, channel: 'stable' }
    const wide: ProductConfig = explicit
    const literal: ProductConfig = alpha
    const legacy: ProductConfig = { variants: { web: 'web-alhpa' } }
    declare function accept(product: Product): void
    // @ts-expect-error A dynamic product does not guarantee the selected project keys.
    const narrowed: Product = legacy
    // @ts-expect-error A later check cannot recover the literal references.
    legacy satisfies Product
    // @ts-expect-error Parameters must enforce the same project keys.
    accept(legacy)
    const config = defineMatrixConfig({ projects, products: { alpha, explicit } })
    const mode: 'remote' | 'bundled' = config.products.alpha.envSchema.VITE_MODE.values[0]
    const selected: 'remote' = config.products.alpha.env.VITE_MODE
    const override: 'bundled' = config.products.alpha.$env.qa.env.VITE_MODE
    const root = { envSchema: { VITE_ENABLED: { type: 'boolean' } } } as const
    defineMatrixConfig({ projects, ...root, products: { alpha } })
    const badEnv = { ...alpha, env: { VITE_MODE: 'unknown' } } satisfies Product
    // @ts-expect-error Split product values must use a declared enum member even without a root schema.
    defineMatrixConfig({ projects, products: { badEnv } })
    const badOverride = { ...alpha, $env: { qa: { env: { VITE_LIMIT: 'many' } } } } satisfies Product
    // @ts-expect-error Product overrides are checked against that product's own declarations.
    defineMatrixConfig({ projects, ...root, products: { badOverride } })
    const badDefault = {
      ...alpha,
      envSchema: { VITE_MODE: { type: 'enum', values: ['remote', 'bundled'], default: 'unknown' } },
    } satisfies Product
    // @ts-expect-error Assembly checks enum defaults in split product declarations.
    defineMatrixConfig({ projects, products: { badDefault } })
    const duplicate = { ...alpha, ...root } satisfies Product
    // @ts-expect-error Identical root declarations cannot be repeated on a product.
    defineMatrixConfig({ projects, ...root, products: { duplicate } })
    const badRoot = { ...alpha, env: { VITE_ENABLED: 'yes' } } satisfies Product
    // @ts-expect-error A product schema does not displace root constraints.
    defineMatrixConfig({ projects, ...root, products: { badRoot } })
    const web: 'web-alpha' = config.products.alpha.variants.web
    const desktop: 'desktop' = config.products.alpha.variants.shell.project
    const short: '42' = config.products.alpha.variants.short
    const long: '42' = config.products.alpha.variants.long.project
    interface Custom extends ProductConfig { region: string }
    declare const dynamic: string
    const variant: VariantConfig = { project: dynamic }
    const custom: Custom = { region: 'test', channel: 'preview', variants: { web: dynamic, shell: variant } }
    defineMatrixConfig({ projects, products: { custom, inline: { variants: { web: dynamic } } } })
  `)
  write(root, 'check.ts', [
    'import { matrix } from \'virtual:matrix/runtime\'',
    'const enabled: boolean = matrix.config.enabled',
    'const limit: number = matrix.config.limit',
    'const label: string = matrix.config.label',
    '// @ts-expect-error Private fields must not enter the public type contract.',
    'matrix.config.privateToken',
    '// @ts-expect-error Runtime fields are read-only.',
    'matrix.config.label = label',
  ].join('\n'))
  write(root, 'entry.ts', [
    'import { matrix } from \'virtual:matrix/runtime\'',
    'if (matrix.isDevelopment) void import(\'./dev-only.js\')',
    'export const value = [matrix.config.label, matrix.config.enabled, matrix.config.limit,',
    '  Object.isFrozen(matrix), Object.isFrozen(matrix.product), Object.isFrozen(matrix.config)]',
  ].join('\n'))
  write(root, 'dev-only.ts', 'export const sentinel = "DEV_ONLY_SENTINEL"; console.log(sentinel)')
  write(root, 'verify-build.mjs', [
    'import assert from \'node:assert/strict\'',
    'import { createRequire } from \'node:module\'',
    'import { build, createServer, version } from \'vite\'',
    'import matrix from \'@xova/matrix/vite\'',
    'const require = createRequire(import.meta.url)',
    `assert.equal(version, ${JSON.stringify(version)})`,
    // Inspect from the real installed Matrix entry, not a workspace symlink.
    'assert.equal(createRequire(import.meta.resolve(\'@xova/matrix/vite\')).resolve(\'vite\'), require.resolve(\'vite\'))',
    'for (const inline of [true, false]) {',
    '  const result = await build({ configFile: false, plugins: [matrix({ inline })], logLevel: "silent",',
    '    build: { write: false, minify: false, lib: { entry: "entry.ts", formats: ["es"] } } })',
    '  const output = result[0].output',
    '  const entry = output.find(item => item.type === "chunk" && item.isEntry)',
    '  const built = await import("data:text/javascript;base64," + Buffer.from(entry.code).toString("base64"))',
    `  assert.deepEqual(built.value, [${JSON.stringify(`public-${version}`)}, false, 3, true, true, true])`,
    '  const code = output.filter(item => item.type === "chunk").map(item => item.code).join(String.fromCharCode(10))',
    '  assert.doesNotMatch(code, /PRIVATE_SENTINEL|MAIN_SENTINEL|PRELOAD_SENTINEL/)',
    '  if (inline) {',
    '    assert.equal(output.filter(item => item.type === "chunk").length, 1)',
    '    assert.doesNotMatch(code, /DEV_ONLY_SENTINEL/)',
    '  }',
    '}',
    'const server = await createServer({ configFile: false, plugins: [matrix()], logLevel: "silent",',
    '  server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } })',
    'try {',
    '  const transformed = await server.transformRequest("/entry.ts")',
    `  assert.ok(transformed?.code.includes(${JSON.stringify(`public-${version}`)}))`,
    '  assert.doesNotMatch(transformed.code, /PRIVATE_SENTINEL|MAIN_SENTINEL|PRELOAD_SENTINEL/)',
    '} finally { await server.close() }',
  ].join('\n'))
  if (electron) {
    write(root, 'electron-entry.ts', 'export {}')
    write(root, 'index.html', '<div>Matrix renderer</div>')
    write(root, 'electron.vite.config.ts', [
      'import { defineConfig } from \'electron-vite\'',
      'import matrix from \'@xova/matrix/vite\'',
      'export default defineConfig({',
      '  main: { plugins: [matrix({ scope: "main" })], build: { lib: { entry: "electron-entry.ts" } } },',
      '  preload: { plugins: [matrix({ scope: "preload" })], build: { lib: { entry: "electron-entry.ts" } } },',
      '  renderer: { root: ".", plugins: [matrix()], build: { rollupOptions: { input: "index.html" } } },',
      '})',
    ].join('\n'))
    write(root, 'check-electron.ts', [
      'import { matrix as main } from \'virtual:matrix/runtime/main\'',
      'import { matrix as preload } from \'virtual:matrix/runtime/preload\'',
      'const mainOnly: string = main.config.mainOnly',
      'const preloadOnly: string = preload.config.preloadOnly',
      '// @ts-expect-error Preload-only fields must not leak into main.',
      'main.config.preloadOnly',
      '// @ts-expect-error Main-only fields must not leak into preload.',
      'preload.config.mainOnly',
    ].join('\n'))
  }
}

async function verifyNativeVite(root, consumer, compatibility, timings) {
  const cwd = path.join(root, 'native')
  mkdirSync(cwd)
  write(cwd, 'package.json', { private: true, type: 'module' })
  write(cwd, 'matrix.config.mjs', `export default ${JSON.stringify({
    projects: {
      web: {
        typegen: false,
        targets: { build: 'node build.mjs' },
      },
    },
    products: Object.fromEntries(['alpha', 'beta'].map(name => [
      name,
      {
        env: { VITE_API_BASE: `${name}-native`, PRIVATE_TOKEN: 'PRIVATE_NATIVE_SENTINEL' },
        variants: { web: 'web' },
      },
    ])),
  })}`)
  write(cwd, 'vite.config.mjs', `
    import { appendFileSync } from 'node:fs'
    appendFileSync('host-loads', 'loaded;')
    export default { build: { lib: { entry: 'entry.ts', formats: ['es'], fileName: () => 'native.mjs' } } }
  `)
  write(cwd, 'entry.ts', `
    export const value: string = import.meta.env.VITE_API_BASE
    export const privateValue = import.meta.env.PRIVATE_TOKEN
    export const matrixValue = import.meta.env.MATRIX_PRODUCT_KEY
  `)
  write(cwd, 'tsconfig.json', {
    compilerOptions: {
      ...compatibility.typecheck.compilerOptions,
      types: ['vite/client'],
    },
    include: ['entry.ts'],
  })
  write(cwd, 'build.mjs', `
    import assert from 'node:assert/strict'
    import { existsSync, readFileSync } from 'node:fs'
    import { build } from 'vite'
    assert.equal(process.env.__MATRIX_TYPE_CONTRACT, undefined)
    const before = existsSync('host-loads') ? readFileSync('host-loads', 'utf8') : ''
    assert.equal(before, process.env.NATIVE_EXPECTED_LOADS, 'Matrix automatic prepare evaluated the native host')
    await build({ logLevel: 'silent' })
    const output = await import('./dist/native.mjs')
    assert.equal(output.value, process.env.MATRIX_PRODUCT_KEY + '-native')
    assert.equal(output.privateValue, undefined)
    assert.equal(output.matrixValue, undefined)
    const code = readFileSync('dist/native.mjs', 'utf8')
    assert.doesNotMatch(code, /PRIVATE_NATIVE_SENTINEL|virtual:matrix|@xova\\/matrix/)
    assert.equal(existsSync('.matrix'), false)
  `)
  const run = (phase, args, env) => {
    const entry = args[0] === 'matrix'
      ? '@xova/matrix/bin/matrix.mjs'
      : 'typescript/bin/tsc'
    return timings.measure(consumer.name, phase, () => execa(process.execPath, [
      path.join(root, 'node_modules', entry),
      ...args.slice(1),
    ], { cwd, env, timeout: 60_000 }))
  }
  await run('native-prepare', ['matrix', 'prepare'])
  assert.equal(existsSync(path.join(cwd, 'host-loads')), false, 'Explicit prepare loaded a native host')
  assert.equal(existsSync(path.join(cwd, '.matrix')), false)
  await run('native-types', ['tsc', '--noEmit'])
  for (const name of ['alpha', 'beta']) {
    const loads = existsSync(path.join(cwd, 'host-loads'))
      ? readFileSync(path.join(cwd, 'host-loads'), 'utf8')
      : ''
    await run(`native-build-${name}`, ['matrix', 'build', name], { NATIVE_EXPECTED_LOADS: loads })
  }
}

export async function verifyConfigSelection(root, consumer, timings) {
  const host = consumer.electron ? 'electron-vite' : 'vite'
  const basename = consumer.electron ? 'electron.vite.config' : 'vite.config'
  const cwd = path.join(root, 'config-selection')
  mkdirSync(cwd)
  write(cwd, 'package.json', { private: true, type: 'module' })
  const run = (phase, args, expectation) => timings.measure(consumer.name, phase, () => execa(process.execPath, [
    path.join(root, 'node_modules/@xova/matrix/bin/matrix.mjs'),
    ...args.slice(1),
  ], { cwd, timeout: 60_000 }), expectation)
  write(cwd, 'index.html', '<script type="module" src="/entry.ts"></script>')
  write(cwd, 'entry.ts', `import { matrix } from 'virtual:matrix/runtime'; console.log(matrix.config.selected)`)
  write(cwd, 'electron-entry.ts', `import { matrix } from 'virtual:matrix/runtime/main'; console.log(matrix.config.selected)`)
  write(cwd, 'build.mjs', `
    import { build } from '${host}'
    await build({ configFile: process.env.SELECTED_CONFIG, logLevel: 'silent' })
  `)
  write(cwd, 'control.mjs', `
    import { resolveConfig } from '${host}'
    await resolveConfig({ configFile: process.argv[2], logLevel: 'silent' }, 'build', 'production')
  `)
  for (const filename of [
    ...['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].map(extension => `${basename}.${extension}`),
    'custom.config.mjs',
    basename,
  ]) {
    const explicit = filename === 'custom.config.mjs' || filename === basename
    const value = `selected-${filename}-value`
    const config = consumer.electron
      ? `{ main: { plugins: [matrix({ scope: 'main', envPrefix: 'APP_' })], build: { lib: { entry: 'electron-entry.ts' } } },
           renderer: { root: '.', plugins: [matrix({ envPrefix: 'APP_' })], build: { rollupOptions: { input: 'index.html' } } } }`
      : `{ plugins: [matrix({ envPrefix: 'APP_' })] }`
    const cjs = /\.(?:cjs|cts)$/.test(filename)
    write(cwd, filename, cjs
      ? `module.exports = async () => { const matrix = (await import('@xova/matrix/vite')).default; return ${config} }`
      : `import matrix from '@xova/matrix/vite'; export default ${config}`)
    write(cwd, 'matrix.config.mjs', `export default ${JSON.stringify({
      envSchema: {
        APP_ENABLED: { type: 'boolean', default: true },
      },
      projects: {
        web: {
          ...(explicit && { configFile: filename }),
          ...(filename === 'custom.config.mjs' && { configHost: host }),
          targets: { build: 'node build.mjs' },
        },
      },
      products: {
        app: {
          env: { APP_SELECTED: value, SELECTED_CONFIG: filename },
          variants: { web: 'web' },
        },
      },
    })}`)
    if (explicit)
      write(cwd, `${basename}.ts`, 'throw new Error("Explicit config must bypass the default candidate")')
    if (filename === basename) {
      mkdirSync(path.join(cwd, 'control'))
      writeFileSync(path.join(cwd, 'control', filename), 'export default {}')
      const native = await execa(process.execPath, ['control.mjs', `control/${filename}`], { cwd, reject: false })
      if (native.exitCode !== 0) {
        await run(`config-${filename}-native-rejection`, ['matrix', 'prepare'], { rejection: /No loader|Unknown file extension|not supported|failed to load config/i })
        unlinkSync(path.join(cwd, filename))
        unlinkSync(path.join(cwd, `${basename}.ts`))
        continue
      }
    }
    await run(`config-${filename}-prepare`, ['matrix', 'prepare'])
    const declaration = readFileSync(path.join(cwd, '.matrix/types/matrix-runtime.d.ts'), 'utf8')
    assert.match(declaration, /readonly enabled: boolean/)
    assert.match(declaration, /readonly selected: string/)
    await run(`config-${filename}-build`, ['matrix', 'build', 'app'])
    assert.equal(readFileSync(path.join(cwd, '.matrix/types/matrix-runtime.d.ts'), 'utf8'), declaration)
    const output = consumer.electron ? 'out/renderer' : 'dist'
    assert.ok(existsSync(path.join(cwd, output)), `${host} did not build ${filename}`)
    const outputCode = fixtureCode(path.join(cwd, output), /\.m?js$/)
    assert.ok(outputCode.includes(value), `${host} did not build the selected ${filename}`)
    // Leave no neighboring candidate for the next automatic-discovery case.
    unlinkSync(path.join(cwd, filename))
    if (explicit)
      unlinkSync(path.join(cwd, `${basename}.ts`))
  }
}

/** Install the tarball into a real mixed-version pnpm workspace, without root Vite. */
async function verifyPreparationLifecycle(root, consumer, timings) {
  const cwd = path.join(root, 'context-preparation')
  mkdirSync(cwd)
  write(cwd, 'package.json', { private: true, type: 'module', version: '1.0.0' })
  write(cwd, 'matrix.config.mjs', `export default ${JSON.stringify({
    projects: {
      web: {
        prepare: ['node prepare.mjs', 'node verify.mjs'],
        targets: {
          build: ['node verify.mjs', 'node build.mjs'],
        },
      },
    },
    products: {
      alpha: {
        version: '2.0.0',
        appId: 'app.alpha',
        env: { VITE_ALPHA: 'alpha' },
        variants: { web: 'web' },
      },
      beta: {
        version: '3.0.0',
        appId: 'app.beta',
        env: { VITE_BETA: 'beta' },
        variants: { web: 'web' },
      },
    },
  })}`)
  write(cwd, 'context.mjs', `export const context = () => ['MATRIX_PRODUCT_KEY', 'MATRIX_PRODUCT_VERSION', 'MATRIX_PRODUCT_APP_ID', 'MATRIX_VARIANT', 'MATRIX_TARGET', 'MATRIX_ENV_NAME', 'NODE_ENV'].map(key => process.env[key])`)
  write(cwd, 'prepare.mjs', `
    import { copyFileSync, writeFileSync } from 'node:fs';
    import { context } from './context.mjs';
    copyFileSync('host-template.mjs', 'vite.config.mjs');
    writeFileSync('generated.json', JSON.stringify(context()));
  `)
  write(cwd, 'verify.mjs', `
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    import { context } from './context.mjs';
    assert.deepEqual(JSON.parse(readFileSync('generated.json')), context());
  `)
  write(cwd, 'host-template.mjs', `
    import './verify.mjs';
    import matrix from '@xova/matrix/vite';
    export default { plugins: [matrix()], build: { lib: { entry: 'entry.mjs', formats: ['es'], fileName: () => 'entry.mjs' } } };
  `)
  write(cwd, 'entry.mjs', `import { matrix } from 'virtual:matrix/runtime'; export const product = matrix.product.key;`)
  write(cwd, 'build.mjs', `import { build } from 'vite'; await build();`)
  const run = args => timings.measure(consumer.name, 'context-preparation', () => execa(process.execPath, [
    path.join(root, 'node_modules/@xova/matrix/bin/matrix.mjs'),
    ...args,
  ], { cwd, timeout: 60_000 }))
  for (const product of ['alpha', 'beta', 'alpha']) {
    await run(['build', product, '--env', 'staging'])
    assert.equal(JSON.parse(readFileSync(path.join(cwd, 'generated.json'), 'utf8'))[0], product)
    const result = await execa(process.execPath, ['--input-type=module', '-e', 'const { product } = await import("./dist/entry.mjs"); console.log(product)'], { cwd })
    assert.equal(result.stdout.trim(), product)
  }
  const output = path.join(cwd, '.matrix/types/matrix-runtime.d.ts')
  const types = readFileSync(output, 'utf8')
  assert.match(types, /readonly alpha\?: string/)
  assert.match(types, /readonly beta\?: string/)
  unlinkSync(path.join(cwd, 'vite.config.mjs'))
  unlinkSync(path.join(cwd, 'generated.json'))
  await run(['prepare', 'alpha', '--env', 'staging'])
  assert.equal(readFileSync(output, 'utf8'), types)
}

export function writeViteWorkspace(tarball, root, compatibility) {
  mkdirSync(root)
  write(root, 'package.json', { private: true })
  write(root, 'pnpm-workspace.yaml', [
    'packages:',
    '  - "vite-*"',
    '  - "electron-*"',
    'autoInstallPeers: false',
    'resolvePeersFromWorkspaceRoot: false',
    // Compose the installed schema with Matrix's own Valibot dependency.
    'publicHoistPattern: [valibot]',
    'allowBuilds:',
    '  "@swc/core": false',
    '  electron: false',
    '  esbuild: true',
  ].join('\n'))
  const consumers = [
    ...compatibility.hosts.vite.map(version => ({ name: `vite-${version}`, version })),
    ...compatibility.electron.combinations.map(host => ({
      name: `electron-${host.electron}-electron-vite-${host.electronVite}-vite-${host.vite}`,
      version: host.vite,
      electron: host,
    })),
  ]
  for (const consumer of consumers)
    fixture(path.join(root, consumer.name), tarball, consumer, compatibility)
  return consumers
}

export async function verifyViteCompatibility(tarball, root, compatibility, concurrency, timings) {
  const consumers = writeViteWorkspace(tarball, root, compatibility)
  await timings.measure('vite-workspace', 'install', () => execa('pnpm', ['install', '--strict-peer-dependencies'], { cwd: root, timeout: 180_000 }))

  const failures = []
  await runConsumers(consumers, concurrency, async (consumer) => {
    const cwd = path.join(root, consumer.name)
    const run = (phase, args) => timings.measure(consumer.name, phase, () => execa('pnpm', ['exec', ...args], { cwd, timeout: 60_000 }))
    try {
      await run('prepare', ['matrix', 'prepare', 'app'])
      const declaration = readFileSync(path.join(cwd, '.matrix/types/matrix-runtime.d.ts'), 'utf8')
      assert.match(declaration, /readonly enabled: boolean/)
      assert.match(declaration, /readonly limit: number/)
      assert.doesNotMatch(declaration, /public-|SENTINEL/)
      if (consumer.electron) {
        for (const scope of ['main', 'preload']) {
          const scoped = readFileSync(path.join(cwd, `.matrix/types/matrix-runtime-${scope}.d.ts`), 'utf8')
          assert.ok(scoped.includes(`virtual:matrix/runtime/${scope}`))
          assert.match(scoped, new RegExp(`readonly ${scope}Only: string`))
          assert.doesNotMatch(scoped, scope === 'main'
            ? /PRELOAD_VITE_|SENTINEL/
            : /MAIN_VITE_|SENTINEL/)
        }
      }
      await run('types', ['tsc', '--noEmit'])
      if (!consumer.electron) {
        await run('build', ['matrix', 'build', 'app'])
        await verifyNativeVite(cwd, consumer, compatibility, timings)
        if (consumer.version === compatibility.hosts.vite.at(-1))
          await verifyPreparationLifecycle(cwd, consumer, timings)
      }
      if (compatibility.configSelection && (consumer.version === compatibility.hosts.vite[0] || consumer.version === compatibility.hosts.vite.at(-1) || consumer.electron))
        await verifyConfigSelection(cwd, consumer, timings)
      console.log(`Package Vite compatibility passed: ${consumer.name}`)
    }
    catch (error) {
      console.error(`Package Vite compatibility failed: ${consumer.name}\n${error.message}`)
      failures.push(new Error(`${consumer.name} failed`, { cause: error }))
    }
  })
  if (failures.length)
    throw new AggregateError(failures, `Packaged Vite compatibility failed on Node ${process.version}`)
}
