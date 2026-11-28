import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { execaSync } from 'execa'
import path from 'pathe'

export async function withTimeout(promise, milliseconds, message) {
  let timeout
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error(message)), milliseconds)
      }),
    ])
  }
  finally {
    clearTimeout(timeout)
  }
}

export function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  }
  catch (error) {
    if (error.code !== 'ESRCH')
      throw error
    return false
  }
}

export function killProcessGroup(pid, signal = 'SIGKILL') {
  try {
    process.kill(-pid, signal)
  }
  catch (error) {
    if (error.code !== 'ESRCH')
      throw error
  }
}

export async function verifyShutdown(cli, cwd) {
  mkdirSync(cwd)
  const names = ['first', 'second']
  for (const name of names)
    mkdirSync(path.join(cwd, name))
  writeFileSync(path.join(cwd, 'matrix.config.json'), JSON.stringify({
    projects: Object.fromEntries(names.map(name => [
      name,
      {
        root: name,
        targets: {
          dev: { command: 'node ../service.mjs', outputDir: '.' },
        },
      },
    ])),
    products: {
      app: {
        variants: { first: 'first', second: 'second' },
      },
    },
  }))
  writeFileSync(path.join(cwd, 'service.mjs'), [
    'import { renameSync, writeFileSync } from "node:fs";',
    'const name = process.env.MATRIX_VARIANT;',
    'const marker = name + (process.platform === "win32" ? "-" + process.env.MATRIX_TEST_ROUND : "") + ".pid";',
    'process.once("SIGTERM", () => setTimeout(() => {',
    '  writeFileSync(name + ".closed", "cleaned");',
    '  process.exit(0);',
    '}, 50));',
    'if (process.platform === "win32" && name === "first") {',
    '  const log = () => process.stdout.write(process.env.MATRIX_TEST_LOG_MARKER + "\\n");',
    '  process.on("SIGINT", log);',
    '  setInterval(log, 10);',
    '  log();',
    '}',
    'setInterval(() => {}, 1000);',
    'writeFileSync(marker + ".tmp", String(process.pid));',
    'renameSync(marker + ".tmp", marker);',
  ].join(String.fromCharCode(10)))

  if (process.platform === 'win32') {
    const result = execaSync('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      fileURLToPath(new URL('./pack-windows-interrupt.ps1', import.meta.url)),
      process.execPath,
      cli,
      cwd,
    ], { stdio: 'inherit', reject: false, timeout: 180_000 })
    if (result.failed) {
      const diagnostic = path.join(cwd, 'interrupt-error.txt')
      throw new Error(existsSync(diagnostic)
        ? readFileSync(diagnostic, 'utf8')
        : result.shortMessage, { cause: result })
    }
    return true
  }

  let stopped = false
  let interruption
  let interrupt
  const interrupted = new Promise((resolve) => {
    interrupt = (signal) => {
      if (interruption)
        return
      interruption = signal
      stopped = true
      resolve()
    }
  })
  const onSigint = () => interrupt('SIGINT')
  const onSigterm = () => interrupt('SIGTERM')
  process.on('SIGINT', onSigint)
  process.on('SIGTERM', onSigterm)
  try {
    // Own a POSIX process group so failure cleanup includes orphaned descendants.
    const command = spawn(process.execPath, [cli, 'dev', 'app'], {
      cwd,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    for (const stream of [command.stdout, command.stderr]) {
      stream.on('data', (chunk) => {
        output = (output + chunk).slice(-16_384)
      })
    }
    const exited = once(command, 'exit')
    const closed = once(command, 'close')
    void closed.catch(() => undefined)
    let finished = false
    const markFinished = () => {
      finished = true
    }
    void exited.then(markFinished, markFinished)
    const verify = async () => {
      while (!names.every(name => existsSync(path.join(cwd, name, `${name}.pid`)))) {
        if (finished || stopped)
          throw new Error('Packaged CLI stopped before both fixture processes were ready')
        await delay(20)
      }
      if (finished || stopped)
        throw new Error('Packaged CLI stopped before shutdown could be tested')
      const pids = names.map(name => Number(readFileSync(path.join(cwd, name, `${name}.pid`), 'utf8')))
      // Signal only Matrix: its own executor must stop the fixture processes.
      process.kill(command.pid, 'SIGINT')
      const [code, signal] = await exited
      if (code !== 130 || signal)
        throw new Error('Packaged CLI did not exit with code 130 after SIGINT')
      if (!names.every(name => existsSync(path.join(cwd, name, `${name}.closed`))) || pids.some(isAlive) || isAlive(-command.pid))
        throw new Error('Packaged CLI exited without fully cleaning up its children')
    }
    const failures = []
    try {
      await withTimeout(Promise.race([
        verify(),
        interrupted,
      ]), 10_000, 'Packaged CLI shutdown timed out')
    }
    catch (error) {
      if (!interruption) {
        if (output)
          console.error(output.trimEnd())
        failures.push(error)
      }
    }
    finally {
      stopped = true
      try {
        if (command.pid)
          killProcessGroup(command.pid)
      }
      catch (error) {
        failures.push(error)
      }
      try {
        await withTimeout(closed, 2000, 'Smoke process group did not close after cleanup')
      }
      catch (error) {
        failures.push(error)
      }
    }
    if (failures.length === 1)
      throw failures[0]
    if (failures.length > 1)
      throw new AggregateError(failures, 'Packaged CLI verification and cleanup failed', { cause: failures[0] })
  }
  finally {
    process.removeListener('SIGINT', onSigint)
    process.removeListener('SIGTERM', onSigterm)
  }
  if (interruption) {
    process.exitCode = interruption === 'SIGINT'
      ? 130
      : 143
    return null
  }
  return true
}

export async function verifyCli(consumerRoot) {
  writeFileSync(path.join(consumerRoot, '.env.development'), 'MATRIX_PACK_ROOT=dev-root\n')
  writeFileSync(path.join(consumerRoot, '.env.staging'), 'MATRIX_PACK_ROOT=stage-root\n')
  writeFileSync(path.join(consumerRoot, 'settings.cjs'), 'module.exports = process.env.MATRIX_PACK_ROOT')
  writeFileSync(path.join(consumerRoot, 'settings.mjs'), 'import root from \'./settings.cjs\'; export { root };')
  writeFileSync(path.join(consumerRoot, 'matrix.config.mjs'), `
    import { root } from './settings.mjs';
    setInterval(() => {}, 1000);
    export default {
      envSchema: {
        VITE_ENABLED: { type: 'boolean', default: true },
        VITE_LIMIT: { type: 'number', default: 3 },
        VITE_MODE: { type: 'enum', values: ['remote', 'bundled'], default: 'remote' },
        MAIN_VITE_REQUIRED: { type: 'string' },
      },
      projects: { web: { root, prepare: ['node prepare.mjs'], targets: { build: 'node build.mjs' } } },
      products: { app: { env: { VITE_ENABLED: 'false' }, variants: { web: 'web' } } },
    };
  `)

  execFileSync(process.execPath, [
    '--input-type=module',
    '-e',
    `
      const main = await import('@xova/matrix')
      const { createRequire } = await import('node:module')
      const { default: assert } = await import('node:assert/strict')
      const { readFileSync, statSync } = await import('node:fs')
      const { resolve } = await import('node:path')
      const packageRoot = resolve('node_modules/@xova/matrix')
      const manifest = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'))
      for (const [entry, conditions] of Object.entries(manifest.exports)) {
        const specifier = '@xova/matrix' + (entry === '.' ? '' : entry.slice(1))
        assert.ok(import.meta.resolve(specifier), 'Unresolvable package export: ' + entry)
        for (const file of Object.values(conditions))
          assert.ok(statSync(resolve(packageRoot, file)).isFile(), 'Missing export target: ' + file)
      }
      await import('@xova/matrix/runtime')
      for (const host of ['vite', 'rollup', 'webpack', 'esbuild', 'nuxt'])
        assert.throws(() => createRequire(import.meta.url).resolve(host), { code: 'MODULE_NOT_FOUND' })
      const config = await import('@xova/matrix/config')
      const plan = await import('@xova/matrix/plan')
      for (const [name, value] of Object.entries({
        'defineMatrixConfig': main.defineMatrixConfig,
        'defineMatrixEnv': main.defineMatrixEnv,
        'createExecutionPlan': main.createExecutionPlan,
        'createPreparationPlan': main.createPreparationPlan,
        'config.defineMatrixConfig': config.defineMatrixConfig,
        'plan.createExecutionPlan': plan.createExecutionPlan,
      })) {
        if (typeof value !== 'function')
          throw new Error(name + ' is not exported as a function')
      }
      delete process.env.MATRIX_PACK_ROOT
      const development = await config.loadMatrixConfig({ envName: 'development' })
      const staging = await config.loadMatrixConfig({ envName: 'staging' })
      if (development.projects.web.root !== 'dev-root' || staging.projects.web.root !== 'stage-root')
        throw new Error('Packaged config worker reused a dependency from another environment')
      const execution = plan.createExecutionPlan({ ...staging, productNames: ['app'], target: 'build' })
      if (execution.tasks[0].env.MATRIX_PACK_ROOT !== 'stage-root' || process.env.MATRIX_PACK_ROOT !== undefined)
        throw new Error('Packaged config worker leaked its environment')
    `,
  ], {
    cwd: consumerRoot,
    encoding: 'utf8',
    timeout: 10_000,
  })

  execFileSync(process.execPath, [
    'node_modules/@xova/matrix/bin/matrix.mjs',
    '--help',
  ], {
    cwd: consumerRoot,
    encoding: 'utf8',
    timeout: 10_000,
  })

  // Native addons from the consumer must unload before its directory is removed.
  execFileSync(process.execPath, [
    fileURLToPath(new URL('./pack-webpack.mjs', import.meta.url)),
    consumerRoot,
  ], {
    encoding: 'utf8',
    timeout: 30_000,
  })

  for (const root of ['dev-root', 'stage-root']) {
    const projectRoot = path.join(consumerRoot, root)
    mkdirSync(projectRoot)
    writeFileSync(path.join(projectRoot, 'prepare.mjs'), 'import { appendFileSync } from "node:fs"; appendFileSync("prepared", "done;");')
    writeFileSync(path.join(projectRoot, 'build.mjs'), [
      'import { readFileSync, writeFileSync } from "node:fs";',
      'import matrix from "@xova/matrix/vite";',
      'if (readFileSync("prepared", "utf8") !== "done;") throw new Error("Preparation did not run once");',
      'if (process.env.VITE_ENABLED !== "false" || process.env.VITE_LIMIT !== "3") throw new Error("Raw env types changed");',
      'const plugin = matrix({ types: false });',
      'const code = await plugin.load("\\0virtual:matrix/runtime");',
      'const { matrix: runtime } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));',
      'if (runtime.config.enabled !== false || runtime.config.limit !== 3 || runtime.config.mode !== "remote") throw new Error("Typed runtime mismatch");',
      'if ("required" in runtime.config) throw new Error("Main-only field exposed to Web");',
      'if (!Object.isFrozen(runtime) || !Object.isFrozen(runtime.product) || !Object.isFrozen(runtime.config)) throw new Error("Runtime snapshot is mutable");',
      'writeFileSync("built", "done");',
    ].join('\n'))
  }
  const cli = 'node_modules/@xova/matrix/bin/matrix.mjs'
  const planned = JSON.parse(execFileSync(process.execPath, [
    cli,
    'plan',
    'app',
    '-t',
    'build',
    '-e',
    'staging',
  ], { cwd: consumerRoot, encoding: 'utf8', timeout: 10_000 }))
  if (planned.preparations?.[0]?.beforeTask !== 'app:web:build' || existsSync(path.join(consumerRoot, 'stage-root/prepared')))
    throw new Error('Packaged CLI did not plan preparation without executing it')
  if ('envSchema' in planned || planned.tasks[0].env.VITE_ENABLED !== 'false' || planned.tasks[0].env.VITE_LIMIT !== '3')
    throw new Error('Packaged plan lost defaults or exposed internal schema metadata')
  for (const args of [
    ['build', 'app', '-e', 'staging'],
    ['prepare', 'app', '-e', 'development'],
  ]) {
    execFileSync(process.execPath, [cli, ...args], { cwd: consumerRoot, encoding: 'utf8', timeout: 10_000 })
  }
  if (readFileSync(path.join(consumerRoot, 'stage-root/built'), 'utf8') !== 'done'
    || readFileSync(path.join(consumerRoot, 'dev-root/prepared'), 'utf8') !== 'done;done;'
    || !existsSync(path.join(consumerRoot, 'dev-root/.matrix/types/matrix-runtime.d.ts'))) {
    throw new Error('Packaged CLI did not complete automatic and explicit preparation')
  }
  const doctorRoot = path.join(consumerRoot, 'doctor')
  mkdirSync(doctorRoot)
  const doctorConfigPath = path.join(doctorRoot, 'matrix.config.mjs')
  const command = 'node -e "require(\'node:fs\').writeFileSync(\'executed\', \'bad\')"'
  const doctorConfig = {
    projects: {
      app: {
        prepare: command,
        targets: { dev: command },
      },
    },
    products: {
      app: {
        variants: {
          service: 'app',
          consumer: {
            project: 'app',
            targets: {
              dev: {
                dependsOn: [
                  'service',
                  { variant: 'service', condition: 'completed' },
                ],
              },
            },
          },
        },
      },
    },
  }
  writeFileSync(doctorConfigPath, `export default ${JSON.stringify(doctorConfig)}`)
  const doctor = () => execaSync(process.execPath, [
    path.join(consumerRoot, cli),
    'doctor',
  ], {
    cwd: doctorRoot,
    encoding: 'utf8',
    timeout: 10_000,
    reject: false,
    env: { MATRIX_PRODUCT_VERSION: undefined },
  })
  const warningResult = doctor()
  const warningOutput = warningResult.stdout + warningResult.stderr
  if (warningResult.exitCode !== 0 || !warningOutput.includes('no readiness probe') || !warningOutput.includes('continuous task'))
    throw new Error('Packaged doctor did not report warnings with a successful exit')
  writeFileSync(doctorConfigPath, `export default ${JSON.stringify({
    projects: {
      missing: { root: 'missing', targets: {} },
      app: {
        prepare: command,
        targets: {
          build: { command, outputDir: '.', artifacts: {} },
        },
      },
    },
    products: {
      app: {
        variants: { desktop: 'app' },
      },
    },
  })}`)
  const errorResult = doctor()
  const errorOutput = errorResult.stdout + errorResult.stderr
  if (errorResult.exitCode !== 1 || !errorOutput.includes('projects.missing.root') || !errorOutput.includes('projects.app.targets.build.outputDir') || !errorOutput.includes('package version'))
    throw new Error('Packaged doctor did not aggregate static errors with a nonzero exit')
  if (readdirSync(doctorRoot).join(',') !== 'matrix.config.mjs')
    throw new Error('Packaged doctor executed commands or wrote workspace files')

  writeFileSync(doctorConfigPath, `export default ${JSON.stringify({
    projects: {
      app: {
        configFile: 'missing/vite.config.ts',
        prepare: command,
        targets: { build: command },
      },
    },
    products: {
      app: {
        variants: { web: 'app' },
      },
    },
  })}`)
  const missingHostResult = doctor()
  const missingHostOutput = missingHostResult.stdout + missingHostResult.stderr
  if (missingHostResult.exitCode !== 1 || !missingHostOutput.includes('projects.app.configFile') || missingHostOutput.includes('Configuration is valid'))
    throw new Error('Packaged doctor accepted a missing host config')
  writeFileSync(doctorConfigPath, `export default ${JSON.stringify(doctorConfig)}`)
  writeFileSync(path.join(doctorRoot, 'vite.config.mjs'), 'import "vite"; throw new Error("Doctor must not load host configs")')
  const staticHostResult = doctor()
  if (staticHostResult.exitCode !== 0 || !(staticHostResult.stdout + staticHostResult.stderr).includes('Configuration is valid'))
    throw new Error('Packaged doctor loaded a host config or required an optional host dependency')
  if (readdirSync(doctorRoot).sort().join(',') !== 'matrix.config.mjs,vite.config.mjs')
    throw new Error('Packaged doctor executed host configuration or wrote workspace files')

  return verifyShutdown(path.join(consumerRoot, cli), path.join(consumerRoot, 'shutdown'))
}
