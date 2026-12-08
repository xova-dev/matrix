import antfu from '@antfu/eslint-config'

export default antfu(
  {
    type: 'lib',
    typescript: true,
    formatters: {
      markdown: 'prettier',
    },
    ignores: [
      'dist/**',
      'artifacts/**',
      '.matrix/**',
      'coverage/**',
      'docs/.nuxt/**',
      'docs/.output/**',
      'docs/.data/**',
      'docs/content/*/5.project/9.changelog.md',
      'examples/**/dist/**',
      'examples/**/release/**',
      'examples/**/artifacts/**',
      'examples/**/.matrix/**',
      'examples/**/.prepared/**',
      'examples/**/.matrix-acceptance-*/**',
    ],
  },
  {
    rules: {
      'no-console': 'off',
    },
  },
  {
    // MDC uses #title, #description and #links as named slots.
    files: ['docs/content/{en,zh-cn}/index.md'],
    rules: { 'markdown/no-missing-atx-heading-space': 'off', 'format/prettier': 'off' },
  },
  {
    // Keep framework versions independent from the core integration-test toolchain.
    files: ['examples/electron-web/package.json'],
    rules: { 'pnpm/json-enforce-catalog': 'off' },
  },
)
