import type { ProductConfig } from '../../src/types.js'
import { defineMatrixConfig, defineMatrixEnv } from '../../src/config/index.js'

const projects = {
  web: {
    targets: { build: 'vite build' },
  },
}
const variants = { web: 'web' } as const
const choices = ['a', 'b'] as const
const root = {
  envSchema: {
    VITE_ENABLED: { type: 'boolean' },
  },
} as const
const split = {
  variants,
  envSchema: {
    VITE_MODE: {
      type: 'enum',
      values: ['remote', 'bundled'],
      default: 'remote',
    },
    VITE_LIMIT: { type: 'number', default: 1 },
  },
  env: { VITE_MODE: 'remote', VITE_LIMIT: '2', VITE_ENABLED: 'true' },
  $env: {
    qa: {
      env: { VITE_MODE: 'bundled', VITE_ENABLED: false },
    },
  },
} satisfies ProductConfig<typeof projects>

defineMatrixConfig({
  projects,
  products: { split },
})
defineMatrixConfig({
  projects,
  ...root,
  products: {
    split,
    other: {
      variants,
      envSchema: {
        VITE_MODE: { type: 'number' },
      },
      env: { VITE_MODE: 2, VITE_ENABLED: 'false', UNDECLARED: true },
      $env: defineMatrixEnv({
        qa: { VITE_MODE: '3' },
      }),
    },
  },
})

const wrongEnum = {
  ...split,
  env: { VITE_MODE: 'unknown' },
} satisfies ProductConfig<typeof projects>
defineMatrixConfig({
  projects,
  // @ts-expect-error Product-only enum values are checked after assembly.
  products: { wrongEnum },
})
const wrongOverride = {
  ...split,
  $env: {
    qa: {
      env: { VITE_MODE: 'unknown' },
    },
  },
} satisfies ProductConfig<typeof projects>
defineMatrixConfig({
  projects,
  ...root,
  // @ts-expect-error An inherited schema must not erase local enum constraints.
  products: { wrongOverride },
})
const wrongRoot = {
  ...split,
  $env: defineMatrixEnv({
    qa: { VITE_ENABLED: 'yes' },
  }),
} satisfies ProductConfig<typeof projects>
defineMatrixConfig({
  projects,
  ...root,
  // @ts-expect-error Product overrides still honor inherited fields.
  products: { wrongRoot },
})
const duplicate = {
  ...split,
  ...root,
} satisfies ProductConfig<typeof projects>
defineMatrixConfig({
  projects,
  ...root,
  // @ts-expect-error Identical inherited declarations are not additive.
  products: { duplicate },
})

defineMatrixConfig({
  projects,
  products: {
    app: {
      variants,
      envSchema: {
        COUNT: { type: 'number' },
      },
      // @ts-expect-error Inline product-only schemas constrain base values.
      env: { COUNT: false },
    },
  },
})
defineMatrixConfig({
  projects,
  products: {
    app: {
      ...split,
      // @ts-expect-error Compact overrides must respect the product enum.
      $env: defineMatrixEnv({
        qa: { VITE_MODE: 'invalid' },
      }),
    },
  },
})
defineMatrixConfig({
  projects,
  products: {
    app: {
      variants,
      envSchema: {
        // @ts-expect-error Defaults do not expand the declared enum choices.
        MODE: { type: 'enum', values: choices, default: 'c' },
      },
    },
  },
})
defineMatrixConfig({
  projects,
  ...root,
  products: {
    app: {
      variants,
      envSchema: {
        // @ts-expect-error A different field type cannot replace a root declaration.
        VITE_ENABLED: { type: 'string' },
      },
    },
  },
})
