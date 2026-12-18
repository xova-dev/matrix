import { defineMatrixConfig } from '@xova/matrix'
import { alpha } from './products/alpha.js'
import { beta } from './products/beta.js'
import { envSchema, projects } from './shared.js'

export default defineMatrixConfig({
  envSchema,
  projects,
  products: { alpha, beta },
})
