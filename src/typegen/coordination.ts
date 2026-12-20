import type { GenerateMatrixTypesOptions } from './generate.js'
import { serializeEnvSchema } from '../config/env-schema.js'
import { ensureMatrixEnvPrefix, resolvePublicEnvFields } from '../runtime/public-env.js'
import { matrixTypeOutput } from './generate.js'

/** Private, value-free handshake between the CLI coordinator and host plugins. */
export { MATRIX_TYPE_CONTRACT_KEY } from '../config/env-schema.js'

export interface PreparedTypeContract {
  strict: boolean
  declarations: Array<{ output: string, signature: string, keys: string[], foreignTypedKeys?: string[] }>
}

function signature(options: GenerateMatrixTypesOptions, foreignTypedKeys: string[] = [], activeSchema = options.envSchema): string {
  const schema = JSON.parse(serializeEnvSchema(activeSchema)) as Record<string, unknown>
  return JSON.stringify([
    options.scope ?? '',
    ensureMatrixEnvPrefix(options.envPrefix),
    Object.entries(schema).sort(([a], [b]) => a.localeCompare(b)),
    !!options.strictPublicFields,
    // Older plugins compare this tuple but ignore new metadata properties.
    // Extend it only when accepting an untyped late value would be unsafe.
    ...foreignTypedKeys,
  ])
}

export function preparedTypeDeclaration(options: GenerateMatrixTypesOptions, activeSchema = options.envSchema ?? {}): PreparedTypeContract['declarations'][number] {
  const { keys } = resolvePublicEnvFields(options.env, ensureMatrixEnvPrefix(options.envPrefix), options.envSchema, options.strictPublicFields)
  const foreignTypedKeys = keys.filter(key => options.envSchema?.[key] && options.envSchema[key].type !== 'string' && !Object.hasOwn(activeSchema, key))
  return {
    output: matrixTypeOutput(options),
    signature: signature(options, foreignTypedKeys, activeSchema),
    keys,
    ...(foreignTypedKeys.length
      ? { foreignTypedKeys }
      : {}),
  }
}

/** Hosts may add inputs without widening the prepared Matrix public surface. */
export function resolvePreparedTypeDeclaration(value: string | undefined, options: GenerateMatrixTypesOptions): PreparedTypeContract['declarations'][number] | undefined {
  if (value === undefined)
    return undefined
  let contract: PreparedTypeContract
  try {
    contract = JSON.parse(value) as PreparedTypeContract
    if (typeof contract?.strict !== 'boolean' || !Array.isArray(contract.declarations)
      || contract.declarations.some(declaration => !declaration || typeof declaration.output !== 'string'
        || typeof declaration.signature !== 'string' || !Array.isArray(declaration.keys)
        || declaration.keys.some(key => typeof key !== 'string')
        || (declaration.foreignTypedKeys !== undefined && (!Array.isArray(declaration.foreignTypedKeys)
          || declaration.foreignTypedKeys.some(key => typeof key !== 'string'))))) {
      throw new Error('Invalid contract')
    }
  }
  catch {
    throw new Error('Invalid Matrix internal type contract')
  }
  // Generic preparation cannot resolve a non-Vite host's plugin options.
  if (!contract.strict)
    return undefined
  const output = matrixTypeOutput(options)
  const prepared = contract.declarations.find(declaration => declaration.output === output)
  if (!prepared || prepared.signature !== signature(options, prepared.foreignTypedKeys))
    throw new Error(`Matrix type contract changed after collection for ${output}. Keep scope, prefixes, output, and public fields stable across host resolutions, then rerun Matrix.`)
  // A late host value would be an untyped string in this product, not the
  // number, boolean or enum promised by another consumer's declaration.
  for (const key of prepared.foreignTypedKeys ?? []) {
    if (Object.hasOwn(options.env, key))
      throw new Error(`Conflicting Matrix environment field ${key} at ${output}: unexpected untyped value after collection`)
  }
  return prepared
}
