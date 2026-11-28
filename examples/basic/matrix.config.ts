import { defineMatrixConfig, defineMatrixEnv } from '@xova/matrix'

export default defineMatrixConfig({
  projects: {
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
  },
  products: {
    app: {
      name: 'Matrix App',
      slug: 'matrix-app',
      appId: 'com.example.matrix',
      version: '0.1.0',
      env: { VITE_API_BASE: 'http://localhost:3000' },
      $env: defineMatrixEnv({
        qa: { VITE_API_BASE: 'https://qa-api.example.com' },
        staging: { VITE_API_BASE: 'https://staging-api.example.com' },
        production: { VITE_API_BASE: 'https://api.example.com' },
      }),
      suffixes: {
        qa: { name: ' (QA)', slug: '-qa', appId: '.qa' },
        staging: { name: ' (Staging)', slug: '-staging', appId: '.staging' },
      },
      variants: {
        web: 'web',
        desktop: {
          project: 'desktop',
          name: 'Desktop App',
          appId: 'com.example.matrix.desktop',
          targets: {
            dev: {
              dependsOn: ['web'],
            },
            build: {
              dependsOn: ['web'],
            },
          },
        },
      },
    },
  },
})
