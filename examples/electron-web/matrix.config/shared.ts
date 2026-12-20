import type { MatrixConfig, ProductConfig, VariantConfig } from '@xova/matrix'
import process from 'node:process'

export const ports = {
  alpha: Number(process.env.EXAMPLE_ALPHA_PORT ?? 5410),
  beta: Number(process.env.EXAMPLE_BETA_PORT ?? 5420),
}

export const envSchema = {
  VITE_ENABLED: { type: 'boolean', default: false },
  VITE_RETRY_COUNT: { type: 'number' },
  MAIN_VITE_SCOPE_VALUE: { type: 'string' },
  PRELOAD_VITE_SCOPE_VALUE: { type: 'number' },
} satisfies MatrixConfig['envSchema']

// Keep Web assets in place until Desktop has packaged them.
const webBuild = 'node ../../scripts/web.mjs build'
const desktopBuild = {
  command: 'node build.mjs',
  outputDir: 'release',
  artifacts: { mode: 'move' },
} as const

export const projects = {
  'web-alpha': {
    root: './apps/web-alpha',
    targets: {
      dev: {
        command: 'node ../../scripts/web.mjs dev',
        readyWhen: { type: 'port', port: ports.alpha },
      },
      build: webBuild,
      dist: webBuild,
    },
  },
  'web-beta': {
    root: './apps/web-beta',
    targets: {
      dev: {
        command: 'node ../../scripts/web.mjs dev',
        readyWhen: { type: 'port', port: ports.beta },
      },
      build: webBuild,
      dist: webBuild,
    },
  },
  'desktop': {
    root: './apps/desktop',
    prepare: 'node prepare.mjs',
    targets: {
      dev: 'node dev.mjs',
      build: desktopBuild,
      dist: { ...desktopBuild, typegen: true },
    },
  },
} satisfies MatrixConfig['projects']

export type Product = ProductConfig<typeof projects>

export const desktop = {
  project: 'desktop',
  targets: {
    dev: {
      dependsOn: ['web'],
    },
    build: {
      dependsOn: ['web'],
    },
    dist: {
      dependsOn: ['web'],
    },
  },
} satisfies VariantConfig<keyof typeof projects>
