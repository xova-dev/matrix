import assert from 'node:assert/strict'
import { hash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'pathe'

// Inspect each staging directory before the next product can overwrite it.
export async function verifyProductionModules(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name)
    assert.ok(!entry.name.includes('dev-only'), `Development chunk must not be emitted: ${file}`)
    if (entry.isDirectory())
      await verifyProductionModules(file)
    else if (/\.[cm]?js$/.test(entry.name))
      assert.ok(!(await readFile(file, 'utf8')).includes('MATRIX_DEV_ONLY_SENTINEL'), `Development module must not be bundled: ${file}`)
  }
}

function assertReport(report, product, environment, target) {
  const packaged = target !== 'dev'
  assert.equal(report.packaged, packaged)
  assert.equal(report.metadata.product, product)
  assert.equal(report.metadata.name, product === 'alpha'
    ? 'Matrix Alpha'
    : 'Matrix Beta')
  assert.equal(report.metadata.appId, `dev.matrix.${product}`)
  assert.equal(report.runtime.page, product)
  assert.equal(report.runtime.product.key, product)
  assert.equal(report.runtime.environment, environment)
  const suffix = environment === 'production'
    ? ''
    : environment === 'development'
      ? '-dev'
      : '-staging'
  assert.equal(report.runtime.config.apiBase, `https://${product}${suffix}.example.test`)
  for (const [scope, snapshot] of [
    ['main', report.main],
    ['preload', report.preload],
    ['renderer', report.runtime],
  ]) {
    assert.ok(snapshot, `${scope} must execute in the real Electron application`)
    assert.equal(snapshot.product.key, product)
    assert.equal(snapshot.product.name, report.metadata.name)
    assert.equal(snapshot.product.appId, report.metadata.appId)
    assert.equal(snapshot.target, target)
    assert.equal(snapshot.environment, environment)
    assert.equal(snapshot.isDevelopment, !packaged)
    assert.equal(snapshot.config.enabled, false)
    assert.equal(snapshot.config.retryCount, product === 'alpha'
      ? 2
      : 3)
    assert.equal(snapshot.config.apiBase, report.runtime.config.apiBase)
    assert.equal(Object.hasOwn(snapshot.config, 'mainOnly'), scope === 'main')
    assert.equal(Object.hasOwn(snapshot.config, 'preloadOnly'), scope === 'preload')
    if (scope !== 'renderer') {
      const scopeValue = scope === 'main'
        ? `${product}-main`
        : product === 'alpha'
          ? 101
          : 202
      assert.equal(snapshot.config.scopeValue, scopeValue)
    }
    else {
      assert.equal(Object.hasOwn(snapshot.config, 'scopeValue'), false)
    }
  }
}

export async function verifyReport(output, result, product, environment, target) {
  try {
    const report = JSON.parse(await readFile(output, 'utf8'))
    assertReport(report, product, environment, target)
    const icon = await readFile(new URL(`../apps/desktop/icons/${product}.png`, import.meta.url))
    assert.equal(report.metadata.iconSha256, hash('sha256', icon))
    return report.metadata
  }
  catch (error) {
    console.error([
      `Electron acceptance report failed: product=${product}, environment=${environment}, phase=${target === 'dev'
        ? 'development'
        : 'packaged'}, exitCode=${result.exitCode}`,
      `Report: ${output}`,
      'Captured output:',
      result.all || '(no output captured)',
    ].join('\n'))
    throw error
  }
}
