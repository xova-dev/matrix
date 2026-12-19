import type { Product } from '../shared.js'
import { defineMatrixEnv } from '@xova/matrix'
import { desktop, ports } from '../shared.js'

export const beta = {
  name: 'Matrix Beta',
  appId: 'dev.matrix.beta',
  env: {
    WEB_NAME: 'beta',
    WEB_PORT: ports.beta,
    WEB_DIST_DIR: '../web-beta/dist',
    VITE_PRODUCT_LABEL: 'Beta',
    VITE_API_BASE: 'https://beta-dev.example.test',
    VITE_RETRY_COUNT: 3,
    MAIN_VITE_RENDERER_URL: `http://127.0.0.1:${ports.beta}`,
    MAIN_VITE_PAGE: 'beta',
    MAIN_VITE_SCOPE_VALUE: 'beta-main',
    MAIN_VITE_MAIN_ONLY: 'main-only-beta',
    PRELOAD_VITE_SCOPE_VALUE: 202,
    PRELOAD_VITE_PRELOAD_ONLY: 'preload-only-beta',
  },
  $env: defineMatrixEnv({
    staging: { VITE_API_BASE: 'https://beta-staging.example.test' },
    production: { VITE_API_BASE: 'https://beta.example.test' },
  }),
  variants: { web: 'web-beta', desktop },
} satisfies Product
