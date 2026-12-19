import { hash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { execa } from 'execa'
import { afterEach, expect, it, vi } from 'vitest'
import { verifyReport } from '../../examples/electron-web/acceptance/verify-report.mjs'
import { temporaryDirectory } from '../helpers/temporary-directory.js'

afterEach(() => {
  vi.restoreAllMocks()
})

async function launch(report) {
  const directory = await temporaryDirectory('matrix electron report-')
  const output = join(directory, 'report.json')
  // A real command can exit successfully despite failing to produce a usable report.
  const result = await execa(process.execPath, [
    '--input-type=module',
    '-e',
    `
    import { writeFileSync } from 'node:fs'
    console.log('wrapper: execution succeeded')
    console.error('electron: diagnostic from stderr')
    ${report === undefined
      ? ''
      : `writeFileSync(process.argv[1], ${JSON.stringify(report)})`}
  `,
    output,
  ], {
    all: true,
    env: { MATRIX_REPORT_TEST_SECRET: 'private-env-not-output' },
  })
  return { output, result }
}

function report(product, environment, target) {
  const packaged = target !== 'dev'
  const name = product === 'alpha'
    ? 'Matrix Alpha'
    : 'Matrix Beta'
  const appId = `dev.matrix.${product}`
  const icon = readFileSync(new URL(`../../examples/electron-web/apps/desktop/icons/${product}.png`, import.meta.url))
  const suffix = environment === 'production'
    ? ''
    : environment === 'development'
      ? '-dev'
      : '-staging'
  const snapshot = scope => ({
    product: { key: product, name, appId },
    target,
    environment,
    isDevelopment: !packaged,
    config: {
      enabled: false,
      retryCount: product === 'alpha'
        ? 2
        : 3,
      apiBase: `https://${product}${suffix}.example.test`,
      ...(scope === 'main'
        ? { mainOnly: true, scopeValue: `${product}-main` }
        : {}),
      ...(scope === 'preload'
        ? {
            preloadOnly: true,
            scopeValue: product === 'alpha'
              ? 101
              : 202,
          }
        : {}),
    },
  })
  return {
    packaged,
    metadata: {
      product,
      name,
      appId,
      iconSha256: hash('sha256', icon),
    },
    main: snapshot('main'),
    preload: snapshot('preload'),
    runtime: {
      ...snapshot('renderer'),
      page: product,
    },
  }
}

it.each([
  ['alpha', 'development', 'dev'],
  ['beta', 'production', 'build'],
])('diagnoses a missing %s / %s report after exit 0', async (product, environment, target) => {
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { output, result } = await launch()
  await expect(verifyReport(output, result, product, environment, target)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(result.exitCode).toBe(0)
  expect(errorLog).toHaveBeenCalledOnce()
  const diagnostic = errorLog.mock.calls[0].join('\n')
  expect(diagnostic).toContain(`product=${product}`)
  expect(diagnostic).toContain(`environment=${environment}`)
  expect(diagnostic).toContain(`phase=${target === 'dev'
    ? 'development'
    : 'packaged'}`)
  expect(diagnostic).toContain('exitCode=0')
  expect(diagnostic).toContain(output)
  expect(diagnostic).toContain('wrapper: execution succeeded')
  expect(diagnostic).toContain('electron: diagnostic from stderr')
  expect(diagnostic).not.toContain('private-env-not-output')
})

it.each([
  ['{"packaged":', 'SyntaxError'],
  ['null', 'TypeError'],
])('diagnoses an invalid report %s without replacing its error', async (contents, name) => {
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { output, result } = await launch(contents)
  await expect(verifyReport(output, result, 'alpha', 'staging', 'dist')).rejects.toMatchObject({ name })
  expect(errorLog).toHaveBeenCalledOnce()
  expect(errorLog.mock.calls[0].join('\n')).toContain(result.all)
})

it('retains assertion failures and captured output for a parsed but incorrect report', async () => {
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
  const invalid = report('alpha', 'development', 'dev')
  invalid.preload.config.scopeValue = '101'
  const { output, result } = await launch(JSON.stringify(invalid))
  await expect(verifyReport(output, result, 'alpha', 'development', 'dev')).rejects.toMatchObject({
    name: 'AssertionError',
    actual: '101',
    expected: 101,
  })
  expect(errorLog).toHaveBeenCalledOnce()
  expect(errorLog.mock.calls[0].join('\n')).toContain(result.all)
})

it.each(['name', 'iconSha256'])('rejects a packaged Alpha application carrying Beta’s %s', async (key) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const invalid = report('alpha', 'staging', 'dist')
  invalid.metadata[key] = report('beta', 'staging', 'dist').metadata[key]
  const { output, result } = await launch(JSON.stringify(invalid))
  await expect(verifyReport(output, result, 'alpha', 'staging', 'dist')).rejects.toMatchObject({
    name: 'AssertionError',
    actual: invalid.metadata[key],
  })
})

it('identifies an empty command capture explicitly', async () => {
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { output } = await launch()
  const result = await execa(process.execPath, ['-e', ''], { all: true })
  await expect(verifyReport(output, result, 'alpha', 'development', 'dev')).rejects.toMatchObject({ code: 'ENOENT' })
  expect(errorLog.mock.calls[0].join('\n')).toContain('(no output captured)')
})

it.each([
  ['alpha', 'development', 'dev'],
  ['beta', 'development', 'dev'],
  ['alpha', 'staging', 'dist'],
  ['beta', 'production', 'build'],
  ['alpha', 'production', 'dist'],
])('keeps a valid %s / %s report quiet', async (product, environment, target) => {
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
  const infoLog = vi.spyOn(console, 'log').mockImplementation(() => {})
  const { output, result } = await launch(JSON.stringify(report(product, environment, target)))
  await expect(verifyReport(output, result, product, environment, target)).resolves.toMatchObject({ product })
  expect(errorLog).not.toHaveBeenCalled()
  expect(infoLog).not.toHaveBeenCalled()
})
