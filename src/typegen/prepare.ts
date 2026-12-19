import type { WorkerChannel } from '../execution/channel.js'
import type { EnvMap, EnvSchema } from '../types.js'
import type { GenerateMatrixTypesOptions } from './generate.js'
import { readdir, stat } from 'node:fs/promises'
import process from 'node:process'
import consola from 'consola'
import path from 'pathe'
import { MATRIX_TYPE_CONTRACT_KEY } from '../config/env-schema.js'
import { ExecutionSession } from '../execution/session.js'
import { startWorker } from '../execution/worker-process.js'
import { ensureMatrixEnvPrefix } from '../runtime/public-env.js'
import { withCleanup } from '../utils/errors.js'
import { containsPath, resolveFilesystemPath } from '../utils/path.js'
import { matrixRuntimeModuleId, matrixTypeEnvProperties, matrixTypeOutput, renderMatrixTypes } from './generate.js'

export interface TypeHost {
  name: 'vite' | 'electron-vite' | 'nuxt'
  configFile: string
  explicit?: true
}

const typeHostRules: Array<{ name: TypeHost['name'], basename: string }> = [
  { name: 'nuxt', basename: 'nuxt.config' },
  { name: 'electron-vite', basename: 'electron.vite.config' },
  { name: 'vite', basename: 'vite.config' },
]

function matchesTypeHost(filename: string, basename: string, explicit = false): boolean {
  return (explicit && filename === basename)
    || (filename.startsWith(`${basename}.`) && /^[cm]?[jt]s$/.test(filename.slice(basename.length + 1)))
}

export interface TypePreparationRequest {
  host: TypeHost
  mode: string
  command?: 'serve' | 'build'
  nodeEnv?: string
  automatic?: boolean
}

export type TypePreparationResult = { types: GenerateMatrixTypesOptions[] | null } | { error: string }
type WorkerReply = TypePreparationResult | 'cancelled' | { closeError: string }

export class TypePreparationCancelled extends Error {}

/** Inspect only project-root files unless the user explicitly selects another path. */
export async function findTypeHost(cwd: string, configFile?: string, signal?: AbortSignal, configHost?: TypeHost['name']): Promise<TypeHost | undefined> {
  signal?.throwIfAborted()
  if (configHost && configFile === undefined)
    throw new Error('project.configHost requires project.configFile')
  if (configFile !== undefined) {
    const selected = resolveFilesystemPath(cwd, configFile)
    const rule = typeHostRules.find(rule => matchesTypeHost(path.basename(selected), rule.basename, true))
    if (configHost && rule && rule.name !== configHost)
      throw new Error(`project.configHost ${configHost} does not match ${rule.name} config filename: ${selected}`)
    const name = configHost ?? rule?.name
    if (!name)
      throw new Error(`Unsupported host config filename: ${selected}. Use nuxt.config, electron.vite.config or vite.config with an optional JS/TS module extension, or set project.configHost for a custom filename.`)
    const info = await stat(selected)
    signal?.throwIfAborted()
    if (!info.isFile())
      throw new Error(`Host config is not a file: ${selected}`)
    return { name, configFile: selected, explicit: true }
  }
  const entries = await readdir(cwd, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT')
      return []
    throw error
  })
  signal?.throwIfAborted()
  for (const rule of typeHostRules) {
    const candidates: string[] = []
    for (const entry of entries) {
      signal?.throwIfAborted()
      if (matchesTypeHost(entry.name, rule.basename) && (entry.isFile() || (entry.isSymbolicLink() && (await stat(path.join(cwd, entry.name))).isFile())))
        candidates.push(entry.name)
    }
    signal?.throwIfAborted()
    if (candidates.length > 1)
      throw new Error(`Ambiguous ${rule.name} configuration in ${cwd}: ${candidates.sort().join(', ')}. Set project.configFile to select one.`)
    const file = candidates[0]
    if (file) {
      return {
        name: rule.name,
        configFile: path.join(cwd, file),
      }
    }
  }
  return undefined
}

/** A fresh process supplies the host's real cwd and isolates config module caches and environment. */
export async function resolveHostTypes(cwd: string, env: EnvMap, request: TypePreparationRequest, signal?: AbortSignal, session = new ExecutionSession()): Promise<GenerateMatrixTypesOptions[] | null> {
  signal?.throwIfAborted()
  const workerUrl = new URL(import.meta.url.endsWith('.ts')
    ? './worker.ts'
    : '../prepare-types-worker.js', import.meta.url)
  const workerEnv = Object.fromEntries(Object.entries(env).filter(([key]) => key !== MATRIX_TYPE_CONTRACT_KEY).map(([key, value]) => [
    key,
    String(value),
  ]))
  let child: WorkerChannel
  let requestSent = false
  let result: TypePreparationResult | undefined
  let failure: Error | undefined
  let requestStop!: () => void
  const requested = new Promise<void>((resolve) => {
    requestStop = resolve
  })
  const finish = (error?: Error): void => {
    failure ??= error
    requestStop()
  }
  const interrupt = (): void => {
    process.exitCode = 130
    finish(new TypePreparationCancelled('Type preparation interrupted'))
  }
  const terminate = (): void => {
    process.exitCode = 143
    finish(new TypePreparationCancelled('Type preparation terminated'))
  }
  const abort = (): void => {
    finish(signal?.reason instanceof TypePreparationCancelled
      ? signal.reason
      : new TypePreparationCancelled('Type preparation cancelled', { cause: signal?.reason }))
  }
  const running = await session.start(`host:${request.host.configFile}`, 'host', [
    { path: cwd, access: 'write' },
  ], () => {
    const worker = startWorker(workerUrl, cwd, workerEnv)
    child = worker.messages
    child.on('error', error => finish(error))
    child.on('message', (message: WorkerReply) => {
      if (message === 'cancelled' || 'closeError' in message)
        return
      result = message
      finish()
    })
    return worker
  }, signal, async () => {
    // Close framework resources before the session terminates the owned container.
    if (request.host.name !== 'nuxt' || !requestSent || result || !child.connected)
      return
    await new Promise<void>((resolve, reject) => {
      let timeout: ReturnType<typeof setTimeout>
      function done(error?: Error): void {
        clearTimeout(timeout)
        child.removeListener('message', onMessage)
        child.removeListener('close', onClose)
        if (error)
          reject(error)
        else
          resolve()
      }
      function onClose(): void {
        done()
      }
      function onMessage(message: WorkerReply): void {
        if (message !== 'cancelled' && 'closeError' in message)
          done(new Error(`Nuxt close failed: ${message.closeError}`))
        else
          done()
      }
      timeout = setTimeout(() => {
        consola.warn(`Nuxt worker did not acknowledge cancellation within 1s; stopping its process tree: ${request.host.configFile}`)
        done()
      }, 1000)
      child.once('message', onMessage)
      child.once('close', onClose)
      child.send('cancel', error => error && done())
    })
  })
  if (signal) {
    signal.addEventListener('abort', abort, { once: true })
  }
  else {
    process.once('SIGINT', interrupt)
    process.once('SIGTERM', terminate)
  }
  const timer = setTimeout(() => finish(new Error(`Host configuration timed out: ${request.host.configFile}`)), 30_000)
  try {
    return await withCleanup(async () => {
      if (signal?.aborted) {
        abort()
      }
      else {
        requestSent = true
        child!.send(request, error => error && finish(error))
      }
      const completion = await Promise.race([requested, running.completion])
      if (failure)
        throw failure
      if (!result)
        throw new Error(`Host configuration exited without type information (code ${completion?.exitCode}): ${request.host.configFile}`)
      if ('error' in result)
        throw new Error(`Unable to prepare ${request.host.configFile}: ${result.error}`)
      return result.types
    }, () => withCleanup(() => session.finish(running), () => {
      // Cancellation or the host deadline may arrive while the container drains.
      if (failure)
        throw failure
    }))
  }
  finally {
    clearTimeout(timer)
    if (signal) {
      signal.removeEventListener('abort', abort)
    }
    else {
      process.removeListener('SIGINT', interrupt)
      process.removeListener('SIGTERM', terminate)
    }
  }
}

/**
 * Only public fields contribute to the shared contract. Presence and type
 * are independent: an undeclared value is a string, an absent key is not.
 */
function mergeOutput(consumers: GenerateMatrixTypesOptions[]): GenerateMatrixTypesOptions {
  const fields = new Map<string, { type: string, required: number }>()
  const envSchema: EnvSchema = {}
  for (const consumer of consumers) {
    for (const { key, optional } of matrixTypeEnvProperties(consumer)) {
      const field = consumer.envSchema?.[key]
      const type = field?.type === 'enum'
        ? JSON.stringify([
            ...new Set(field.values),
          ].sort())
        : field?.type ?? 'string'
      const previous = fields.get(key)
      if (previous && previous.type !== type)
        throw new Error(`Conflicting Matrix environment field ${key}: incompatible public types`)
      fields.set(key, { type, required: (previous?.required ?? 0) + Number(!optional) })
      if (field) {
        const existing = envSchema[key]
        // Preserve existing root enum order, canonicalize differing permutations.
        envSchema[key] = field.type === 'enum' && existing?.type === 'enum' && JSON.stringify(existing.values) !== JSON.stringify(field.values)
          ? {
              ...field,
              values: [
                ...new Set(field.values),
              ].sort() as [string, ...string[]],
            }
          : field
      }
    }
  }
  return {
    ...consumers[0]!,
    env: Object.fromEntries([
      ...fields.keys(),
    ].map(key => [key, ''])),
    envSchema,
    optionalEnvKeys: [...fields].filter(([, field]) => field.required !== consumers.length).map(([key]) => key),
  }
}

/** Reject incompatible contracts instead of letting the last product or scope win. */
export function mergePreparedTypes(batches: GenerateMatrixTypesOptions[][]): GenerateMatrixTypesOptions[] {
  const groups = new Map<string, GenerateMatrixTypesOptions[]>()
  const signatures = new Map<string, string>()
  const moduleOutputs = new Map<string, string>()
  for (const batch of batches) {
    const seen = new Set<string>()
    for (const options of batch) {
      const output = matrixTypeOutput(options)
      const moduleId = matrixRuntimeModuleId(options.scope)
      const identity = JSON.stringify([
        resolveFilesystemPath(options.cwd),
        moduleId,
      ])
      if (seen.has(identity))
        throw new Error(`Duplicate Matrix scope ${moduleId} in ${options.cwd}; give each build context a distinct scope.`)
      seen.add(identity)
      const previousOutput = moduleOutputs.get(identity)
      if (previousOutput && previousOutput !== output)
        throw new Error(`Matrix type output changes between products for ${moduleId} in ${options.cwd}`)
      moduleOutputs.set(identity, output)
      const signature = JSON.stringify([
        identity,
        ensureMatrixEnvPrefix(options.envPrefix),
        !!options.strictPublicFields,
      ])
      if (signatures.has(output) && signatures.get(output) !== signature)
        throw new Error(`Conflicting Matrix type contracts at ${output}; keep scope, prefixes, and output stable across products.`)
      signatures.set(output, signature)
      const group = groups.get(output)
      if (group)
        group.push(options)
      else
        groups.set(output, [options])
    }
  }
  // ImportMetaEnv is global even when virtual MatrixConfig modules are scoped.
  // Agree on each raw key's presence across all collected scopes, without
  // widening any scope's own config fields or their parsed schema types.
  const projectRoots = [
    ...new Set(batches.flat().map(declaration => resolveFilesystemPath(declaration.typeProjectRoot ?? declaration.cwd))),
  ].sort((a, b) => a.length - b.length)
  // Collection expands overlapping project aliases; their declarations may
  // coexist too. Use the outermost collected owner, not the nested host cwd.
  const globalRoot = (declaration: GenerateMatrixTypesOptions): string => {
    const root = resolveFilesystemPath(declaration.typeProjectRoot ?? declaration.cwd)
    return projectRoots.find(candidate => containsPath(candidate, root))!
  }
  const globals = new Map<string, { keys: Set<string>, required: Set<string> }>()
  const options: GenerateMatrixTypesOptions[] = []
  for (const [output, consumers] of groups) {
    let declaration: GenerateMatrixTypesOptions
    let properties: Array<{ key: string, optional: boolean }>
    try {
      declaration = mergeOutput(consumers)
      properties = matrixTypeEnvProperties(declaration)
    }
    catch (error) {
      const sources = consumers.map(consumer => consumer.typeSource).filter(Boolean)
      if (!(error instanceof Error) || !sources.length)
        throw error
      throw new Error(`${error.message} at ${output} (${matrixRuntimeModuleId(consumers[0]!.scope)}): ${sources.join(', ')}`, { cause: error })
    }
    options.push(declaration)
    const project = globalRoot(declaration)
    const keys = new Set(properties.map(property => property.key))
    const required = new Set(properties.filter(property => !property.optional).map(property => property.key))
    const previous = globals.get(project)
    globals.set(project, {
      keys: new Set([
        ...previous?.keys ?? [],
        ...keys,
      ]),
      required: previous
        ? new Set([...previous.required].filter(key => required.has(key)))
        : required,
    })
  }
  for (const declaration of options) {
    const global = globals.get(globalRoot(declaration))!
    declaration.optionalImportMetaEnvKeys = [...global.keys].filter(key => !global.required.has(key)).sort()
    renderMatrixTypes(declaration)
  }
  return options
}
