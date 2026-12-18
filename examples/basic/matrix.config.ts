import { defineMatrixConfig } from '@xova/matrix'
import { app } from './app.js'
import { projects } from './shared.js'

export default defineMatrixConfig({
  projects,
  products: { app },
})
