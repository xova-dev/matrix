import type { EnvMap, EnvSchema, ExecutionPlan } from '../types.js'
import { assertEnvSchema, parseEnvValue } from './schema.js'

/** Not MATRIX_-prefixed: Vite must not expose schema metadata through import.meta.env. */
export const MATRIX_ENV_SCHEMA_KEY = '__MATRIX_ENV_SCHEMA'
export const MATRIX_TYPE_CONTRACT_KEY = '__MATRIX_TYPE_CONTRACT'

export function productEnvSchema(root?: EnvSchema, additions?: EnvSchema): EnvSchema | undefined {
  return root && additions
    ? {
        ...root,
        ...additions,
      }
    : additions ?? root
}

export function plannedEnvSchema(plan: ExecutionPlan, product: string): string {
  return plan.productSchemas?.get(product) ?? serializeEnvSchema(plan.envSchema)
}

/** CLI validation never requires absent fields from unrelated build prefixes. */
export function resolveSchemaEnv(env: EnvMap, schema?: EnvSchema, validate = true): EnvMap {
  if (!schema)
    return env
  assertEnvSchema(schema)
  const result = { ...env }
  for (const [key, field] of Object.entries(schema)) {
    const value = Object.hasOwn(env, key)
      ? env[key]
      : field.default
    // Unselected hosts contribute declarations, not runnable snapshots.
    if (value !== undefined) {
      result[key] = String(validate
        ? parseEnvValue(key, field, value)
        : value)
    }
  }
  return result
}

/** Defaults are already resolved in task env; do not transport their values as metadata. */
export function serializeEnvSchema(schema?: EnvSchema): string {
  return JSON.stringify(Object.fromEntries(Object.entries(schema ?? {}).map(([key, field]) => [
    key,
    {
      type: field.type,
      optional: field.optional === true && field.default === undefined,
      ...(field.type === 'enum'
        ? { values: field.values }
        : {}),
    },
  ])))
}

export function readEnvSchema(env: Record<string, unknown>): EnvSchema {
  const value = env[MATRIX_ENV_SCHEMA_KEY]
  if (value === undefined)
    return {}
  try {
    return assertEnvSchema(JSON.parse(String(value)))
  }
  catch {
    throw new Error('Invalid Matrix internal environment schema')
  }
}
