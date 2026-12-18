import type { MatrixConfig, ProductConfig } from '@xova/matrix'

export const projects = {
  web: {
    root: './apps/web',
    typegen: false,
    targetLabels: { preview: '预览构建后的网页' },
    targets: {
      dev: {
        command: 'node dev.mjs',
        readyWhen: { type: 'port', port: 5310 },
      },
      build: {
        command: 'node build.mjs',
        artifacts: { mode: 'archive' },
      },
      preview: {
        command: 'node preview.mjs',
        readyWhen: { type: 'port', port: 5311 },
      },
      test: 'node test.mjs',
    },
  },
  desktop: {
    root: './apps/desktop',
    typegen: false,
    targets: {
      dev: {
        command: 'node dev.mjs',
        readyWhen: { type: 'port', port: 5320 },
      },
      build: {
        command: ['node build.mjs', 'node test.mjs'],
        artifacts: { mode: 'move' },
      },
      test: 'node test.mjs',
    },
  },
} satisfies MatrixConfig['projects']

export type Product = ProductConfig<typeof projects>
