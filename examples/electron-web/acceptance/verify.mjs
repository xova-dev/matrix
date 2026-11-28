/* eslint-disable antfu/no-top-level-await -- Executable acceptance entrypoint, not a library module. */
import assert from 'node:assert/strict'
import { access, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises'
import net from 'node:net'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { execa } from 'execa'
import path from 'pathe'
import { verifyReport } from './verify-report.mjs'

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)))
const cli = fileURLToPath(new URL('../bin/matrix.mjs', import.meta.resolve('@xova/matrix')))
const controller = new AbortController()
const interrupt = () => controller.abort()
process.on('SIGINT', interrupt)
process.on('SIGTERM', interrupt)
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
// Isolate fixture configuration, while preserving PATH, proxies, and download caches.
for (const key of Object.keys(env)) {
  if (/^(?:MATRIX_|EXAMPLE_|WEB_|VITE_|MAIN_VITE_|PRELOAD_VITE_|RENDERER_VITE_)/.test(key) || key === '__MATRIX_ENV_SCHEMA')
    delete env[key]
}

async function run(file, args, extraEnv = {}) {
  try {
    return await execa(file, args, {
      cwd: root,
      env: {
        ...env,
        ...extraEnv,
      },
      extendEnv: false,
      all: true,
      timeout: 180_000,
      killDescendants: true,
      cancelSignal: controller.signal,
    })
  }
  catch (error) {
    console.error(error.all ?? error.message)
    throw error
  }
}

async function freePort() {
  const server = net.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  await new Promise((resolve, reject) => server.close(error => error
    ? reject(error)
    : resolve()))
  return port
}

async function preparationCount() {
  try {
    return (await readFile(path.join(root, 'apps/desktop/.prepared/runs.jsonl'), 'utf8')).trim().split(String.fromCharCode(10)).length
  }
  catch (error) {
    if (error.code !== 'ENOENT')
      throw error
    return 0
  }
}

async function verifyPreparation(previous, product, target) {
  const runs = (await readFile(path.join(root, 'apps/desktop/.prepared/runs.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  const current = runs.slice(previous)
  assert.ok(current.length > 0, 'Each invocation establishes its own inputs')
  for (const name of ['alpha', 'beta']) {
    for (const mode of ['dev', 'build'])
      assert.ok(current.some(run => run.product === name && run.target === mode), `Missing ${name}/${mode} preparation`)
  }
  assert.equal(current.at(-1).product, product, 'Restore the active product after shared collection')
  assert.equal(current.at(-1).target, target, 'Restore the active host mode after shared collection')
  return runs.length
}

async function executable(directory, product) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const candidate = path.join(directory, entry.name)
    if (process.platform === 'darwin' && entry.isDirectory() && entry.name.endsWith('.app')) {
      const binaries = await readdir(path.join(candidate, 'Contents/MacOS'))
      assert.equal(binaries.length, 1)
      return path.join(candidate, 'Contents/MacOS', binaries[0])
    }
    if (entry.isFile() && entry.name === `matrix-${product}${process.platform === 'win32'
      ? '.exe'
      : ''}`) {
      return candidate
    }
    if (entry.isDirectory()) {
      const found = await executable(candidate, product)
      if (found)
        return found
    }
  }
}

async function verifyProductionModules(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name)
    assert.ok(!entry.name.includes('dev-only'), `Development chunk must not be emitted: ${file}`)
    if (entry.isDirectory())
      await verifyProductionModules(file)
    else if (/\.[cm]?js$/.test(entry.name))
      assert.ok(!(await readFile(file, 'utf8')).includes('MATRIX_DEV_ONLY_SENTINEL'), `Development module must not be bundled: ${file}`)
  }
}

const reports = await mkdtemp(path.join(root, '.matrix-acceptance-'))
const failures = []
try {
  let prepared = await preparationCount()
  await run(process.execPath, [cli, 'prepare'])
  assert.equal(await preparationCount(), prepared += 4, 'Shared Desktop prepares both products in both host contexts')
  for (const project of ['web-alpha', 'web-beta'])
    await access(path.join(root, 'apps', project, '.matrix/types/matrix-runtime.d.ts'))
  for (const scope of ['main', 'preload'])
    await access(path.join(root, 'apps/desktop/.matrix/types', `matrix-runtime-${scope}.d.ts`))
  await assert.rejects(access(path.join(root, 'apps/desktop/.matrix/types/matrix-runtime.d.ts')), { code: 'ENOENT' })
  await run('pnpm', ['run', 'check:types'])
  for (const project of ['web-alpha', 'web-beta', 'desktop'])
    await assert.rejects(access(path.join(root, 'apps', project, 'dist')), { code: 'ENOENT' })
  console.log('Preparation verified: scoped types compile before any development server or build.')

  for (const product of ['alpha', 'beta']) {
    const runDirectory = await mkdtemp(path.join(reports, 'dev-'))
    const output = path.join(runDirectory, 'report.json')
    const alphaPort = await freePort()
    let betaPort = await freePort()
    while (betaPort === alphaPort)
      betaPort = await freePort()
    const result = await run(process.execPath, [cli, 'dev', product, '-v', 'desktop'], {
      EXAMPLE_ALPHA_PORT: String(alphaPort),
      EXAMPLE_BETA_PORT: String(betaPort),
      EXAMPLE_SMOKE_OUTPUT: output,
      EXAMPLE_RUN_DIR: runDirectory,
    })
    await verifyReport(output, result, product, 'development', false)
    await run('pnpm', ['run', 'check:types'])
    const webPid = Number(await readFile(path.join(runDirectory, `web-${product}.started`), 'utf8'))
    assert.ok(Number.isSafeInteger(webPid) && webPid > 0, 'Web start marker must contain a positive integer PID')
    assert.throws(() => process.kill(webPid, 0), { code: 'ESRCH' }, 'Web process must stop when the Desktop self-check finishes')
    await assert.rejects(access(path.join(runDirectory, `web-${product === 'alpha'
      ? 'beta'
      : 'alpha'}.started`)), { code: 'ENOENT' })
    prepared = await verifyPreparation(prepared, product, 'dev')
    console.log(`Development verified: ${product} loads only its Web project and releases its processes.`)
  }

  // Same checkout, shared desktop staging directory, alternating products/environments.
  for (const [product, environment] of [
    ['alpha', 'staging'],
    ['beta', 'production'],
    ['alpha', 'production'],
  ]) {
    const destination = path.join(root, 'artifacts', product, environment)
    const before = await readdir(destination).catch(error => error.code === 'ENOENT'
      ? []
      : Promise.reject(error))
    await run(process.execPath, [
      cli,
      'build',
      product,
      '-v',
      'desktop',
      '-e',
      environment,
    ])
    await verifyProductionModules(path.join(root, 'apps/desktop/dist/app'))
    await run('pnpm', ['run', 'check:types'])
    const created = (await readdir(destination)).filter(name => !before.includes(name))
    assert.equal(created.length, 1, 'Exactly one new Desktop artifact must be delivered')
    const binary = await executable(path.join(destination, created[0]), product)
    assert.ok(binary, 'Unpacked application executable is missing')
    const output = path.join(reports, `${product}-${environment}.json`)
    // Deliberately pass conflicting host values: packaged resources must remain authoritative.
    const result = await run(binary, ['--no-sandbox'], {
      EXAMPLE_SMOKE_OUTPUT: output,
      MATRIX_PRODUCT_KEY: 'wrong-product',
      VITE_API_BASE: 'wrong-api',
      MAIN_VITE_SCOPE_VALUE: 'wrong-main',
      PRELOAD_VITE_SCOPE_VALUE: '999',
    })
    await verifyReport(output, result, product, environment, true)
    prepared = await verifyPreparation(prepared, product, 'build')
    console.log(`Packaged application verified: ${product} / ${environment}.`)
  }
}
catch (error) {
  failures.push(error)
}
finally {
  process.removeListener('SIGINT', interrupt)
  process.removeListener('SIGTERM', interrupt)
  try {
    await rm(reports, { recursive: true, force: true })
  }
  catch (error) {
    failures.push(error)
  }
}
if (failures.length === 1)
  throw failures[0]
if (failures.length > 1)
  throw new AggregateError(failures, 'Electron/Web acceptance and cleanup both failed')
