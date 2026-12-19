import type { Product } from './shared.js'
import { defineMatrixEnv } from '@xova/matrix'

export const app = {
  name: 'Matrix App',
  slug: 'matrix-app',
  appId: 'com.example.matrix',
  version: '0.1.0',
  envSchema: {
    VITE_API_BASE: { type: 'string' },
  },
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
} satisfies Product
