import type { Product } from '../shared.js'
import { defineMatrixEnv } from '@xova/matrix'
import { desktop, ports } from '../shared.js'

export const alpha = {
  name: 'Matrix Alpha',
  appId: 'dev.matrix.alpha',
  env: {
    WEB_NAME: 'alpha',
    WEB_PORT: ports.alpha,
    WEB_DIST_DIR: '../web-alpha/dist',
    VITE_PRODUCT_LABEL: 'Alpha',
    VITE_API_BASE: 'https://alpha-dev.example.test',
    VITE_RETRY_COUNT: 2,
    MAIN_VITE_RENDERER_URL: `http://127.0.0.1:${ports.alpha}`,
    MAIN_VITE_PAGE: 'alpha',
    MAIN_VITE_SCOPE_VALUE: 'alpha-main',
    MAIN_VITE_MAIN_ONLY: 'main-only-alpha',
    PRELOAD_VITE_SCOPE_VALUE: 101,
    PRELOAD_VITE_PRELOAD_ONLY: 'preload-only-alpha',
  },
  $env: defineMatrixEnv({
    staging: { VITE_API_BASE: 'https://alpha-staging.example.test' },
    production: { VITE_API_BASE: 'https://alpha.example.test' },
  }),
  variants: { web: 'web-alpha', desktop },
} satisfies Product
