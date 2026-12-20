import type { EnvField, EnvSchema, Scalar } from '../types.js'
import * as v from 'valibot'

export class InvalidEnvValueError extends Error {
  readonly key: string

  constructor(key: string, field: EnvField) {
    super(`Invalid environment field ${key}: expected ${field.type}`)
    this.key = key
  }
}

/** Parse a value without including it (or enum choices) in diagnostic messages. */
export function parseEnvValue(key: string, field: EnvField, value: unknown, validate = true): Scalar {
  if (field.type === 'string' && typeof value === 'string')
    return value
  if (field.type === 'enum' && typeof value === 'string' && field.values.includes(value))
    return value
  if (field.type === 'boolean') {
    if (typeof value === 'boolean')
      return value
    if (value === 'true' || value === 'false')
      return value === 'true'
  }
  if (field.type === 'number') {
    if (typeof value === 'number' && Number.isFinite(value))
      return value
    if (typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && value === value.trim() && Number.isFinite(Number(value)))
      return Number(value)
  }
  // An unselected consumer still needs the same normalization for valid inputs.
  if (!validate)
    return String(value)
  throw new InvalidEnvValueError(key, field)
}

/** Kept dependency-free apart from types so the isolated config worker can load this module. */
export function assertEnvSchema(value: unknown): EnvSchema {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid envSchema: expected a flat field map')
  for (const [key, declaration] of Object.entries(value)) {
    if (!/^[a-z_]\w*$/i.test(key) || key !== key.trim() || key.startsWith('MATRIX_') || key.startsWith('__MATRIX_') || [
      'NODE_ENV',
      '__proto__',
      'constructor',
      'prototype',
    ].includes(key)) {
      throw new Error('Invalid or reserved envSchema field name')
    }
    const invalid = (): never => {
      throw new Error(`Invalid envSchema declaration for ${key}`)
    }
    if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration))
      invalid()
    const field = declaration as Record<string, unknown>
    if (!['string', 'number', 'boolean', 'enum'].includes(String(field.type)))
      invalid()
    if (Object.keys(field).some(key => ![
      'type',
      'optional',
      'default',
      ...(field.type === 'enum'
        ? ['values']
        : []),
    ].includes(key))) {
      invalid()
    }
    if (field.optional !== undefined && typeof field.optional !== 'boolean')
      invalid()
    if (field.type === 'enum' && (!Array.isArray(field.values) || !field.values.length || field.values.some(value => typeof value !== 'string')))
      invalid()
    if (field.default !== undefined) {
      if ((field.type === 'boolean' && typeof field.default !== 'boolean')
        || (field.type === 'number' && typeof field.default !== 'number')
        || ((field.type === 'enum' || field.type === 'string') && typeof field.default !== 'string')) {
        invalid()
      }
      parseEnvValue(key, field as EnvField, field.default)
    }
  }
  return value as EnvSchema
}

interface EnvScope { envSchema?: EnvSchema | undefined }

/** A product may set a root field's value, but cannot replace its declaration. */
export function assertProductEnvKeys({ envSchema: root, products }: EnvScope & { products: Record<string, EnvScope> }): void {
  if (!root)
    return
  for (const [name, { envSchema }] of Object.entries(products)) {
    if (!envSchema)
      continue
    for (const key of Object.keys(envSchema)) {
      if (Object.hasOwn(root, key))
        throw new Error(`products.${name}.envSchema.${key} redeclares root envSchema.${key}; use env or $env to override values`)
    }
  }
}

/** SemVer without prefixes, whitespace, or numeric prerelease leading zeroes. */
export function isReleaseVersion(value: unknown): value is string {
  return typeof value === 'string'
    && value === value.trim()
    && /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-z-][0-9a-z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-z-][0-9a-z-]*))*)?(?:\+[0-9a-z-]+(?:\.[0-9a-z-]+)*)?$/i.test(value)
}

const scalar = v.union([
  v.string(),
  v.number(),
  v.boolean(),
])
const env = v.optional(v.record(v.string(), scalar))
const envSchema = v.optional(v.pipe(v.unknown(), v.transform(assertEnvSchema)))
const version = v.optional(v.pipe(v.string(), v.check(value => isReleaseVersion(value), 'Expected a SemVer release version')))
const suffix = v.object({
  name: v.optional(v.string()),
  slug: v.optional(v.string()),
  appId: v.optional(v.string()),
})
const targetDependency = v.object({
  variant: v.string(),
  target: v.optional(v.string()),
  condition: v.optional(v.picklist(['completed', 'ready'])),
})
const dependency = v.union([
  v.string(),
  targetDependency,
])
const readyPort = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65_535))
const readyTimeout = v.pipe(v.number(), v.integer(), v.minValue(1))
const commandString = v.pipe(v.string(), v.check(value => Boolean(value.trim()), 'Commands must be non-empty'))
const command = v.union([
  commandString,
  v.pipe(v.array(commandString), v.minLength(1)),
])
const targetLabels = v.optional(v.record(v.string(), v.pipe(v.string(), v.trim(), v.nonEmpty('Target labels must be non-empty'))))
const artifactConfig = v.object({
  mode: v.optional(v.picklist(['move', 'archive', 'both'])),
  format: v.optional(v.picklist(['zip', 'tar.gz'])),
  clean: v.optional(v.boolean()),
})
const target = v.union([
  command,
  v.object({
    command,
    prepare: v.optional(v.boolean()),
    typegen: v.optional(v.boolean()),
    continuous: v.optional(v.boolean()),
    nodeEnv: v.optional(v.picklist(['development', 'production', 'test'])),
    readyWhen: v.optional(v.object({
      type: v.literal('port'),
      host: v.optional(v.string()),
      port: readyPort,
      timeout: v.optional(readyTimeout),
    })),
    outputDir: v.optional(v.string()),
    artifacts: v.optional(artifactConfig),
    dependsOn: v.optional(v.array(dependency)),
  }),
])
const targetOverride = v.union([
  command,
  v.object({
    command: v.optional(command),
    prepare: v.optional(v.boolean()),
    typegen: v.optional(v.boolean()),
    continuous: v.optional(v.boolean()),
    nodeEnv: v.optional(v.picklist(['development', 'production', 'test'])),
    readyWhen: v.optional(v.object({
      type: v.literal('port'),
      host: v.optional(v.string()),
      port: readyPort,
      timeout: v.optional(readyTimeout),
    })),
    outputDir: v.optional(v.string()),
    artifacts: v.optional(artifactConfig),
    dependsOn: v.optional(v.array(dependency)),
  }),
])
const project = v.pipe(v.object({
  targetLabels,
  root: v.optional(v.string()),
  configFile: v.optional(v.pipe(v.string(), v.check(value => value.trim().length > 0, 'configFile must not be empty'))),
  configHost: v.optional(v.picklist(['vite', 'electron-vite', 'nuxt'])),
  typegen: v.optional(v.literal(false)),
  prepare: v.optional(command),
  targets: v.record(v.string(), target),
}), v.check(value => !value.configHost || value.configFile !== undefined, 'configHost requires configFile'))
const environment = v.object({ env })
const variant = v.union([
  v.string(),
  v.object({
    project: v.string(),
    name: v.optional(v.string()),
    slug: v.optional(v.string()),
    appId: v.optional(v.string()),
    version,
    suffixes: v.optional(v.record(v.string(), suffix)),
    targets: v.optional(v.record(v.string(), targetOverride)),
  }),
])
const product = v.object({
  targetLabels,
  id: v.optional(v.string()),
  name: v.optional(v.string()),
  slug: v.optional(v.string()),
  appId: v.optional(v.string()),
  version,
  envSchema,
  env,
  $env: v.optional(v.record(v.string(), environment)),
  suffixes: v.optional(v.record(v.string(), suffix)),
  variants: v.record(v.string(), variant),
})

/** Composable configuration shape. Use assertMatrixConfig to check root/product conflicts. */
export const matrixConfigSchema = v.object({
  targetLabels,
  envSchema,
  suffixes: v.optional(v.record(v.string(), suffix)),
  env,
  $env: v.optional(v.record(v.string(), environment)),
  projects: v.record(v.string(), project),
  products: v.record(v.string(), product),
  artifacts: v.optional(v.object({
    root: v.optional(v.string()),
    retention: v.optional(v.object({
      keep: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
    })),
  })),
})

/** Parses the configuration and rejects product declarations of root environment fields. */
export function assertMatrixConfig(value: unknown): v.InferOutput<typeof matrixConfigSchema> {
  const config = v.parse(matrixConfigSchema, value)
  assertProductEnvKeys(config)
  return config
}
