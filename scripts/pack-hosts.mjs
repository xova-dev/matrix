import { copyFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import path from 'pathe'
import { writeFixture as write } from './pack-fixtures.mjs'
import { runConsumers } from './pack-matrix.mjs'

export async function verifyHostCompatibility(tarball, root, compatibility, concurrency, timings) {
  const consumers = Object.entries(compatibility.hosts).filter(([host]) => host !== 'vite').flatMap(([host, versions]) => versions.map(version => ({ host, version })))
  if (!consumers.length)
    return
  mkdirSync(root)
  write(root, 'package.json', { private: true })
  write(root, 'pnpm-workspace.yaml', [
    'packages:',
    '  - "*-*"',
    'autoInstallPeers: false',
    'resolvePeersFromWorkspaceRoot: false',
    'overrides:',
    ...Object.entries(compatibility.hostWorkspaceOverrides).map(([name, version]) => `  ${JSON.stringify(name)}: ${JSON.stringify(version)}`),
    'allowBuilds:',
    '  esbuild: true',
  ].join('\n'))
  for (const { host, version } of consumers) {
    const cwd = path.join(root, `${host}-${version}`)
    mkdirSync(cwd)
    write(cwd, 'package.json', {
      name: `${host}-${version}`,
      private: true,
      type: 'module',
      dependencies: {
        '@xova/matrix': `file:${tarball}`,
        ...compatibility.typecheck.dependencies,
        [host]: version,
      },
    })
    write(cwd, 'matrix.config.mjs', `export default ${JSON.stringify({
      envSchema: {
        APP_ENABLED: { type: 'boolean', default: false },
        APP_LIMIT: { type: 'number', default: 3 },
      },
      projects: {
        app: {
          targets: { build: `node verify.mjs ${host}` },
        },
      },
      products: {
        app: {
          env: {
            APP_LABEL: 'fixture',
            MAIN_CHANNEL: 'desktop',
            PRELOAD_BRIDGE: 'ipc',
            PRIVATE_SECRET: 'PRIVATE_SENTINEL',
          },
          variants: { app: 'app' },
        },
      },
    })}`)
    write(cwd, 'entry.js', [
      'import { matrix } from "virtual:matrix/runtime"',
      'if (matrix.isDevelopment) void import("./dev-only.js")',
      'export const value = [matrix.config.enabled, matrix.config.limit, matrix.config.label,',
      '  Object.isFrozen(matrix), Object.isFrozen(matrix.product), Object.isFrozen(matrix.config)]',
      ...host === 'rollup'
        ? [
            'import { matrix as main } from "virtual:matrix/runtime/main"',
            'import { matrix as preload } from "virtual:matrix/runtime/preload"',
            'export const scopes = [main.config.channel, preload.config.bridge, main.config, preload.config]',
          ]
        : [],
    ].join('\n'))
    write(cwd, 'dev-only.js', 'console.log("DEV_ONLY_SENTINEL")')
    write(cwd, 'check.ts', [
      `import matrix from "@xova/matrix/${host}"`,
      `import type { ${host === 'webpack'
        ? 'Configuration'
        : host === 'rollup'
          ? 'RollupOptions'
          : 'BuildOptions'} as Options } from "${host}"`,
      'const config: Options = { plugins: [matrix({ envPrefix: "APP_" })] }',
    ].join('\n'))
    write(cwd, 'tsconfig.json', {
      compilerOptions: compatibility.typecheck.compilerOptions,
      include: ['check.ts'],
    })
    copyFileSync(fileURLToPath(new URL('./pack-host-fixture.mjs', import.meta.url)), path.join(cwd, 'verify.mjs'))
  }
  await timings.measure('host-workspace', 'install', () => execa('pnpm', ['install', '--strict-peer-dependencies'], { cwd: root, timeout: 180_000 }))
  const failures = []
  await runConsumers(consumers, concurrency, async ({ host, version }) => {
    const cwd = path.join(root, `${host}-${version}`)
    for (const [phase, args] of [
      [
        'types',
        ['tsc', '--noEmit'],
      ],
      [
        'build',
        ['matrix', 'build', 'app'],
      ],
    ]) {
      try {
        await timings.measure(`${host}@${version}`, phase, () => execa('pnpm', ['exec', ...args], { cwd, timeout: 60_000 }))
        console.log(`Package host passed: ${host}@${version} ${phase}`)
      }
      catch (error) {
        console.error(`Package host failed: ${host}@${version} ${phase}\n${error.message}`)
        failures.push(new Error(`${host}@${version} ${phase} failed`, { cause: error }))
      }
    }
  })
  if (failures.length)
    throw new AggregateError(failures, 'Packaged host compatibility failed')
}
